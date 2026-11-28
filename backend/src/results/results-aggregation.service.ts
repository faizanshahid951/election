import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountStatus, ElectionStatus, NumericalStatus, Prisma, UserRole, VerificationStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { FULL_FORM45_LATEST } from './report-kind';

const label = 'Internal provisional result. Not an official declaration. Coverage is stations reported, not votes counted.';

@Injectable()
export class ResultsAggregationService {
  constructor(private prisma: PrismaService) {}

  async candidateDashboard(user: any) {
    if (user.role !== UserRole.CANDIDATE) throw new ForbiddenException('Only a candidate can open this dashboard.');
    const contestId = user.candidateProfile?.assignedContestId;
    if (!contestId) throw new NotFoundException('No contest is assigned to this candidate.');
    const summary = await this.summary(user, contestId);
    const stations = await this.stations(user, contestId, {});
    return { ...summary, stations: stations.rows, label };
  }

  async commandOverview(user: any) {
    const activity = await this.recentAudit(user);
    if (user.role === UserRole.SUPER_ADMIN) {
      const contests = await this.prisma.electionContest.findMany({
        where: { submissions: { some: FULL_FORM45_LATEST } },
        include: {
          candidates: { orderBy: { ballotNumber: 'asc' } },
          constituency: { include: { election: true } },
        },
        take: 80,
      });
      const summaries = [];
      for (const contest of contests) summaries.push(await this.summarize(null, contest));
      const [elections, constituencies, organizations, stations, acceptedResults, users, pendingReview] =
        await Promise.all([
          this.prisma.election.count(),
          this.prisma.constituency.count(),
          this.prisma.organization.count(),
          this.prisma.pollingStation.count(),
          this.prisma.resultSubmission.count({ where: FULL_FORM45_LATEST }),
          this.prisma.user.groupBy({ by: ['role'], _count: true }),
          this.prisma.resultSubmission.count({
            where: { ...FULL_FORM45_LATEST, verificationStatus: VerificationStatus.PENDING_REVIEW },
          }),
        ]);
      const election = await this.prisma.election.findFirst({ orderBy: { date: 'desc' } });
      return {
        kind: 'platform',
        label,
        election: election
          ? { id: election.id, title: election.title, status: election.status, isSynthetic: election.isSynthetic }
          : null,
        kpis: [
          { label: 'Elections', value: String(elections), helper: 'Registry records', tone: 'neutral' },
          { label: 'Constituencies', value: String(constituencies), helper: 'Includes labelled synthetic seats', tone: 'neutral' },
          { label: 'Organizations', value: String(organizations), helper: 'Includes leftover QA tenants', tone: 'neutral' },
          { label: 'Polling stations', value: String(stations), helper: 'Shared geographic references', tone: 'neutral' },
          { label: 'Accepted internal reports', value: String(acceptedResults), helper: 'Count of latest accepted rows only', tone: 'info' },
          { label: 'Pending reviews', value: String(pendingReview), helper: 'Party-scoped verification, not public', tone: 'warning' },
        ],
        users: Object.fromEntries(users.map((row) => [row.role, row._count])),
        contests: summaries,
        activity,
        attention: [
          { label: 'Pending verification (all tenants)', count: pendingReview, meta: 'Visible to each party only in review' },
        ],
      };
    }
    if (user.role === UserRole.PARTY_ADMIN) {
      const dashboard = await this.partyDashboard(user, {});
      const attention = await this.partyAttention(user.organizationId);
      return { kind: 'party', ...dashboard, activity, attention };
    }
    if (user.role === UserRole.CANDIDATE) {
      const dashboard = await this.candidateDashboard(user);
      return {
        kind: 'candidate',
        ...dashboard,
        contests: [dashboard],
        constituencies: 1,
        leading: dashboard.organizationStatus === 'leading' ? 1 : 0,
        trailing: dashboard.organizationStatus === 'trailing' ? 1 : 0,
        tied: dashboard.organizationStatus === 'tied' ? 1 : 0,
        noResult: dashboard.organizationStatus === 'no_result' ? 1 : 0,
        activity,
        attention: [
          { label: 'Pending stations', count: dashboard.pendingStations, meta: 'Expected stations without an accepted report' },
          { label: 'Evidence pending', count: dashboard.evidencePending, meta: 'Does not change vote totals' },
        ],
      };
    }
    throw new ForbiddenException('This overview is not available for the signed-in role.');
  }

