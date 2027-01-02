import { ForbiddenException, Injectable, NotFoundException, OnModuleDestroy } from '@nestjs/common';
import {
  AccountStatus,
  CountingStatus,
  EvidenceStatus,
  NumericalStatus,
  ResultReportKind,
  UserRole,
  VerificationStatus,
  VoteEventKind,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertRegisteredContest, registeredContestIds } from '../common/candidate-contest-access';
import { PARTY_REPORTED_LABEL, PARTY_REPORTED_LATEST } from './report-kind';
import { constituencyTile, voteSummary } from './tile-standing';
import { stationCountingIsFinal } from './counting-final';

@Injectable()
export class PartyReportedAggregationService implements OnModuleDestroy {
  private readonly partyDashboardCache = new Map<string, { expires: number; generation: number; value: unknown }>();
  private readonly partyDashboardInflight = new Map<string, Promise<unknown>>();
  private readonly partyDashboardInflightGeneration = new Map<string, number>();
  private readonly partyDashboardGeneration = new Map<string, number>();
  private readonly partyDashboardDirty = new Set<string>();
  private readonly partyDashboardTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly partyDashboardWait = new Map<string, Promise<unknown>>();
  private readonly partyDashboardWaitResolve = new Map<string, (value: unknown) => void>();
  private readonly partyDashboardWaitReject = new Map<string, (error: unknown) => void>();
  private static readonly PARTY_DASHBOARD_COALESCE_MS = 250;
  private readonly contestDetailCache = new Map<string, { expires: number; generation: number; value: unknown }>();
  private readonly contestDetailInflight = new Map<string, Promise<unknown>>();
  private readonly candidateOverviewCache = new Map<string, { expires: number; generation: number; value: unknown }>();
  private readonly candidateOverviewInflight = new Map<string, Promise<unknown>>();
  private readonly contestReadGeneration = new Map<string, number>();
  private readonly partyDashboardSnapshot = new Map<string, { generation: number; value: { label: string; organizationId: string; rows: Array<Record<string, unknown>> } }>();
  private readonly partyDashboardDirtyContests = new Map<string, Set<string> | 'all'>();
  private static readonly CONTEST_READ_CACHE_MS = 250;

  constructor(private prisma: PrismaService) {}

  onModuleDestroy() {
    for (const timer of this.partyDashboardTimers.values()) clearTimeout(timer);
    this.partyDashboardTimers.clear();
  }

  invalidatePartyDashboard(organizationId: string, contestId?: string) {
    this.partyDashboardCache.delete(organizationId);
    this.partyDashboardGeneration.set(organizationId, (this.partyDashboardGeneration.get(organizationId) || 0) + 1);
    this.contestReadGeneration.set(organizationId, (this.contestReadGeneration.get(organizationId) || 0) + 1);
    this.clearPrefixedCache(this.contestDetailCache, `${organizationId}:`);
    this.clearPrefixedCache(this.candidateOverviewCache, `${organizationId}:`);
    if (contestId) {
      this.contestCountingCache.delete(`${organizationId}:${contestId}`);
      this.contestFinalCache.delete(`${organizationId}:${contestId}`);
      this.contestEvidenceCache.delete(`${organizationId}:${contestId}`);
    } else {
      this.clearPrefixedCache(this.contestCountingCache, `${organizationId}:`);
      this.clearPrefixedCache(this.contestFinalCache, `${organizationId}:`);
      this.clearPrefixedCache(this.contestEvidenceCache, `${organizationId}:`);
    }
    const dirty = this.partyDashboardDirtyContests.get(organizationId);
    if (!contestId || dirty === 'all' || !this.partyDashboardSnapshot.has(organizationId)) {
      this.partyDashboardDirtyContests.set(organizationId, 'all');
    } else {
      const next = dirty instanceof Set ? dirty : new Set<string>();
      next.add(contestId);
      this.partyDashboardDirtyContests.set(organizationId, next);
    }
    this.partyDashboardDirty.add(organizationId);
    this.ensurePartyDashboardWait(organizationId);
    this.schedulePartyDashboardFlush(organizationId);
  }

  private clearPrefixedCache(cache: Map<string, unknown>, prefix: string) {
    for (const key of cache.keys()) {
      if (key.startsWith(prefix)) cache.delete(key);
    }
  }

  private ensurePartyDashboardWait(organizationId: string) {
    if (this.partyDashboardWait.has(organizationId)) return;
    let resolve!: (value: unknown) => void;
    let reject!: (error: unknown) => void;
    const wait = new Promise<unknown>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    this.partyDashboardWait.set(organizationId, wait);
    this.partyDashboardWaitResolve.set(organizationId, resolve);
    this.partyDashboardWaitReject.set(organizationId, reject);
  }

  private settlePartyDashboardWait(organizationId: string, value: unknown) {
    const resolve = this.partyDashboardWaitResolve.get(organizationId);
    this.partyDashboardWait.delete(organizationId);
    this.partyDashboardWaitResolve.delete(organizationId);
    this.partyDashboardWaitReject.delete(organizationId);
    resolve?.(value);
  }

  private failPartyDashboardWait(organizationId: string, error: unknown) {
    const reject = this.partyDashboardWaitReject.get(organizationId);
    this.partyDashboardWait.delete(organizationId);
    this.partyDashboardWaitResolve.delete(organizationId);
    this.partyDashboardWaitReject.delete(organizationId);
    reject?.(error);
  }

  private schedulePartyDashboardFlush(organizationId: string) {
    if (this.partyDashboardTimers.has(organizationId) || this.partyDashboardInflight.has(organizationId)) return;
    const timer = setTimeout(() => {
      this.partyDashboardTimers.delete(organizationId);
      this.flushPartyDashboard(organizationId);
    }, PartyReportedAggregationService.PARTY_DASHBOARD_COALESCE_MS);
    timer.unref?.();
    this.partyDashboardTimers.set(organizationId, timer);
  }

  private flushPartyDashboard(organizationId: string) {
    if (this.partyDashboardInflight.has(organizationId)) return;
    if (!this.partyDashboardDirty.has(organizationId)) {
      const cached = this.partyDashboardCache.get(organizationId);
      if (cached) this.settlePartyDashboardWait(organizationId, cached.value);
      return;
    }
    this.partyDashboardDirty.delete(organizationId);
    const work = this.loadPartyDashboard(organizationId);
    work.then(
      (value) => this.settlePartyDashboardWait(organizationId, value),
      (error) => this.failPartyDashboardWait(organizationId, error),
    );
  }

  private obtainPartyDashboard(organizationId: string, requestGeneration: number) {
    const generation = this.partyDashboardGeneration.get(organizationId) || 0;
    const cached = this.partyDashboardCache.get(organizationId);
    if (cached && cached.expires > Date.now() && cached.generation >= requestGeneration) {
      return Promise.resolve(cached.value);
    }
    const pending = this.partyDashboardInflight.get(organizationId);
    const pendingGeneration = this.partyDashboardInflightGeneration.get(organizationId) || 0;
    if (pending && pendingGeneration >= requestGeneration) return pending;
    if (
      pending ||
      this.partyDashboardDirty.has(organizationId) ||
      this.partyDashboardTimers.has(organizationId) ||
      this.partyDashboardWait.has(organizationId)
    ) {
      this.ensurePartyDashboardWait(organizationId);
      this.schedulePartyDashboardFlush(organizationId);
      return this.partyDashboardWait.get(organizationId)!;
    }
    if (cached && cached.generation >= requestGeneration && generation === requestGeneration) {
      return Promise.resolve(cached.value);
    }
    return this.loadPartyDashboard(organizationId);
  }

