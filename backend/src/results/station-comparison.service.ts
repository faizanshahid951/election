import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EvidenceStatus, ResultReportKind, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertRegisteredContest } from '../common/candidate-contest-access';
import { evidenceReviewLabel, stationComparison } from './station-standing';

type SnapshotRow = {
  id: string;
  displayName?: string;
  affiliation?: string;
  partyName?: string | null;
  ballotNumber?: number | null;
  candidateProfileId?: string | null;
};

type VoteLine = { contestantId: string; votes: number };

const SOURCE = 'Party-Reported Station Result';

function statusLabel(kind: 'pending' | 'incomplete' | 'reported', standing: 'LEADING' | 'TRAILING' | 'TIED' | null) {
  if (kind === 'pending') return 'Pending';
  if (kind === 'incomplete') return 'Incomplete';
  if (standing === 'LEADING') return 'Leading in Reported Votes';
  if (standing === 'TRAILING') return 'Trailing in Reported Votes';
  return 'Tied in Reported Votes';
}

function progress(reported: number, total: number) {
  if (!total) return null;
  return Math.round((reported * 100) / total);
}

function sameIds(left: string[], right: string[]) {
  if (left.length !== right.length) return false;
  const a = [...left].sort();
  const b = [...right].sort();
  return a.every((id, index) => id === b[index]);
}

@Injectable()
export class StationComparisonService {
  private readonly constituenciesCache = new Map<string, { expires: number; generation: number; value: unknown }>();
  private readonly constituenciesInflight = new Map<string, Promise<unknown>>();
  private readonly constituenciesGeneration = new Map<string, number>();
  private static readonly CONSTITUENCIES_CACHE_MS = 250;

  constructor(private prisma: PrismaService) {}

  invalidateConstituencies(organizationId: string) {
    this.constituenciesCache.delete(organizationId);
    this.constituenciesGeneration.set(organizationId, (this.constituenciesGeneration.get(organizationId) || 0) + 1);
  }

  async constituencies(user: { id: string; role: UserRole; organizationId: string | null; candidateProfile?: { assignedContestId?: string | null } | null }) {
    this.assertParty(user);
    const organizationId = user.organizationId as string;
    const generation = this.constituenciesGeneration.get(organizationId) || 0;
    const cached = this.constituenciesCache.get(organizationId);
    if (cached && cached.expires > Date.now() && cached.generation === generation) return cached.value;
    const pending = this.constituenciesInflight.get(organizationId);
    if (pending) return pending;
    const work = this.buildConstituencies(organizationId)
      .then((value) => {
        if ((this.constituenciesGeneration.get(organizationId) || 0) === generation) {
          this.constituenciesCache.set(organizationId, {
            expires: Date.now() + StationComparisonService.CONSTITUENCIES_CACHE_MS,
            generation,
            value,
          });
        }
        return value;
      })
      .finally(() => {
        if (this.constituenciesInflight.get(organizationId) === work) this.constituenciesInflight.delete(organizationId);
      });
    this.constituenciesInflight.set(organizationId, work);
    return work;
  }

  private async buildConstituencies(organizationId: string) {
    const contests = await this.authorizedContests(organizationId);
    const loaded = await this.loadContestBatch(organizationId, contests.map((contest) => contest.id));
    const rows = [];
    for (const contest of contests) rows.push(this.contestRowFromBuilt(contest, this.buildContestFromLoaded(contest, loaded)));
    return { label: SOURCE, officialCertification: false, rows };
  }

  async stations(user: { id: string; role: UserRole; organizationId: string | null; candidateProfile?: { id?: string; assignedContestId?: string | null } | null }, contestId: string) {
    const contest = await this.authorizedContest(user, contestId);
    const built = await this.buildContest(user.organizationId as string, contest, user.candidateProfile?.id);
    return {
      label: SOURCE,
      officialCertification: false,
      contestId: contest.id,
      election: contest.constituency.election.title,
      constituency: `${contest.constituency.code} · ${contest.constituency.name}${contest.constituency.electionType?.name ? ` · ${contest.constituency.electionType.name}` : ""}`,
      ownCandidate: built.ownCandidate,
      coverage: built.coverage,
      stations: built.stations,
    };
  }