  private async recentAudit(user: any) {
    const where =
      user.role === UserRole.SUPER_ADMIN
        ? {}
        : user.role === UserRole.CANDIDATE
          ? { organizationId: user.organizationId, userId: user.id }
          : { organizationId: user.organizationId };
    return this.prisma.auditLog.findMany({
      where,
      include: { user: { select: { fullName: true, role: true } } },
      orderBy: { createdAt: 'desc' },
      take: 12,
    });
  }

  private async partyAttention(organizationId: string) {
    const contestIds = [
      ...new Set(
        (
          await this.prisma.contestCandidate.findMany({
            where: { candidateProfile: { organizationId } },
            select: { contestId: true },
          })
        ).map((row) => row.contestId),
      ),
    ];
    const [links, assignments, invitations, pendingReview, disputed] = await Promise.all([
      contestIds.length
        ? this.prisma.stationContestLink.findMany({
            where: { contestId: { in: contestIds } },
            select: { pollingStationId: true, contestId: true },
          })
        : Promise.resolve([]),
      this.prisma.pollingAgentAssignment.findMany({
        where: { organizationId, status: AccountStatus.ACTIVE },
        select: { pollingStationId: true, contestId: true },
      }),
      this.prisma.pollingAgentInvitation.count({
        where: { organizationId, usedAt: null, expiresAt: { gt: new Date() } },
      }),
      this.prisma.resultSubmission.count({
        where: { organizationId, ...FULL_FORM45_LATEST, verificationStatus: VerificationStatus.PENDING_REVIEW },
      }),
      this.prisma.resultSubmission.count({
        where: { organizationId, ...FULL_FORM45_LATEST, verificationStatus: VerificationStatus.DISPUTED },
      }),
    ]);
    const covered = new Set(assignments.map((row) => `${row.pollingStationId}:${row.contestId}`));
    const unassigned = links.filter((row) => !covered.has(`${row.pollingStationId}:${row.contestId}`)).length;
    return [
      { label: 'Stations without an org agent', count: unassigned, meta: 'Links with no active assignment for this party' },
      { label: 'Open agent invitations', count: invitations, meta: 'Unused tokens that have not expired' },
      { label: 'Results awaiting verification', count: pendingReview, meta: 'Latest accepted internal reports' },
      { label: 'Disputed reports', count: disputed, meta: 'Verification marked disputed' },
    ];
  }