  async candidateDashboard(user: any, requestedContestId?: string) {
    if (user.role !== UserRole.CANDIDATE) throw new ForbiddenException('Only a candidate can open this dashboard.');
    const contestId = requestedContestId || (user.candidateProfile?.assignedContestId as string | undefined);
    const profileId = user.candidateProfile?.id as string | undefined;
    const organizationId = user.organizationId as string | undefined;
    await assertRegisteredContest(this.prisma, user, contestId);
    if (!contestId || !profileId || !organizationId) {
      throw new NotFoundException('No contest is assigned to this candidate.');
    }
    const [contest, organization] = await Promise.all([
      this.contest(contestId),
      this.prisma.organization.findUnique({ where: { id: organizationId }, select: { name: true } }),
    ]);
    const own = contest.candidates.find((row) => row.candidateProfileId === profileId);
    if (!own) throw new NotFoundException('No ballot entry is assigned to this candidate.');
    const detail = await this.contestDetail(organizationId, contest, own.id, own.candidateName);
    return {
      label: PARTY_REPORTED_LABEL,
      candidateName: own.candidateName,
      politicalParty: organization?.name || user.organization?.name || '',
      candidateProfileId: profileId,
      contestCandidateId: own.id,
      election: contest.constituency.election.title,
      electionId: contest.constituency.electionId,
      constituency: {
        code: contest.constituency.code,
        name: contest.constituency.name,
        electionType: contest.constituency.electionType?.name || null,
      },
      contestId: contest.id,
      contestTitle: contest.contestTitle,
      totalPartyReportedVotes: detail.reportedVotes,
      totalPollingStations: detail.expectedStations,
      stationsReported: detail.reportedStations,
      stationsPending: detail.pendingStations,
      reportingProgressPercent: detail.reportingPercent,
      lastReportedAt: detail.lastUpdated,
      provisional: contest.constituency.election.status !== 'ARCHIVED',
      tile: detail.tile,
      summary: detail.summary,
      assignedStations: detail.assignedStations,
      unassignedStations: detail.unassignedStations,
      countingInProgressStations: detail.countingInProgressStations,
      countingCompletedStations: detail.countingCompletedStations,
      countingFinalizedStations: detail.countingFinalizedStations,
      form45Stations: detail.form45Stations,
      verifiedStations: detail.verifiedStations,
      stations: detail.stations,
      recentSubmissions: detail.recentSubmissions,
      submissionHistory: detail.submissionHistory,
      fullForm45Records: detail.fullForm45Records,
    };
  }

  async candidateOverview(user: any) {
    if (user.role !== UserRole.CANDIDATE) throw new ForbiddenException('Only a candidate can open this dashboard.');
    const profileId = user.candidateProfile?.id as string | undefined;
    const organizationId = user.organizationId as string | undefined;
    if (!profileId || !organizationId) throw new ForbiddenException('Organization scope is required.');
    const cacheKey = `${organizationId}:${profileId}`;
    const generation = this.contestReadGeneration.get(organizationId) || 0;
    const cached = this.candidateOverviewCache.get(cacheKey);
    if (cached && cached.expires > Date.now() && cached.generation === generation) return cached.value;
    const pending = this.candidateOverviewInflight.get(cacheKey);
    if (pending) return pending;
    const work = this.buildCandidateOverview(user, profileId, organizationId)
      .then((value) => {
        if ((this.contestReadGeneration.get(organizationId) || 0) === generation) {
          this.candidateOverviewCache.set(cacheKey, {
            expires: Date.now() + PartyReportedAggregationService.CONTEST_READ_CACHE_MS,
            generation,
            value,
          });
        }
        return value;
      })
      .finally(() => {
        if (this.candidateOverviewInflight.get(cacheKey) === work) this.candidateOverviewInflight.delete(cacheKey);
      });
    this.candidateOverviewInflight.set(cacheKey, work);
    return work;
  }

  private async buildCandidateOverview(user: any, profileId: string, organizationId: string) {
    const profile = await this.prisma.candidateProfile.findFirst({
      where: { id: profileId, organizationId },
      select: { user: { select: { fullName: true } }, organization: { select: { name: true } } },
    });
    if (!profile) throw new NotFoundException('Candidate profile not found.');
    const candidateName = profile.user.fullName;
    const contestIds = await registeredContestIds(this.prisma, user);
    if (!contestIds.length) {
      return {
        candidateName,
        politicalParty: profile.organization?.name || '',
        uniqueAgents: 0,
        rows: [],
      };
    }
    const contests = await this.prisma.electionContest.findMany({
      where: {
        id: { in: contestIds },
        candidates: { some: { candidateProfileId: profileId } },
      },
      include: {
        candidates: { include: { candidateProfile: { select: { organizationId: true } } }, orderBy: { ballotNumber: 'asc' } },
        constituency: { include: { election: true, electionType: { select: { id: true, name: true } } } },
      },
    });
    const rows = [];
    for (const contest of contests) {
      const own = contest.candidates.find((row) => row.candidateProfileId === profileId);
      if (!own) continue;
      const detail = await this.contestDetail(organizationId, contest, own.id, own.candidateName);
      rows.push({
        contestId: contest.id,
        constituencyId: contest.constituency.id,
        constituencyCode: contest.constituency.code,
        constituencyName: contest.constituency.name,
        registeredVoters: contest.constituency.registeredVoters,
        election: contest.constituency.election.title,
        electionId: contest.constituency.electionId,
        electionTypeId: contest.constituency.electionType?.id || null,
        electionTypeName: contest.constituency.electionType?.name || null,
        province: contest.constituency.province,
        candidateName: own.candidateName,
        stationsReported: detail.reportedStations,
        totalStations: detail.expectedStations,
        ownVotes: detail.summary.ownVotes,
        totalReportedVotes: detail.summary.totalVotes,
        margin: detail.summary.margin,
        assignedStations: detail.assignedStations,
        unassignedStations: detail.unassignedStations,
        countingInProgressStations: detail.countingInProgressStations,
        countingCompletedStations: detail.countingCompletedStations,
      countingFinalizedStations: detail.countingFinalizedStations,
        reportingPercent: detail.reportingPercent,
        tileStanding: detail.tile.standing,
        tilePercentage: detail.tile.percentage,
        tileRank: detail.tile.rank,
        tileProvisional: contest.constituency.election.status !== 'ARCHIVED',
      });
    }
    rows.sort((left, right) => left.constituencyCode.localeCompare(right.constituencyCode, undefined, { numeric: true, sensitivity: 'base' }));
    const assignments = await this.prisma.pollingAgentAssignment.findMany({
      where: {
        organizationId,
        contestId: { in: rows.map((row) => row.contestId) },
        status: AccountStatus.ACTIVE,
      },
      select: { userId: true },
    });
    return {
      candidateName: rows[0]?.candidateName || candidateName,
      politicalParty: profile.organization?.name || '',
      uniqueAgents: new Set(assignments.map((row) => row.userId)).size,
      rows,
    };
  }