  async stationDetail(
    user: { id: string; role: UserRole; organizationId: string | null; candidateProfile?: { id?: string; assignedContestId?: string | null } | null },
    contestId: string,
    stationId: string,
  ) {
    const contest = await this.authorizedContest(user, contestId);
    const link = contest.stationLinks.find((row) => row.pollingStationId === stationId);
    if (!link) throw new NotFoundException('Polling station not found.');
    const built = await this.buildContest(user.organizationId as string, contest, user.candidateProfile?.id);
    const station = built.stations.find((row) => row.pollingStationId === stationId);
    if (!station) throw new NotFoundException('Polling station not found.');
    return {
      label: SOURCE,
      officialCertification: false,
      readOnly: true,
      contestId: contest.id,
      election: contest.constituency.election.title,
      constituency: `${contest.constituency.code} · ${contest.constituency.name}${contest.constituency.electionType?.name ? ` · ${contest.constituency.electionType.name}` : ""}`,
      ...station,
      comparisonScope: 'This comparison uses accepted final station counts for this polling station only. It is not an official result.',
    };
  }

  private assertParty(user: { role: UserRole }) {
    if (user.role !== UserRole.PARTY_ADMIN) throw new ForbiddenException('You cannot view these constituency results.');
  }

  private async authorizedContest(
    user: { id: string; role: UserRole; organizationId: string | null; candidateProfile?: { assignedContestId?: string | null } | null },
    contestId: string,
  ) {
    if (!user.organizationId) throw new ForbiddenException('You cannot view these results.');
    if (user.role === UserRole.CANDIDATE) {
      await assertRegisteredContest(this.prisma, user, contestId);
    } else if (user.role === UserRole.PARTY_ADMIN) {
      const allowed = await this.authorizedContests(user.organizationId);
      if (!allowed.some((row) => row.id === contestId)) throw new NotFoundException('Contest not found.');
    } else {
      throw new ForbiddenException('You cannot view these results.');
    }
    const contest = await this.prisma.electionContest.findUnique({
      where: { id: contestId },
      include: {
        constituency: { include: { election: true, electionType: { select: { id: true, name: true } } } },
        stationLinks: { include: { pollingStation: true } },
      },
    });
    if (!contest) throw new NotFoundException('Contest not found.');
    return contest;
  }

  private async authorizedContests(organizationId: string) {
    return this.prisma.electionContest.findMany({
      where: {
        OR: [
          { candidates: { some: { managedByOrganizationId: organizationId } } },
          { contestantRosters: { some: { organizationId } } },
          { agentAssignments: { some: { organizationId } } },
          {
            submissions: {
              some: { organizationId, reportKind: ResultReportKind.STATION_COMPLETE_RESULT, isLatestAccepted: true },
            },
          },
        ],
      },
      include: {
        constituency: { include: { election: true, electionType: { select: { id: true, name: true } } } },
        stationLinks: { include: { pollingStation: true } },
      },
      orderBy: [{ constituency: { election: { date: 'desc' } } }, { constituency: { code: 'asc' } }],
    });
  }

  private async contestRow(organizationId: string, contest: Awaited<ReturnType<StationComparisonService['authorizedContests']>>[number]) {
    const built = await this.buildContest(organizationId, contest);
    return this.contestRowFromBuilt(contest, built);
  }

  private contestRowFromBuilt(
    contest: Awaited<ReturnType<StationComparisonService['authorizedContests']>>[number],
    built: Awaited<ReturnType<StationComparisonService['buildContest']>>,
  ) {
    return {
      contestId: contest.id,
      election: contest.constituency.election.title,
      electionId: contest.constituency.electionId,
      electionStatus: contest.constituency.election.status,
      electionDate: contest.constituency.election.date.toISOString(),
      electionTypeId: contest.constituency.electionType?.id || null,
      electionTypeName: contest.constituency.electionType?.name || null,
      constituency: `${contest.constituency.code} · ${contest.constituency.name}${contest.constituency.electionType?.name ? ` · ${contest.constituency.electionType.name}` : ""}`,
      ownCandidate: built.ownCandidate,
      ownVotes: built.coverage.ownVotes,
      highestOpponentVotes: built.coverage.highestOpponentVotes,
      ownVoteShare: built.coverage.ownVoteShare,
      voteDifference: built.coverage.voteDifference,
      voteShareDifference: built.coverage.voteShareDifference,
      status: built.coverage.status,
      stationsReported: built.coverage.stationsReported,
      totalStations: built.coverage.totalStations,
      reportingProgress: built.coverage.reportingProgress,
      coverageLabel: built.coverage.coverageLabel,
      coverageNote: built.coverage.coverageNote,
      highestOpponentContestantId: built.coverage.highestOpponentContestantId,
      lastUpdated: built.coverage.lastUpdated,
      label: SOURCE,
      officialCertification: false,
    };
  }