  async partyDashboard(user: any, filters: Record<string, string | undefined>) {
    if (user.role !== UserRole.PARTY_ADMIN && user.role !== UserRole.SUPER_ADMIN) {
      throw new ForbiddenException('Only a party admin can open this dashboard.');
    }
    if (user.role === UserRole.SUPER_ADMIN && !filters.organizationId) {
      const contests = await this.prisma.electionContest.findMany({
        where: { submissions: { some: FULL_FORM45_LATEST } },
        include: {
          candidates: { orderBy: { ballotNumber: 'asc' } },
          constituency: { include: { election: true } },
        },
        take: 80,
      });
      const summaries = [];
      for (const contest of contests) summaries.push(await this.summarize(null, contest));
      return {
        label,
        constituencies: summaries.length,
        contests: summaries,
        expectedStations: summaries.reduce((total, row) => total + row.expectedStations, 0),
        reportedStations: summaries.reduce((total, row) => total + row.reportedStations, 0),
        pendingStations: summaries.reduce((total, row) => total + row.pendingStations, 0),
      };
    }
    if (user.role === UserRole.SUPER_ADMIN && filters.organizationId) {
      user = { ...user, organizationId: filters.organizationId };
    }
    if (!user.organizationId) throw new ForbiddenException('Organization scope is required.');
    const contests = await this.visibleContests(user.organizationId, filters);
    const summaries = [];
    for (const contest of contests) summaries.push(await this.summarize(user.organizationId, contest));
    const filtered = filters.reporting
      ? summaries.filter((row) => row.reportingStatus === filters.reporting)
      : summaries;
    const candidateId = filters.candidate;
    const scoped = candidateId
      ? filtered.filter((row) => row.candidates.some((candidate) => candidate.candidateProfileId === candidateId || candidate.id === candidateId))
      : filtered;
    const reportedVotes = scoped.reduce((total, row) => total + (row.reportedStations ? row.validBallots : 0), 0);
    return {
      label,
      partyWideReportedValidBallots: {
        value: reportedVotes,
        note: 'Sum of internal reports across the contests in this view. Not an official party election result.',
      },
      activeCandidates: new Set(scoped.flatMap((row) => row.candidates.filter((c) => c.candidateProfileId).map((c) => c.candidateProfileId))).size,
      constituencies: scoped.length,
      expectedStations: scoped.reduce((total, row) => total + row.expectedStations, 0),
      reportedStations: scoped.reduce((total, row) => total + row.reportedStations, 0),
      pendingStations: scoped.reduce((total, row) => total + row.pendingStations, 0),
      leading: scoped.filter((row) => row.organizationStatus === 'leading').length,
      trailing: scoped.filter((row) => row.organizationStatus === 'trailing').length,
      tied: scoped.filter((row) => row.organizationStatus === 'tied').length,
      noResult: scoped.filter((row) => row.organizationStatus === 'no_result').length,
      evidencePending: scoped.reduce((total, row) => total + row.evidencePending, 0),
      contests: scoped,
    };
  }

  async summary(user: any, contestId: string) {
    await this.assertAccess(user, contestId);
    const contest = await this.contest(contestId);
    return this.summarize(user.role === UserRole.SUPER_ADMIN ? null : user.organizationId, contest, user.candidateProfile?.id);
  }

  async candidates(user: any, contestId: string) {
    const row = await this.summary(user, contestId);
    return { label, contestId, candidates: row.candidates, reportedStations: row.reportedStations };
  }

  async stations(user: any, contestId: string, query: { q?: string; status?: string; page?: string; sort?: string }) {
    await this.assertAccess(user, contestId);
    const page = Math.max(1, Number(query.page) || 1);
    const links = await this.prisma.stationContestLink.findMany({
      where: { contestId },
      include: { pollingStation: true },
    });
    const submissions = await this.prisma.resultSubmission.findMany({
      where: {
        ...(user.role === UserRole.SUPER_ADMIN ? {} : { organizationId: user.organizationId }),
        contestId,
        ...FULL_FORM45_LATEST,
        numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
      },
      include: { voteEntries: true },
    });
    const byStation = new Map(submissions.map((row) => [row.pollingStationId, row]));
    let rows = links.map((link) => {
      const submission = byStation.get(link.pollingStationId);
      const votes = submission ? submission.voteEntries.reduce((total, entry) => total + entry.votesReceived, 0) : null;
      return {
        pollingStationId: link.pollingStationId,
        stationNumber: link.pollingStation.stationNumber,
        name: link.pollingStation.name,
        area: link.pollingStation.area,
        reportingStatus: submission ? 'reported' : 'pending',
        votes,
        validBallots: submission?.validBallots ?? null,
        rejectedBallots: submission?.rejectedBallots ?? null,
        evidenceStatus: submission?.evidenceStatus ?? null,
        submissionId: submission?.id ?? null,
        updatedAt: submission?.submissionTime ?? null,
      };
    });
    if (query.q) {
      const q = query.q.toLowerCase();
      rows = rows.filter((row) => `${row.stationNumber} ${row.name} ${row.area}`.toLowerCase().includes(q));
    }
    if (query.status === 'reported' || query.status === 'pending') {
      rows = rows.filter((row) => row.reportingStatus === query.status);
    }
    rows.sort((a, b) => {
      if (query.sort === 'votes') return (b.votes ?? -1) - (a.votes ?? -1);
      if (query.sort === 'status') return a.reportingStatus.localeCompare(b.reportingStatus);
      return a.stationNumber.localeCompare(b.stationNumber);
    });
    const start = (page - 1) * 25;
    return { label, total: rows.length, page, rows: rows.slice(start, start + 25) };
  }