  async partyDashboard(user: any) {
    if (user.role !== UserRole.PARTY_ADMIN) {
      throw new ForbiddenException('Only a party admin can open this dashboard.');
    }
    const organizationId = user.organizationId as string | undefined;
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const requestGeneration = this.partyDashboardGeneration.get(organizationId) || 0;
    for (;;) {
      const cached = this.partyDashboardCache.get(organizationId);
      if (cached && cached.expires > Date.now() && cached.generation >= requestGeneration) return cached.value;
      await this.obtainPartyDashboard(organizationId, requestGeneration);
      const latest = this.partyDashboardCache.get(organizationId);
      if (latest && latest.generation >= requestGeneration) return latest.value;
    }
  }

  private loadPartyDashboard(organizationId: string) {
    const generation = this.partyDashboardGeneration.get(organizationId) || 0;
    const work = this.buildPartyDashboard(organizationId)
      .then((value) => {
        const current = this.partyDashboardGeneration.get(organizationId) || 0;
        if (this.partyDashboardInflight.get(organizationId) === work) {
          this.partyDashboardInflight.delete(organizationId);
          this.partyDashboardInflightGeneration.delete(organizationId);
          const cached = this.partyDashboardCache.get(organizationId);
          if (!cached || cached.generation <= generation) {
            this.partyDashboardCache.set(organizationId, { expires: Date.now() + 250, generation, value });
          }
          if (current !== generation) this.partyDashboardDirty.add(organizationId);
          if (this.partyDashboardDirty.has(organizationId)) this.schedulePartyDashboardFlush(organizationId);
        }
        return value;
      })
      .catch((error) => {
        if (this.partyDashboardInflight.get(organizationId) === work) {
          this.partyDashboardInflight.delete(organizationId);
          this.partyDashboardInflightGeneration.delete(organizationId);
          this.partyDashboardDirty.add(organizationId);
          this.schedulePartyDashboardFlush(organizationId);
        }
        throw error;
      });
    this.partyDashboardInflight.set(organizationId, work);
    this.partyDashboardInflightGeneration.set(organizationId, generation);
    return work;
  }

  private async buildPartyDashboard(organizationId: string) {
    const generation = this.partyDashboardGeneration.get(organizationId) || 0;
    const dirty = this.partyDashboardDirtyContests.get(organizationId);
    this.partyDashboardDirtyContests.delete(organizationId);
    const snapshot = this.partyDashboardSnapshot.get(organizationId);
    let value: { label: string; organizationId: string; rows: Array<Record<string, unknown>> };
    if (snapshot && dirty instanceof Set && dirty.size > 0 && dirty.size <= 80) {
      value = await this.refreshPartyDashboardContests(organizationId, snapshot.value, dirty);
    } else {
      value = await this.buildFullPartyDashboard(organizationId);
    }
    if ((this.partyDashboardGeneration.get(organizationId) || 0) === generation) {
      this.partyDashboardSnapshot.set(organizationId, {
        generation,
        value,
      });
    }
    return value;
  }

  private async refreshPartyDashboardContests(
    organizationId: string,
    current: { label: string; organizationId: string; rows: Array<Record<string, unknown>> },
    contestIds: Set<string>,
  ) {
    const rows = current.rows.map((row) => ({ ...row }));
    const contests = await Promise.all([...contestIds].map((contestId) => this.contest(contestId)));
    const details = await this.dashboardDetails(organizationId, contests);
    for (const contest of contests) {
      const own = contest.candidates.find((row) => row.candidateProfile?.organizationId === organizationId);
      if (!own) continue;
      const detail = details.get(contest.id);
      if (!detail) continue;
      const next = this.partyDashboardRow(organizationId, contest, own, detail);
      const index = rows.findIndex((row) => row.contestId === contest.id);
      if (index >= 0) rows[index] = next;
      else rows.push(next);
    }
    return { label: current.label, organizationId, rows };
  }

  private async buildFullPartyDashboard(organizationId: string) {
    const contests = await this.visibleContests(organizationId);
    const details = await this.dashboardDetails(organizationId, contests);
    const rows = [];
    for (const contest of contests) {
      const own = contest.candidates.find((row) => row.candidateProfile?.organizationId === organizationId);
      if (!own) continue;
      const detail = details.get(contest.id);
      if (!detail) continue;
      rows.push(this.partyDashboardRow(organizationId, contest, own, detail));
    }
    return {
      label: PARTY_REPORTED_LABEL,
      organizationId,
      rows,
    };
  }

  private partyDashboardRow(
    organizationId: string,
    contest: {
      id: string;
      contestTitle: string;
      constituency: {
        id: string;
        code: string;
        name: string;
        registeredVoters: number;
        electionId: string;
        province: string | null;
        election: { title: string; status: string; date: Date };
        electionType?: { id: string; name: string } | null;
      };
    },
    own: { id: string; candidateName: string; candidateProfileId: string | null },
    detail: {
      reportedVotes: number;
      summary: { ownVotes: number | null; totalVotes: number | null; margin: number | null };
      reportedStations: number;
      expectedStations: number;
      assignedStations: number;
      unassignedStations: number;
      countingInProgressStations: number;
      countingCompletedStations: number;
      countingFinalizedStations: number;
      reportingPercent: number | null;
      lastUpdated: string | null;
      tile: { standing: string | null; percentage: string | number | null; rank: string | number | null };
      form45Stations: number;
      verifiedStations: number;
    },
  ) {
    return {
      contestId: contest.id,
      contestTitle: contest.contestTitle,
      halqa: `${contest.constituency.code} · ${contest.constituency.name}${contest.constituency.electionType?.name ? ` · ${contest.constituency.electionType.name}` : ""}`,
      constituencyId: contest.constituency.id,
      constituencyCode: contest.constituency.code,
      constituencyName: contest.constituency.name,
      registeredVoters: contest.constituency.registeredVoters,
      candidateName: own.candidateName,
      candidateProfileId: own.candidateProfileId,
      contestCandidateId: own.id,
      election: contest.constituency.election.title,
      electionId: contest.constituency.electionId,
      electionStatus: contest.constituency.election.status,
      electionDate: contest.constituency.election.date.toISOString(),
      electionTypeId: contest.constituency.electionType?.id || null,
      electionTypeName: contest.constituency.electionType?.name || null,
      reportedVotes: detail.reportedVotes,
      ownVotes: detail.summary.ownVotes,
      totalReportedVotes: detail.summary.totalVotes,
      margin: detail.summary.margin,
      stationsReported: detail.reportedStations,
      totalStations: detail.expectedStations,
      assignedStations: detail.assignedStations,
      unassignedStations: detail.unassignedStations,
      countingInProgressStations: detail.countingInProgressStations,
      countingCompletedStations: detail.countingCompletedStations,
      countingFinalizedStations: detail.countingFinalizedStations,
      reportingPercent: detail.reportingPercent,
      lastUpdated: detail.lastUpdated,
      tileStanding: detail.tile.standing,
      tilePercentage: detail.tile.percentage,
      tileRank: detail.tile.rank,
      tileProvisional: contest.constituency.election.status !== 'ARCHIVED',
      province: contest.constituency.province,
      form45Stations: detail.form45Stations,
      verifiedStations: detail.verifiedStations,
    };
  }

