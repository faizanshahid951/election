import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AccountStatus, ElectionStatus, NumericalStatus, Prisma, UserRole, VerificationStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertRegisteredContest } from '../common/candidate-contest-access';
import { FULL_FORM45_LATEST } from './report-kind';

const label = 'Internal provisional result. Not an official declaration. Coverage is stations reported, not votes counted.';

@Injectable()
export class ResultsAggregationService {
  constructor(private prisma: PrismaService) {}

  async candidateDashboard(user: any, requestedContestId?: string) {
    if (user.role !== UserRole.CANDIDATE) throw new ForbiddenException('Only a candidate can open this dashboard.');
    const contestId = requestedContestId || user.candidateProfile?.assignedContestId;
    await assertRegisteredContest(this.prisma, user, contestId);
    if (!contestId) throw new NotFoundException('Contest not found.');
    const summary = await this.summary(user, contestId);
    const stations = await this.stations(user, contestId, {});
    return { ...summary, stations: stations.rows, label };
  }

  async commandOverview(user: any) {
    if (user.role === UserRole.SUPER_ADMIN) {
      const activity = await this.setupActivity();
      const [elections, constituencies, organizations, stations, draftElections, partiesWithInvitedAdmins, constituenciesWithoutStationLinks] =
        await Promise.all([
          this.prisma.election.count(),
          this.prisma.constituency.count(),
          this.prisma.organization.count(),
          this.prisma.pollingStation.count(),
          this.prisma.election.count({ where: { status: ElectionStatus.DRAFT } }),
          this.prisma.organization.count({
            where: { users: { some: { role: UserRole.PARTY_ADMIN, status: AccountStatus.INVITED } } },
          }),
          this.prisma.constituency.count({
            where: { contests: { none: { stationLinks: { some: {} } } } },
          }),
        ]);
      const election = await this.prisma.election.findFirst({ orderBy: { date: 'desc' } });
      return {
        kind: 'platform',
        label: 'Setup status. Party vote totals are not included.',
        election: election
          ? { id: election.id, title: election.title, status: election.status, isSynthetic: election.isSynthetic }
          : null,
        kpis: [
          { label: 'Elections', value: String(elections), helper: 'Registry records', tone: 'neutral' },
          { label: 'Constituencies', value: String(constituencies), helper: 'Includes labelled synthetic seats', tone: 'neutral' },
          { label: 'Organizations', value: String(organizations), helper: 'Political parties', tone: 'neutral' },
          { label: 'Polling stations', value: String(stations), helper: 'Shared geographic references', tone: 'neutral' },
        ],
        unfinished: [
          { key: 'draftElections', label: 'Draft elections', value: String(draftElections) },
          { key: 'partiesWithInvitedAdmins', label: 'Parties with invited admins', value: String(partiesWithInvitedAdmins) },
          { key: 'constituenciesWithoutStationLinks', label: 'Constituencies without stations', value: String(constituenciesWithoutStationLinks) },
        ],
        contests: [],
        activity,
        attention: [],
      };
    }
    const activity = await this.recentAudit(user);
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

  private setupActivity() {
    const setupEntities = ['Organization', 'Election', 'Constituency', 'PollingStation', 'StationImport', 'PartyAdminRegistrationRequest'];
    const partyAdminActions = ['PARTY_ADMIN_CREDENTIALS_ROTATED', 'PARTY_ADMIN_WELCOME_EMAIL', 'PARTY_ADMIN_ACTIVATED'];
    return this.prisma.auditLog.findMany({
      where: {
        OR: [
          { entityType: { in: setupEntities } },
          { entityType: 'ElectionContest', action: 'CONTEST_CREATED' },
          { action: { in: partyAdminActions } },
        ],
      },
      include: { user: { select: { fullName: true, role: true } } },
      orderBy: { createdAt: 'desc' },
      take: 8,
    });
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
    if (user.role !== UserRole.PARTY_ADMIN) {
      throw new ForbiddenException('Only a party admin can open this dashboard.');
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
    if (!user.organizationId) throw new ForbiddenException('Organization scope is required.');
    return this.summarize(user.organizationId, contest, user.candidateProfile?.id);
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
        organizationId: user.organizationId,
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
        organizationId: user.organizationId,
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
    if (filters.electionType) {
      constituency.electionType = { name: { equals: filters.electionType, mode: "insensitive" } };
    }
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
        constituency: { include: { election: true, electionType: { select: { id: true, name: true } } } },
      },
    });
  }

  private async contest(contestId: string) {
    const contest = await this.prisma.electionContest.findUnique({
      where: { id: contestId },
      include: {
        candidates: { orderBy: { ballotNumber: 'asc' } },
        constituency: { include: { election: true, electionType: { select: { id: true, name: true } } } },
      },
    });
    if (!contest) throw new NotFoundException('Contest not found.');
    return contest;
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
          { agentAssignments: { some: { organizationId: user.organizationId } } },
          { submissions: { some: { organizationId: user.organizationId } } },
          { candidates: { some: { candidateProfile: { organizationId: user.organizationId } } } },
        ],
      },
    });
    if (!allowed) throw new NotFoundException('Contest not found.');
  }

  private async summarize(organizationId: string, contest: any, viewerProfileId?: string) {
    const [expectedStations, submissions] = await Promise.all([
      this.prisma.stationContestLink.count({ where: { contestId: contest.id } }),
      this.prisma.resultSubmission.findMany({
        where: {
          organizationId,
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
        electionType: contest.constituency.electionType.name,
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