  async station(user: any, stationId: string, contestId?: string) {
    if (!contestId) throw new NotFoundException('contestId is required.');
    await this.assertAccess(user, contestId);
    const link = await this.prisma.stationContestLink.findUnique({
      where: { pollingStationId_contestId: { pollingStationId: stationId, contestId } },
      include: { pollingStation: true },
    });
    if (!link) throw new NotFoundException('Station not found for this contest.');
    const submission = await this.prisma.resultSubmission.findFirst({
      where: {
        ...(user.role === UserRole.SUPER_ADMIN ? {} : { organizationId: user.organizationId }),
        contestId,
        pollingStationId: stationId,
        ...FULL_FORM45_LATEST,
        numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
      },
      include: { voteEntries: { include: { contestCandidate: true } } },
    });
    return {
      label,
      station: link.pollingStation,
      reportingStatus: submission ? 'reported' : 'pending',
      votes: submission ? submission.voteEntries : null,
      updatedAt: submission?.submissionTime ?? null,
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

  private async visibleContests(organizationId: string, filters: Record<string, string | undefined>) {
    const constituency: Prisma.ConstituencyWhereInput = {};
    if (filters.election) constituency.electionId = filters.election;
    if (filters.assembly) constituency.assembly = filters.assembly;
    if (filters.province) constituency.province = filters.province;
    if (filters.district) constituency.district = filters.district;
    if (filters.constituency) constituency.code = filters.constituency;
    return this.prisma.electionContest.findMany({
      where: {
        ...(Object.keys(constituency).length ? { constituency } : {}),
        OR: [
          { agentAssignments: { some: { organizationId } } },
          { submissions: { some: { organizationId, ...FULL_FORM45_LATEST } } },
        ],
      },
      include: {
        candidates: { orderBy: { ballotNumber: 'asc' } },
        constituency: { include: { election: true } },
      },
    });
  }

  private async contest(contestId: string) {
    const contest = await this.prisma.electionContest.findUnique({
      where: { id: contestId },
      include: {
        candidates: { orderBy: { ballotNumber: 'asc' } },
        constituency: { include: { election: true } },
      },
    });
    if (!contest) throw new NotFoundException('Contest not found.');
    return contest;
  }

  private async assertAccess(user: any, contestId: string) {
    if (user.role === UserRole.CANDIDATE) {
      if (user.candidateProfile?.assignedContestId !== contestId) throw new NotFoundException('Contest not found.');
      return;
    }
    if (user.role === UserRole.SUPER_ADMIN) return;
    if (user.role !== UserRole.PARTY_ADMIN) throw new ForbiddenException('You cannot view these results.');
    const allowed = await this.prisma.electionContest.findFirst({
      where: {
        id: contestId,
        OR: [
          { agentAssignments: { some: { organizationId: user.organizationId } } },
          { submissions: { some: { organizationId: user.organizationId } } },
          { candidates: { some: { candidateProfile: { organizationId: user.organizationId } } } },
        ],
      },
    });
    if (!allowed) throw new NotFoundException('Contest not found.');
  }

  private async summarize(organizationId: string | null, contest: any, viewerProfileId?: string) {
    const [expectedStations, submissions] = await Promise.all([
      this.prisma.stationContestLink.count({ where: { contestId: contest.id } }),
      this.prisma.resultSubmission.findMany({
        where: {
          ...(organizationId ? { organizationId } : {}),
          contestId: contest.id,
          ...FULL_FORM45_LATEST,
          numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
        },
        include: { voteEntries: true },
      }),
    ]);
    const reportedStations = submissions.length;
    const sums = new Map<string, number>();
    for (const submission of submissions) {
      for (const entry of submission.voteEntries) {
        sums.set(entry.contestCandidateId, (sums.get(entry.contestCandidateId) || 0) + entry.votesReceived);
      }
    }
    const hasResults = reportedStations > 0;
    const candidates = contest.candidates.map((candidate) => ({
      id: candidate.id,
      candidateProfileId: candidate.candidateProfileId,
      candidateName: candidate.candidateName,
      partyName: candidate.partyName,
      votes: hasResults ? sums.get(candidate.id) || 0 : null,
    }));
    if (hasResults) {
      const totals = candidates.map((candidate) => Number(candidate.votes)).filter((value, index, all) => all.indexOf(value) === index).sort((a, b) => b - a);
      for (const candidate of candidates) {
        (candidate as any).rank = totals.indexOf(Number(candidate.votes)) + 1;
      }
    }
    const top = hasResults ? Math.max(...candidates.map((candidate) => candidate.votes as number)) : null;
    const tiedAtTop = hasResults && candidates.filter((candidate) => candidate.votes === top).length > 1;
    const own = viewerProfileId ? candidates.find((candidate) => candidate.candidateProfileId === viewerProfileId) : candidates[0];
    const ownVotes = own?.votes ?? null;
    let organizationStatus = 'no_result';
    if (hasResults && ownVotes !== null) {
      organizationStatus = ownVotes === top ? (tiedAtTop ? 'tied' : 'leading') : 'trailing';
    }
    const lastUpdated = submissions.reduce<Date | null>((latest, row) => {
      if (!latest || row.submissionTime > latest) return row.submissionTime;
      return latest;
    }, null);
    return {
      label,
      contestId: contest.id,
      contestTitle: contest.contestTitle,
      election: contest.constituency.election.title,
      electionStatus: contest.constituency.election.status as ElectionStatus,
      archived: contest.constituency.election.status === ElectionStatus.ARCHIVED,
      constituency: {
        code: contest.constituency.code,
        name: contest.constituency.name,
        assembly: contest.constituency.assembly,
        province: contest.constituency.province,
        district: contest.constituency.district,
      },
      expectedStations,
      reportedStations,
      pendingStations: Math.max(0, expectedStations - reportedStations),
      coveragePercent: expectedStations ? Math.round((reportedStations / expectedStations) * 100) : 0,
      validBallots: hasResults ? submissions.reduce((total, row) => total + row.validBallots, 0) : null,
      rejectedBallots: hasResults ? submissions.reduce((total, row) => total + row.rejectedBallots, 0) : null,
      totalBallots: hasResults ? submissions.reduce((total, row) => total + row.totalBallotsCast, 0) : null,
      evidencePending: submissions.filter((row) => row.evidenceStatus === 'EVIDENCE_PENDING').length,
      evidenceAttached: submissions.filter((row) => row.evidenceStatus === 'EVIDENCE_ATTACHED').length,
      disputed: submissions.filter((row) => row.verificationStatus === VerificationStatus.DISPUTED).length,
      candidates,
      ownCandidate: own || null,
      organizationStatus,
      margin: hasResults && ownVotes !== null && top !== null ? Math.abs(top - ownVotes) : null,
      tied: organizationStatus === 'tied',
      lastUpdated,
      reportingStatus: reportedStations === 0 ? 'no_result' : reportedStations === expectedStations ? 'complete' : 'partial',
    };
  }
}