  async contestStations(user: any, contestId: string) {
    const organizationId = user.organizationId as string | undefined;
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    await this.assertAccess(user, contestId);
    const contest = await this.contest(contestId);
    const own =
      user.role === UserRole.CANDIDATE
        ? contest.candidates.find((row) => row.candidateProfileId === user.candidateProfile?.id)
        : contest.candidates.find((row) => row.candidateProfile?.organizationId === organizationId);
    if (!own) throw new NotFoundException('No candidate for your party is assigned to this contest.');
    const detail = await this.contestDetail(organizationId, contest, own.id, own.candidateName);
    return {
      label: PARTY_REPORTED_LABEL,
      contestId: contest.id,
      contestTitle: contest.contestTitle,
      candidateName: own.candidateName,
      halqa: `${contest.constituency.code} · ${contest.constituency.name}${contest.constituency.electionType?.name ? ` · ${contest.constituency.electionType.name}` : ""}`,
      election: contest.constituency.election.title,
      totalPartyReportedVotes: detail.reportedVotes,
      stationsReported: detail.reportedStations,
      totalStations: detail.expectedStations,
      stationsPending: detail.pendingStations,
      reportingProgressPercent: detail.reportingPercent,
      provisional: contest.constituency.election.status !== 'ARCHIVED',
      tile: detail.tile,
      summary: detail.summary,
      lastReportedAt: detail.lastUpdated,
      stations: detail.stations,
      submissionHistory: detail.submissionHistory,
      fullForm45Records: detail.fullForm45Records,
    };
  }

  async canAccess(user: any, contestId: string) {
    try {
      await this.assertAccess(user, contestId);
      return true;
    } catch {
      return false;
    }
  }

  private async assertAccess(user: any, contestId: string) {
    if (user.role === UserRole.CANDIDATE) {
      await assertRegisteredContest(this.prisma, user, contestId);
      return;
    }
    if (user.role === UserRole.SUPER_ADMIN) throw new ForbiddenException('Operational results are not available to the platform administrator.');
    if (user.role !== UserRole.PARTY_ADMIN) throw new ForbiddenException('You cannot view these results.');
    const allowed = await this.prisma.electionContest.findFirst({
      where: {
        id: contestId,
        OR: [
          { candidates: { some: { candidateProfile: { organizationId: user.organizationId } } } },
          { agentAssignments: { some: { organizationId: user.organizationId } } },
          {
            submissions: {
              some: { organizationId: user.organizationId, ...PARTY_REPORTED_LATEST },
            },
          },
        ],
      },
    });
    if (!allowed) throw new NotFoundException('Contest not found.');
  }

  private async visibleContests(organizationId: string) {
    return this.prisma.electionContest.findMany({
      where: {
        candidates: { some: { candidateProfile: { organizationId } } },
      },
      include: {
        candidates: { include: { candidateProfile: { select: { organizationId: true } } }, orderBy: { ballotNumber: 'asc' } },
        constituency: { include: { election: true, electionType: { select: { id: true, name: true } } } },
      },
      orderBy: { contestTitle: 'asc' },
    });
  }

  private readonly contestMetaCache = new Map<string, { expires: number; value: Awaited<ReturnType<PartyReportedAggregationService['loadContest']>> }>();
  private readonly contestLinkCache = new Map<string, { expires: number; value: Array<{ contestId: string; pollingStationId: string }> }>();
  private readonly contestAssignmentCache = new Map<string, { expires: number; value: Array<{ contestId: string; pollingStationId: string }> }>();
  private readonly contestCountingCache = new Map<string, { expires: number; value: Array<{ contestId: string; pollingStationId: string; status: CountingStatus }> }>();
  private readonly contestFinalCache = new Map<string, { expires: number; value: Array<{ contestId: string; pollingStationId: string; verificationStatus: VerificationStatus; numericalStatus: NumericalStatus; voteEntries: { contestCandidateId: string | null; votesReceived: number }[] }> }>();
  private readonly contestEvidenceCache = new Map<string, { expires: number; value: Array<{ contestId: string; pollingStationId: string }> }>();

  private async contest(contestId: string) {
    const cached = this.contestMetaCache.get(contestId);
    if (cached && cached.expires > Date.now()) return cached.value;
    const value = await this.loadContest(contestId);
    this.contestMetaCache.set(contestId, { expires: Date.now() + 5000, value });
    return value;
  }

  private async loadContest(contestId: string) {
    const contest = await this.prisma.electionContest.findUnique({
      where: { id: contestId },
      include: {
        candidates: { include: { candidateProfile: { select: { organizationId: true } } }, orderBy: { ballotNumber: 'asc' } },
        constituency: { include: { election: true, electionType: { select: { id: true, name: true } } } },
      },
    });
    if (!contest) throw new NotFoundException('Contest not found.');
    return contest;
  }

  private async cachedContestLinks(contestIds: string[]) {
    const now = Date.now();
    const missing: string[] = [];
    const links: Array<{ contestId: string; pollingStationId: string }> = [];
    for (const contestId of contestIds) {
      const cached = this.contestLinkCache.get(contestId);
      if (cached && cached.expires > now) links.push(...cached.value);
      else missing.push(contestId);
    }
    if (missing.length) {
      const rows = await this.prisma.stationContestLink.findMany({
        where: { contestId: { in: missing } },
        select: { contestId: true, pollingStationId: true },
      });
      const grouped = new Map<string, Array<{ contestId: string; pollingStationId: string }>>();
      for (const contestId of missing) grouped.set(contestId, []);
      for (const row of rows) grouped.get(row.contestId)?.push(row);
      for (const [contestId, value] of grouped) {
        this.contestLinkCache.set(contestId, { expires: now + 5000, value });
        links.push(...value);
      }
    }
    return links;
  }

  private async cachedContestAssignments(organizationId: string, contestIds: string[]) {
    const now = Date.now();
    const missing: string[] = [];
    const assignments: Array<{ contestId: string; pollingStationId: string }> = [];
    for (const contestId of contestIds) {
      const cacheKey = `${organizationId}:${contestId}`;
      const cached = this.contestAssignmentCache.get(cacheKey);
      if (cached && cached.expires > now) assignments.push(...cached.value);
      else missing.push(contestId);
    }
    if (missing.length) {
      const rows = await this.prisma.pollingAgentAssignment.findMany({
        where: { contestId: { in: missing }, organizationId, status: AccountStatus.ACTIVE },
        select: { contestId: true, pollingStationId: true },
      });
      const grouped = new Map<string, Array<{ contestId: string; pollingStationId: string }>>();
      for (const contestId of missing) grouped.set(contestId, []);
      for (const row of rows) grouped.get(row.contestId)?.push(row);
      for (const [contestId, value] of grouped) {
        this.contestAssignmentCache.set(`${organizationId}:${contestId}`, { expires: now + 5000, value });
        assignments.push(...value);
      }
    }
    return assignments;
  }