  private async loadContestBatch(organizationId: string, contestIds: string[]) {
    const empty = {
      rosterByContest: new Map<string, { status: string; versions: { id: string; snapshot: unknown }[] }>(),
      finalsByContest: new Map<string, any[]>(),
      assignmentsByContest: new Map<string, { pollingStationId: string; user: { fullName: string } }[]>(),
    };
    if (!contestIds.length) return empty;
    const [rosters, finals, assignments] = await Promise.all([
      this.prisma.contestantRoster.findMany({
        where: { organizationId, contestId: { in: contestIds } },
        include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
      }),
      this.prisma.resultSubmission.findMany({
        where: {
          organizationId,
          contestId: { in: contestIds },
          reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
          isLatestAccepted: true,
        },
        include: {
          voteEntries: true,
          evidenceFiles: { select: { id: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
          submittingUser: { select: { id: true, fullName: true } },
        },
      }),
      this.prisma.pollingAgentAssignment.findMany({
        where: { organizationId, contestId: { in: contestIds }, status: 'ACTIVE' },
        include: { user: { select: { fullName: true } } },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const rosterByContest = new Map(rosters.map((row) => [row.contestId, row]));
    const finalsByContest = new Map<string, typeof finals>();
    for (const row of finals) {
      const list = finalsByContest.get(row.contestId) || [];
      list.push(row);
      finalsByContest.set(row.contestId, list);
    }
    const assignmentsByContest = new Map<string, typeof assignments>();
    for (const row of assignments) {
      const list = assignmentsByContest.get(row.contestId) || [];
      list.push(row);
      assignmentsByContest.set(row.contestId, list);
    }
    return { rosterByContest, finalsByContest, assignmentsByContest };
  }

  private buildContestFromLoaded(
    contest: {
      id: string;
      stationLinks: { pollingStationId: string; pollingStation: { id: string; stationNumber: string; name: string } }[];
    },
    loaded: Awaited<ReturnType<StationComparisonService['loadContestBatch']>>,
    candidateProfileId?: string | null,
  ) {
    return this.assembleContest(
      contest,
      loaded.rosterByContest.get(contest.id) || null,
      loaded.finalsByContest.get(contest.id) || [],
      loaded.assignmentsByContest.get(contest.id) || [],
      candidateProfileId,
    );
  }

  private async buildContest(
    organizationId: string,
    contest: {
      id: string;
      stationLinks: { pollingStationId: string; pollingStation: { id: string; stationNumber: string; name: string } }[];
    },
    candidateProfileId?: string | null,
  ) {
    const roster = await this.prisma.contestantRoster.findUnique({
      where: { organizationId_contestId: { organizationId, contestId: contest.id } },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    const finals = await this.prisma.resultSubmission.findMany({
      where: {
        organizationId,
        contestId: contest.id,
        reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
        isLatestAccepted: true,
      },
      include: {
        voteEntries: true,
        evidenceFiles: { select: { id: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
        submittingUser: { select: { id: true, fullName: true } },
      },
    });
    const assignments = await this.prisma.pollingAgentAssignment.findMany({
      where: { organizationId, contestId: contest.id, status: 'ACTIVE' },
      include: { user: { select: { fullName: true } } },
      orderBy: { createdAt: 'asc' },
    });
    return this.assembleContest(contest, roster, finals, assignments, candidateProfileId);
  }

  private assembleContest(
    contest: {
      id: string;
      stationLinks: { pollingStationId: string; pollingStation: { id: string; stationNumber: string; name: string } }[];
    },
    roster: { status: string; versions: { id: string; snapshot: unknown }[] } | null,
    finals: Array<{
      id: string;
      pollingStationId: string;
      submissionTime: Date;
      evidenceStatus: EvidenceStatus;
      evidenceFiles: { id: string; createdAt?: Date }[];
      evidenceAttachedAt?: Date | null;
      verificationStatus?: string | null;
      form45ValidVotes?: number | null;
      submittingUser: { id: string; fullName: string };
      stationDiscrepancy?: boolean | null;
      contestantRosterVersionId?: string | null;
      voteEntries: { contestCandidateId: string; votesReceived: number }[];
    }>,
    assignments: { pollingStationId: string; user: { fullName: string } }[],
    candidateProfileId?: string | null,
  ) {
    const snapshot = (roster?.versions[0]?.snapshot || []) as SnapshotRow[];
    const rosterReady = roster?.status === 'PUBLISHED' || roster?.status === 'LOCKED';
    const agentByStation = new Map<string, string>();
    for (const assignment of assignments) {
      if (!agentByStation.has(assignment.pollingStationId)) agentByStation.set(assignment.pollingStationId, assignment.user.fullName);
    }
    const byStation = new Map(finals.map((row) => [row.pollingStationId, row]));
    const expectedIds = rosterReady ? snapshot.map((row) => row.id) : [];
    const own = this.ownContestant(snapshot, candidateProfileId);
    const stations = contest.stationLinks
      .map((link) => {
        const finalResult = byStation.get(link.pollingStationId);
        const assignedAgent = agentByStation.get(link.pollingStationId) || null;
        if (!finalResult) {
          return this.stationShell(link.pollingStation, 'pending', null, own?.displayName || null, assignedAgent);
        }
        const lines = finalResult.voteEntries.map((entry) => ({ contestantId: entry.contestCandidateId, votes: entry.votesReceived }));
        const matches = rosterReady && expectedIds.length > 0 && sameIds(lines.map((line) => line.contestantId), expectedIds) && finalResult.contestantRosterVersionId === roster?.versions[0]?.id;
        if (!matches) return this.stationShell(link.pollingStation, 'incomplete', finalResult, own?.displayName || null, assignedAgent);
        const comparison = stationComparison({
          lines: lines.map((line) => this.namedLine(line, snapshot)),
          ownContestantId: own?.id || null,
          rosterIds: expectedIds,
        });
        const reportedStatus = statusLabel(comparison.complete ? 'reported' : 'incomplete', comparison.standing);
        return {
          ...this.stationShell(link.pollingStation, comparison.complete ? 'reported' : 'incomplete', finalResult, own?.displayName || null, assignedAgent),
          ownVotes: comparison.complete ? comparison.ownVotes ?? null : null,
          highestOpponentVotes: comparison.complete ? comparison.highestOpponentVotes : null,
          ownVoteShare: comparison.complete ? comparison.shares.find((row) => row.contestantId === own?.id)?.voteShare || null : null,
          voteDifference: comparison.complete ? comparison.voteDifference : null,
          voteShareDifference: comparison.complete ? comparison.voteShareDifference : null,
          status: reportedStatus,
          reportingStatuses: [
            reportedStatus,
            finalResult.evidenceStatus === EvidenceStatus.EVIDENCE_ATTACHED || finalResult.evidenceFiles.length ? 'Evidence Attached' : 'Evidence Pending',
            ...(finalResult.stationDiscrepancy ? ['Discrepancy Flagged'] : []),
          ],
          contestants: comparison.shares.map((row) => ({
            ...row,
            partyName: snapshot.find((item) => item.id === row.contestantId)?.partyName || null,
            isOwn: row.contestantId === own?.id,
          })),
          lines,
        };
      })
      .sort((left, right) => left.stationNumber.localeCompare(right.stationNumber));
    const comparable = stations.filter((row) => row.status.startsWith('Leading') || row.status.startsWith('Trailing') || row.status.startsWith('Tied'));
    const summed = new Map<string, number>();
    for (const station of comparable) {
      for (const line of station.lines || []) summed.set(line.contestantId, (summed.get(line.contestantId) || 0) + line.votes);
    }
    const missingFromSum = expectedIds.filter((id) => !summed.has(id));
    const summedLines = expectedIds.filter((id) => summed.has(id)).map((id) => ({ contestantId: id, votes: summed.get(id)! }));
    const combined = comparable.length && own && missingFromSum.length === 0
      ? stationComparison({ lines: summedLines.map((line) => this.namedLine(line, snapshot)), ownContestantId: own.id, rosterIds: expectedIds })
      : null;
    const highestOpponentContestantId = combined?.complete
      ? combined.tiedForHighestOpponentIds[0] || null
      : null;
    const kind = comparable.length ? 'reported' : stations.some((row) => row.status === 'Incomplete') ? 'incomplete' : 'pending';
    const lastUpdated = stations.reduce<string | null>((latest, row) => {
      if (!row.submittedAt) return latest;
      if (!latest || row.submittedAt > latest) return row.submittedAt;
      return latest;
    }, null);
    return {
      ownCandidate: own?.displayName || null,
      stations: stations.map(({ lines, ...row }) => row),
      coverage: {
        ownVotes: combined?.complete ? combined.ownVotes : null,
        highestOpponentVotes: combined?.complete ? combined.highestOpponentVotes : null,
        ownVoteShare: combined?.complete ? combined.shares.find((row) => row.contestantId === own?.id)?.voteShare || null : null,
        voteDifference: combined?.complete ? combined.voteDifference : null,
        voteShareDifference: combined?.complete ? combined.voteShareDifference : null,
        status: statusLabel(kind, combined?.standing || null),
        stationsReported: comparable.length,
        totalStations: stations.length,
        reportingProgress: progress(comparable.length, stations.length),
        coverageLabel: 'Registered Stations Reporting',
        coverageNote: 'This percentage counts polling stations registered for this contest. It is not verified full constituency coverage.',
        highestOpponentContestantId,
        lastUpdated,
      },
    };
  }

  private ownContestant(snapshot: SnapshotRow[], candidateProfileId?: string | null) {
    const linked = candidateProfileId ? snapshot.find((row) => row.candidateProfileId === candidateProfileId) : undefined;
    if (linked) return { id: linked.id, displayName: linked.displayName || 'Candidate' };
    const own = snapshot.filter((row) => row.affiliation === 'OWN_PARTY');
    if (own.length === 1) return { id: own[0].id, displayName: own[0].displayName || 'Candidate' };
    return null;
  }

  private namedLine(line: VoteLine, snapshot: SnapshotRow[]) {
    const row = snapshot.find((item) => item.id === line.contestantId);
    return {
      contestantId: line.contestantId,
      votes: line.votes,
      displayName: row?.displayName || null,
      affiliation: row?.affiliation || null,
    };
  }

  private stationShell(
    station: { id: string; stationNumber: string; name: string },
    kind: 'pending' | 'incomplete' | 'reported',
    finalResult: {
      id: string;
      submissionTime: Date;
      evidenceStatus: EvidenceStatus;
      evidenceFiles: { id: string; createdAt?: Date }[];
      evidenceAttachedAt?: Date | null;
      verificationStatus?: string | null;
      form45ValidVotes?: number | null;
      submittingUser: { id: string; fullName: string };
      stationDiscrepancy?: boolean | null;
    } | null,
    ownCandidate: string | null,
    assignedAgent: string | null = null,
  ) {
    const evidenceAttached = finalResult?.evidenceStatus === EvidenceStatus.EVIDENCE_ATTACHED || Boolean(finalResult?.evidenceFiles.length);
    return {
      pollingStationId: station.id,
      stationNumber: station.stationNumber,
      stationName: station.name,
      ownCandidate,
      assignedAgent,
      submittingAgent: finalResult?.submittingUser.fullName || null,
      submittedAt: finalResult?.submissionTime.toISOString() || null,
      submissionId: finalResult?.id || null,
      evidenceStatus: evidenceReviewLabel(finalResult),
      evidenceUploadedAt: finalResult?.evidenceAttachedAt?.toISOString() || finalResult?.evidenceFiles[0]?.createdAt?.toISOString() || null,
      verificationStatus: finalResult?.verificationStatus || null,
      mismatch: Boolean(finalResult?.stationDiscrepancy),
      evidenceFiles: (finalResult?.evidenceFiles || []).map((file) => ({ id: file.id, submissionId: finalResult?.id, createdAt: file.createdAt?.toISOString() || null })),
      reportingStatuses: [
        statusLabel(kind, null),
        !finalResult ? 'Evidence Pending' : evidenceAttached ? 'Evidence Attached' : 'Evidence Pending',
        ...(finalResult?.stationDiscrepancy ? ['Discrepancy Flagged'] : []),
      ],
      status: statusLabel(kind, null),
      finalResultStatus: kind === 'pending' ? 'Pending' : kind === 'incomplete' ? 'Incomplete' : 'Final Submitted',
      ownVotes: null as number | null,
      highestOpponentVotes: null as number | null,
      ownVoteShare: null as string | null,
      voteDifference: null as number | null,
      voteShareDifference: null as string | null,
      contestants: [] as { contestantId: string; displayName: string | null; affiliation: string | null; partyName: string | null; votes: number; voteShare: string | null; isOwn: boolean }[],
      lines: undefined as VoteLine[] | undefined,
      label: SOURCE,
      officialCertification: false,
      readOnly: true,
    };
  }
}