  private async cachedContestCounting(organizationId: string, contestIds: string[]) {
    return this.cachedContestRows(
      this.contestCountingCache,
      organizationId,
      contestIds,
      (missing) =>
        this.prisma.stationCountingState.findMany({
          where: { organizationId, contestId: { in: missing } },
          select: { contestId: true, pollingStationId: true, status: true },
        }),
    );
  }

  private async cachedContestFinals(organizationId: string, contestIds: string[]) {
    return this.cachedContestRows(
      this.contestFinalCache,
      organizationId,
      contestIds,
      (missing) =>
        this.prisma.resultSubmission.findMany({
          where: {
            organizationId,
            contestId: { in: missing },
            reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
            isLatestAccepted: true,
          },
          select: {
            contestId: true,
            pollingStationId: true,
            verificationStatus: true,
            numericalStatus: true,
            voteEntries: { select: { contestCandidateId: true, votesReceived: true } },
          },
        }),
    );
  }

  private async cachedContestEvidence(organizationId: string, contestIds: string[]) {
    return this.cachedContestRows(
      this.contestEvidenceCache,
      organizationId,
      contestIds,
      (missing) =>
        this.prisma.resultSubmission.findMany({
          where: {
            organizationId,
            contestId: { in: missing },
            OR: [
              {
                reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
                OR: [{ evidenceStatus: EvidenceStatus.EVIDENCE_ATTACHED }, { evidenceFiles: { some: {} } }],
              },
              {
                reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
                isLatestAccepted: true,
                OR: [{ evidenceStatus: EvidenceStatus.EVIDENCE_ATTACHED }, { evidenceFiles: { some: {} } }],
              },
            ],
          },
          select: { contestId: true, pollingStationId: true },
        }),
      5000,
    );
  }

  private async cachedContestRows<T extends { contestId: string }>(
    cache: Map<string, { expires: number; value: T[] }>,
    organizationId: string,
    contestIds: string[],
    load: (missing: string[]) => Promise<T[]>,
    ttlMs = 1000,
  ) {
    const now = Date.now();
    const generation = this.contestReadGeneration.get(organizationId) || 0;
    const missing: string[] = [];
    const rows: T[] = [];
    for (const contestId of contestIds) {
      const cached = cache.get(`${organizationId}:${contestId}`);
      if (cached && cached.expires > now) rows.push(...cached.value);
      else missing.push(contestId);
    }
    if (missing.length) {
      const loaded = await load(missing);
      const grouped = new Map<string, T[]>();
      for (const contestId of missing) grouped.set(contestId, []);
      for (const row of loaded) grouped.get(row.contestId)?.push(row);
      const current = this.contestReadGeneration.get(organizationId) || 0;
      for (const [contestId, value] of grouped) {
        if (current === generation) {
          cache.set(`${organizationId}:${contestId}`, { expires: now + ttlMs, value });
        }
        rows.push(...value);
      }
    }
    return rows;
  }

  private async dashboardDetails(
    organizationId: string,
    contests: Array<{
      id: string;
      candidates: { id: string; candidateName: string; partyName: string; partySymbol?: string | null; candidateProfile?: { organizationId: string } | null }[];
    }>,
  ) {
    const contestIds = contests.map((contest) => contest.id);
    const details = new Map<string, ReturnType<PartyReportedAggregationService['summarizeDashboardContest']>>();
    if (!contestIds.length) return details;
    const [links, submissions, assignments, countingStates, finals, evidenceRows] = await Promise.all([
      this.cachedContestLinks(contestIds),
      this.prisma.resultSubmission.findMany({
        where: {
          organizationId,
          contestId: { in: contestIds },
          ...PARTY_REPORTED_LATEST,
        },
        select: {
          contestId: true,
          pollingStationId: true,
          submissionTime: true,
          verificationStatus: true,
          voteEntries: { select: { contestCandidateId: true, votesReceived: true } },
        },
      }),
      this.cachedContestAssignments(organizationId, contestIds),
      this.cachedContestCounting(organizationId, contestIds),
      this.cachedContestFinals(organizationId, contestIds),
      this.cachedContestEvidence(organizationId, contestIds),
    ]);
    const linksByContest = groupBy(links, (row) => row.contestId);
    const submissionsByContest = groupBy(submissions, (row) => row.contestId);
    const assignmentsByContest = groupBy(assignments, (row) => row.contestId);
    const countingByContest = groupBy(countingStates, (row) => row.contestId);
    const finalsByContest = groupBy(finals, (row) => row.contestId);
    const evidenceByContest = groupBy(evidenceRows, (row) => row.contestId);
    for (const contest of contests) {
      const own = contest.candidates.find((row) => row.candidateProfile?.organizationId === organizationId);
      if (!own) continue;
      details.set(
        contest.id,
        this.summarizeDashboardContest(
          contest,
          own.id,
          linksByContest.get(contest.id) || [],
          submissionsByContest.get(contest.id) || [],
          assignmentsByContest.get(contest.id) || [],
          countingByContest.get(contest.id) || [],
          finalsByContest.get(contest.id) || [],
          evidenceByContest.get(contest.id) || [],
        ),
      );
    }
    return details;
  }

  private summarizeDashboardContest(
    contest: {
      candidates: { id: string; candidateName: string }[];
    },
    contestCandidateId: string,
    links: { pollingStationId: string }[],
    submissions: {
      pollingStationId: string;
      submissionTime: Date;
      verificationStatus: VerificationStatus;
      voteEntries: { contestCandidateId: string | null; votesReceived: number }[];
    }[],
    assignments: { pollingStationId: string }[],
    countingStates: { pollingStationId: string; status: CountingStatus }[],
    finals: {
      pollingStationId: string;
      verificationStatus: VerificationStatus;
      numericalStatus: NumericalStatus;
      voteEntries: { contestCandidateId: string | null; votesReceived: number }[];
    }[],
    evidenceRows: { pollingStationId: string }[],
  ) {
    const latestByStation = new Map<string, (typeof submissions)[number]>();
    for (const row of submissions) {
      const existing = latestByStation.get(row.pollingStationId);
      if (!existing || row.submissionTime > existing.submissionTime) latestByStation.set(row.pollingStationId, row);
    }
    const assigned = new Set(assignments.map((row) => row.pollingStationId));
    const countingByStation = new Map(countingStates.map((row) => [row.pollingStationId, row.status]));
    const finalByStation = new Map(finals.map((row) => [row.pollingStationId, row]));
    const evidence = new Set(evidenceRows.map((row) => row.pollingStationId));
    let reportedStations = 0;
    let reportedVotes = 0;
    let assignedStations = 0;
    let countingInProgressStations = 0;
    let countingCompletedStations = 0;
    let countingFinalizedStations = 0;
    let form45Stations = 0;
    let verifiedStations = 0;
    let lastUpdated: string | null = null;
    const tileStations: { verificationStatus: string | null; entries: { contestantId: string; votes: number }[] }[] = [];
    for (const link of links) {
      const submission = latestByStation.get(link.pollingStationId);
      const countingStatus = countingByStation.get(link.pollingStationId) || (submission ? CountingStatus.IN_PROGRESS : CountingStatus.NOT_STARTED);
      const final = finalByStation.get(link.pollingStationId);
      const verificationStatus = final?.verificationStatus ?? submission?.verificationStatus ?? null;
      const countingFinal = stationCountingIsFinal({
        countingStatus,
        hasAcceptedFinalResult: Boolean(final && final.voteEntries.length > 0),
        finalNumericalStatus: final?.numericalStatus,
      });
      const finalContestants = uniqueContestants(final?.voteEntries || [], contestCandidateId);
      const finalOwnVotes = finalContestants.filter((row) => row.isOwn).reduce((total, row) => total + row.votes, 0);
      let votes: number | null = null;
      let contestants = finalContestants;
      let submittedAt: string | null = null;
      if (!submission) {
        votes = finalContestants.length ? finalOwnVotes : null;
      } else {
        const ownEntries = submission.voteEntries.filter((entry) => entry.contestCandidateId === contestCandidateId);
        votes = ownEntries.length ? ownEntries.reduce((total, entry) => total + entry.votesReceived, 0) : null;
        contestants = uniqueContestants(submission.voteEntries, contestCandidateId);
        submittedAt = submission.submissionTime.toISOString();
        if (finalContestants.length) {
          contestants = finalContestants;
          votes = finalContestants.some((row) => row.isOwn) ? finalOwnVotes : null;
        }
      }
      const reported = submission ? votes !== null : finalContestants.length > 0;
      if (reported) {
        reportedStations += 1;
        reportedVotes += votes || 0;
      }
      if (assigned.has(link.pollingStationId)) assignedStations += 1;
      if (countingStatus === CountingStatus.IN_PROGRESS) countingInProgressStations += 1;
      if (countingStatus === CountingStatus.COMPLETED) countingCompletedStations += 1;
      if (countingFinal) countingFinalizedStations += 1;
      if (evidence.has(link.pollingStationId)) form45Stations += 1;
      if (verificationStatus === VerificationStatus.VERIFIED) verifiedStations += 1;
      if (contestants.length) {
        tileStations.push({
          verificationStatus,
          entries: contestants.map((entry) => ({ contestantId: entry.contestantId, votes: entry.votes })),
        });
      }
      if (reported && submittedAt && (!lastUpdated || submittedAt > lastUpdated)) lastUpdated = submittedAt;
    }
    const expectedStations = links.length;
    const names: Record<string, string> = {};
    for (const candidate of contest.candidates) names[candidate.id] = candidate.candidateName;
    return {
      expectedStations,
      reportedStations,
      reportingPercent: expectedStations ? Math.round((reportedStations / expectedStations) * 100) : 0,
      reportedVotes,
      summary: voteSummary(contestCandidateId, tileStations, names),
      assignedStations,
      unassignedStations: expectedStations - assignedStations,
      countingInProgressStations,
      countingCompletedStations,
      countingFinalizedStations,
      form45Stations,
      verifiedStations,
      tile: constituencyTile(contestCandidateId, tileStations),
      lastUpdated,
    };
  }

  private async contestDetail(
    organizationId: string,
    contest: {
      id: string;
      constituency: { code: string; name: string };
      candidates?: { id: string; candidateName: string; partyName: string; partySymbol?: string | null }[];
    },
    contestCandidateId: string,
    candidateName: string,
  ) {
    const cacheKey = `${organizationId}:${contest.id}:${contestCandidateId}`;
    const generation = this.contestReadGeneration.get(organizationId) || 0;
    const cached = this.contestDetailCache.get(cacheKey) as { expires: number; generation: number; value: Awaited<ReturnType<PartyReportedAggregationService['buildContestDetail']>> } | undefined;
    if (cached && cached.expires > Date.now() && cached.generation === generation) return cached.value;
    const pending = this.contestDetailInflight.get(cacheKey) as Promise<Awaited<ReturnType<PartyReportedAggregationService['buildContestDetail']>>> | undefined;
    if (pending) return pending;
    const work = this.buildContestDetail(organizationId, contest, contestCandidateId, candidateName)
      .then((value) => {
        if ((this.contestReadGeneration.get(organizationId) || 0) === generation) {
          this.contestDetailCache.set(cacheKey, {
            expires: Date.now() + PartyReportedAggregationService.CONTEST_READ_CACHE_MS,
            generation,
            value,
          });
        }
        return value;
      })
      .finally(() => {
        if (this.contestDetailInflight.get(cacheKey) === work) this.contestDetailInflight.delete(cacheKey);
      });
    this.contestDetailInflight.set(cacheKey, work);
    return work;
  }

  private async buildContestDetail(
    organizationId: string,
    contest: {
      id: string;
      constituency: { code: string; name: string };
      candidates?: { id: string; candidateName: string; partyName: string; partySymbol?: string | null }[];
    },
    contestCandidateId: string,
    candidateName: string,
  ) {
    const [links, submissions, assignments, countingStates, finalEvidence] = await Promise.all([
      this.prisma.stationContestLink.findMany({
        where: { contestId: contest.id },
        include: { pollingStation: true },
        orderBy: { pollingStation: { stationNumber: 'asc' } },
      }),
      this.prisma.resultSubmission.findMany({
        where: {
          organizationId,
          contestId: contest.id,
          reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
        },
        select: {
          id: true,
          pollingStationId: true,
          submissionTime: true,
          verificationStatus: true,
          numericalStatus: true,
          isLatestAccepted: true,
          voteEventKind: true,
          incrementAmount: true,
          previousTotal: true,
          version: true,
          evidenceStatus: true,
          voteEntries: { select: { contestCandidateId: true, votesReceived: true } },
          submittingUser: { select: { id: true, fullName: true } },
          pollingStation: { select: { id: true, stationNumber: true, name: true } },
          evidenceFiles: { select: { id: true, createdAt: true } },
        },
      }),
      this.prisma.pollingAgentAssignment.findMany({
        where: { contestId: contest.id, organizationId, status: AccountStatus.ACTIVE },
        include: { user: { select: { fullName: true, phone: true } } },
      }),
      this.prisma.stationCountingState.findMany({
        where: { organizationId, contestId: contest.id },
      }),
      this.prisma.resultSubmission.findMany({
        where: {
          organizationId,
          contestId: contest.id,
          reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
          isLatestAccepted: true,
        },
        select: {
          id: true,
          pollingStationId: true,
          evidenceStatus: true,
          verificationStatus: true,
          numericalStatus: true,
          evidenceFiles: { select: { id: true, createdAt: true } },
          voteEntries: { select: { contestCandidateId: true, votesReceived: true } },
        },
      }),
    ]);
    const countingByStation = new Map(countingStates.map((row) => [row.pollingStationId, row]));
    const agentsByStation = new Map<string, { name: string; phone: string | null }[]>();
    for (const assignment of assignments) {
      const rows = agentsByStation.get(assignment.pollingStationId) || [];
      const name = assignment.user.fullName;
      if (!rows.some((row) => row.name === name)) {
        rows.push({ name, phone: assignment.user.phone?.trim() || null });
      }
      agentsByStation.set(assignment.pollingStationId, rows);
    }
    const assignedContact = (stationId: string) => {
      const rows = agentsByStation.get(stationId) || [];
      const phones = rows.map((row) => row.phone).filter((phone): phone is string => Boolean(phone));
      return {
        assignedAgent: rows.map((row) => row.name).join(', ') || null,
        assignedAgentPhone: phones.length ? phones.join(', ') : null,
      };
    };
    const byStation = new Map<string, (typeof submissions)[number]>();
    const evidenceByStation = new Map<string, boolean>();
    const additionsByStation = new Map<string, number>();
    const evidenceFilesByStation = new Map<string, { id: string; submissionId: string; createdAt: string | null }[]>();
    const finalByStation = new Map(finalEvidence.map((row) => [row.pollingStationId, row]));
    for (const row of submissions) {
      if (row.numericalStatus !== NumericalStatus.REJECTED_VALIDATION_FAILED) {
        additionsByStation.set(row.pollingStationId, (additionsByStation.get(row.pollingStationId) || 0) + 1);
      }
      if (row.evidenceStatus === EvidenceStatus.EVIDENCE_ATTACHED || row.evidenceFiles.length) {
        evidenceByStation.set(row.pollingStationId, true);
      }
      if (row.evidenceFiles.length) {
        const files = evidenceFilesByStation.get(row.pollingStationId) || [];
        for (const file of row.evidenceFiles) {
          files.push({ id: file.id, submissionId: row.id, createdAt: file.createdAt.toISOString() });
        }
        evidenceFilesByStation.set(row.pollingStationId, files);
      }
      if (!row.isLatestAccepted) continue;
      const existing = byStation.get(row.pollingStationId);
      if (!existing || row.submissionTime > existing.submissionTime) {
        byStation.set(row.pollingStationId, row);
      }
    }
    for (const row of finalEvidence) {
      if (row.evidenceStatus !== EvidenceStatus.EVIDENCE_ATTACHED && !row.evidenceFiles.length) continue;
      evidenceByStation.set(row.pollingStationId, true);
      const files = evidenceFilesByStation.get(row.pollingStationId) || [];
      for (const file of row.evidenceFiles) {
        if (!files.some((existing) => existing.id === file.id)) {
          files.push({ id: file.id, submissionId: row.id, createdAt: file.createdAt.toISOString() });
        }
      }
      evidenceFilesByStation.set(row.pollingStationId, files);
    }
    const halqa = `${contest.constituency.code} · ${contest.constituency.name}`;
    const candidateById = new Map((contest.candidates || []).map((row) => [row.id, row]));
    const stations = links.map((link) => {
      const contact = assignedContact(link.pollingStationId);
      const registeredVoters = link.pollingStation.registeredVoters;
      const assignedAgents = (agentsByStation.get(link.pollingStationId) || []).map((row) => row.name);
      const submission = byStation.get(link.pollingStationId);
      const counting = countingByStation.get(link.pollingStationId);
      const countingStatus = counting?.status || (submission ? CountingStatus.IN_PROGRESS : CountingStatus.NOT_STARTED);
      const final = finalByStation.get(link.pollingStationId);
      const stationFiles = evidenceFilesByStation.get(link.pollingStationId) || [];
      const evidenceAttached = evidenceByStation.get(link.pollingStationId);
      const verificationStatus = final?.verificationStatus ?? submission?.verificationStatus ?? null;
      const countingFinal = stationCountingIsFinal({
        countingStatus,
        hasAcceptedFinalResult: Boolean(final && final.voteEntries.length > 0),
        finalNumericalStatus: final?.numericalStatus,
      });
      const finalContestants = (final?.voteEntries || []).reduce<{ contestantId: string; name: string; party: string; symbol: string; votes: number; isOwn: boolean }[]>((rows, entry) => {
        if (!entry.contestCandidateId || rows.some((row) => row.contestantId === entry.contestCandidateId)) return rows;
        const candidate = candidateById.get(entry.contestCandidateId);
        rows.push({
          contestantId: entry.contestCandidateId,
          name: candidate?.candidateName || 'Contestant',
          party: candidate?.partyName || '',
          symbol: candidate?.partySymbol || '',
          votes: entry.votesReceived,
          isOwn: entry.contestCandidateId === contestCandidateId,
        });
        return rows;
      }, []);
      const finalOwnVotes = finalContestants.filter((row) => row.isOwn).reduce((total, row) => total + row.votes, 0);
      if (!submission) {
        return {
          pollingStationId: link.pollingStationId,
          stationNumber: link.pollingStation.stationNumber,
          name: link.pollingStation.name,
          area: link.pollingStation.area,
          reportingStatus: finalContestants.length ? ('reported' as const) : ('pending' as const),
          votes: finalContestants.length ? finalOwnVotes : null,
          registeredVoters,
          assignedAgent: contact.assignedAgent,
          assignedAgentPhone: contact.assignedAgentPhone,
          contestants: finalContestants,
          acceptedAdditions: 0,
          photoStatus: evidenceAttached ? 'Photo Attached' : 'Photo Pending',
          form45EvidenceStatus: evidenceAttached ? 'Form-45 Attached' : 'Form-45 Pending',
          countingStatus,
          countingStatusLabel: countingLabel(countingStatus),
          countingFinal,
          verificationStatus,
          verificationStatusLabel: verificationStatus ? verificationLabel(verificationStatus) : null,
          submittedAt: null as string | null,
          submissionId: null as string | null,
          reviewSubmissionId: final?.id ?? null,
          evidenceFiles: stationFiles,
          agentName: assignedAgents.join(', ') || '—',
          candidateName,
          halqa,
          submissionStatus: 'Pending',
        };
      }
      const ownEntries = submission.voteEntries.filter((entry) => entry.contestCandidateId === contestCandidateId);
      let votes = ownEntries.length ? ownEntries.reduce((total, entry) => total + entry.votesReceived, 0) : null;
      const seenContestants = new Set<string>();
      let contestants = [];
      for (const entry of submission.voteEntries) {
        if (!entry.contestCandidateId || seenContestants.has(entry.contestCandidateId)) continue;
        seenContestants.add(entry.contestCandidateId);
        const candidate = candidateById.get(entry.contestCandidateId);
        contestants.push({
          contestantId: entry.contestCandidateId,
          name: candidate?.candidateName || 'Contestant',
          party: candidate?.partyName || '',
          symbol: candidate?.partySymbol || '',
          votes: entry.votesReceived,
          isOwn: entry.contestCandidateId === contestCandidateId,
        });
      }
      if (finalContestants.length) {
        contestants = finalContestants;
        votes = finalContestants.some((row) => row.isOwn) ? finalOwnVotes : null;
      }
      return {
        pollingStationId: link.pollingStationId,
        stationNumber: link.pollingStation.stationNumber,
        name: link.pollingStation.name,
        area: link.pollingStation.area,
        reportingStatus: votes === null ? ('pending' as const) : ('reported' as const),
        votes,
        registeredVoters,
        assignedAgent: contact.assignedAgent,
        assignedAgentPhone: contact.assignedAgentPhone,
        contestants,
        acceptedAdditions: additionsByStation.get(link.pollingStationId) || 1,
        photoStatus: evidenceAttached ? 'Photo Attached' : 'Photo Pending',
        form45EvidenceStatus: evidenceAttached ? 'Form-45 Attached' : 'Form-45 Pending',
        countingStatus,
        countingStatusLabel: countingLabel(countingStatus),
        countingFinal,
        verificationStatus,
        verificationStatusLabel: verificationLabel(verificationStatus),
        submittedAt: submission.submissionTime.toISOString(),
        submissionId: submission.id,
        reviewSubmissionId: final?.id ?? null,
        evidenceFiles: stationFiles,
        agentName: submission.submittingUser?.fullName || assignedAgents.join(', ') || '—',
        candidateName,
        halqa,
        submissionStatus: 'Accepted',
      };
    });
    const reported = stations.filter((row) => row.reportingStatus === 'reported');
    const expectedStations = links.length;
    const reportedStations = reported.length;
    const reportedVotes = reported.reduce((total, row) => total + (row.votes || 0), 0);
    const assignedStations = stations.filter((row) => row.assignedAgent).length;
    const countingInProgressStations = stations.filter((row) => row.countingStatus === CountingStatus.IN_PROGRESS).length;
    const countingCompletedStations = stations.filter((row) => row.countingStatus === CountingStatus.COMPLETED).length;
    const countingFinalizedStations = stations.filter((row) => row.countingFinal).length;
    const form45Stations = stations.filter((row) => row.form45EvidenceStatus === 'Form-45 Attached').length;
    const verifiedStations = stations.filter((row) => row.verificationStatus === VerificationStatus.VERIFIED).length;
    const tileStations = stations
      .filter((row) => row.contestants.length)
      .map((row) => ({
        verificationStatus: row.verificationStatus,
        entries: row.contestants.map((entry) => ({ contestantId: entry.contestantId, votes: entry.votes })),
      }));
    const tile = constituencyTile(contestCandidateId, tileStations);
    const names: Record<string, string> = {};
    for (const candidate of contest.candidates || []) names[candidate.id] = candidate.candidateName;
    const summary = voteSummary(contestCandidateId, tileStations, names);
    const lastUpdated = reported.reduce<string | null>((latest, row) => {
      if (!row.submittedAt) return latest;
      if (!latest || row.submittedAt > latest) return row.submittedAt;
      return latest;
    }, null);
    const historySource = submissions.filter((row) => row.numericalStatus !== NumericalStatus.REJECTED_VALIDATION_FAILED);
    const history = historySource
      .sort((a, b) => b.submissionTime.getTime() - a.submissionTime.getTime())
      .map((row) => {
        const ownEntries = row.voteEntries.filter((entry) => entry.contestCandidateId === contestCandidateId);
        const stationTotal = ownEntries.length ? ownEntries.reduce((total, entry) => total + entry.votesReceived, 0) : null;
        const coversEveryContestant = row.voteEntries.length > 1;
        const previousOwn = coversEveryContestant
          ? historySource
              .filter((other) => other.pollingStationId === row.pollingStationId && other.version < row.version)
              .sort((a, b) => b.version - a.version)[0]
          : undefined;
        const previousOwnTotal = previousOwn
          ? previousOwn.voteEntries
              .filter((entry) => entry.contestCandidateId === contestCandidateId)
              .reduce((total, entry) => total + entry.votesReceived, 0)
          : 0;
        const votesAdded =
          stationTotal === null
            ? null
            : coversEveryContestant
              ? stationTotal - previousOwnTotal
              : row.voteEventKind === VoteEventKind.INCREMENT
                ? row.incrementAmount ?? 0
                : stationTotal;
        const previousStationTotal =
          stationTotal === null
            ? null
            : coversEveryContestant
              ? previousOwnTotal
              : row.previousTotal ??
                (row.voteEventKind === VoteEventKind.INCREMENT ? Math.max(0, stationTotal - (votesAdded ?? 0)) : 0);
        return {
          submissionId: row.id,
          agentName: row.submittingUser?.fullName || '—',
          pollingStationId: row.pollingStationId,
          pollingStation: `${row.pollingStation.stationNumber} · ${row.pollingStation.name}`,
          constituency: contest.constituency,
          halqa,
          votesAdded,
          previousStationTotal,
          updatedStationTotal: stationTotal,
          stationTotal,
          submittedAt: row.submissionTime.toISOString(),
          voteEventKind: row.voteEventKind,
          status: row.isLatestAccepted ? 'Provisional' : 'Superseded',
          form45EvidenceStatus:
            row.evidenceStatus === EvidenceStatus.EVIDENCE_ATTACHED || row.evidenceFiles.length
              ? 'Photo Attached'
              : 'Photo Pending',
          evidenceFiles: row.evidenceFiles.map((file) => ({ id: file.id, submissionId: row.id })),
        };
      });
    const fullForm45Records = await this.prisma.resultSubmission.findMany({
      where: {
        organizationId,
        contestId: contest.id,
        reportKind: ResultReportKind.FULL_FORM45,
      },
      select: {
        id: true,
        pollingStationId: true,
        submissionTime: true,
        isLatestAccepted: true,
        numericalStatus: true,
        pollingStation: { select: { stationNumber: true, name: true } },
      },
      orderBy: { submissionTime: 'desc' },
      take: 50,
    });
    return {
      expectedStations,
      reportedStations,
      pendingStations: Math.max(0, expectedStations - reportedStations),
      reportingPercent: expectedStations ? Math.round((reportedStations / expectedStations) * 100) : 0,
      reportedVotes,
      summary,
      assignedStations,
      unassignedStations: stations.length - assignedStations,
      countingInProgressStations,
      countingCompletedStations,
      countingFinalizedStations,
      form45Stations,
      verifiedStations,
      tile,
      lastUpdated,
      stations,
      recentSubmissions: history.slice(0, 8),
      submissionHistory: history,
      fullForm45Records: fullForm45Records.map((row) => ({
        submissionId: row.id,
        pollingStation: `${row.pollingStation.stationNumber} · ${row.pollingStation.name}`,
        submittedAt: row.submissionTime.toISOString(),
        status: row.isLatestAccepted ? 'Accepted Form-45' : row.numericalStatus,
        label: 'Historical full Form-45 (separate from party-reported totals)',
      })),
    };
  }
}

function groupBy<T>(rows: T[], key: (row: T) => string) {
  const grouped = new Map<string, T[]>();
  for (const row of rows) {
    const id = key(row);
    const list = grouped.get(id) || [];
    list.push(row);
    grouped.set(id, list);
  }
  return grouped;
}

function uniqueContestants(
  entries: { contestCandidateId: string | null; votesReceived: number }[],
  contestCandidateId: string,
) {
  const seen = new Set<string>();
  const contestants: { contestantId: string; votes: number; isOwn: boolean }[] = [];
  for (const entry of entries) {
    if (!entry.contestCandidateId || seen.has(entry.contestCandidateId)) continue;
    seen.add(entry.contestCandidateId);
    contestants.push({
      contestantId: entry.contestCandidateId,
      votes: entry.votesReceived,
      isOwn: entry.contestCandidateId === contestCandidateId,
    });
  }
  return contestants;
}

function countingLabel(status: CountingStatus) {
  if (status === CountingStatus.COMPLETED) return 'Counting Completed';
  if (status === CountingStatus.IN_PROGRESS) return 'Counting In Progress';
  return 'Not Started';
}

function verificationLabel(status: VerificationStatus | null) {
  if (!status) return null;
  if (status === VerificationStatus.VERIFIED) return 'Verified';
  if (status === VerificationStatus.DISPUTED) return 'Disputed';
  return 'Pending Review';
}
