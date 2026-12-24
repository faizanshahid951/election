import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { NumericalStatus, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertRegisteredContest } from '../common/candidate-contest-access';
import { ResultsAggregationService } from '../results/results-aggregation.service';
import { FULL_FORM45_LATEST } from '../results/report-kind';

export const DISCLAIMER =
  'Internal provisional result. Not an official declaration. Coverage is stations reported, not votes counted.';

const TYPES = [
  { id: 'election-overview', title: 'Election overview' },
  { id: 'candidate-results', title: 'Candidate result report' },
  { id: 'party-overview', title: 'Party overview report' },
  { id: 'polling-stations', title: 'Polling station status report' },
  { id: 'pending-results', title: 'Pending results report' },
  { id: 'agent-coverage', title: 'Polling-agent coverage report' },
  { id: 'evidence-status', title: 'Form-45 evidence report' },
  { id: 'corrections', title: 'Result correction history' },
];

@Injectable()
export class ReportsService {
  private readonly overviewCache = new Map<string, { expires: number; value: unknown }>();
  private static readonly OVERVIEW_CACHE_MS = 1000;

  constructor(
    private prisma: PrismaService,
    private aggregation: ResultsAggregationService,
  ) {}

  types() {
    return TYPES;
  }

  async run(user: any, type: string, query: Record<string, string | undefined>) {
    this.assertReporter(user);
    query = await this.lockCandidate(user, query);
    const organizationId = this.organizationId(user, query);
    const organization = organizationId
      ? await this.prisma.organization.findUnique({ where: { id: organizationId } })
      : null;
    const page = Math.max(1, Number(query.page) || 1);
    const take = Math.min(5000, Math.max(1, Number(query.take) || 50));
    const skip = (page - 1) * take;
    const partyUser = { ...user, role: UserRole.PARTY_ADMIN, organizationId };
    let payload: any;
    switch (type) {
      case 'election-overview':
        payload = await this.electionOverview(organizationId, query.electionId, query.contestId);
        break;
      case 'candidate-results':
        payload = await this.candidateResults(user, organizationId, query);
        break;
      case 'party-overview':
        payload = await this.aggregation.partyDashboard(partyUser, query);
        break;
      case 'polling-stations':
        payload = await this.stationRows(organizationId, query, { skip, take, pendingOnly: false });
        break;
      case 'pending-results':
        payload = await this.stationRows(organizationId, query, { skip, take, pendingOnly: true });
        break;
      case 'agent-coverage':
        payload = await this.agentCoverage(organizationId, query);
        break;
      case 'evidence-status':
        payload = await this.evidence(organizationId, query, skip, take);
        break;
      case 'corrections':
        payload = await this.corrections(organizationId, query, skip, take);
        break;
      default:
        throw new NotFoundException('Unknown report type.');
    }
    return {
      title: TYPES.find((item) => item.id === type)?.title || type,
      type,
      disclaimer: DISCLAIMER,
      generatedAt: new Date().toISOString(),
      organization: organization ? { id: organization.id, name: organization.name, code: organization.code } : null,
      filters: query,
      page,
      take,
      ...payload,
    };
  }

  assertReporter(user: any) {
    if (user.role === UserRole.POLLING_AGENT) throw new ForbiddenException('Polling agents cannot open administrator reports.');
    if (user.role === UserRole.SUPER_ADMIN) throw new ForbiddenException('Operational reports are not available to the platform administrator.');
  }

  async lockCandidate(user: any, query: Record<string, string | undefined>) {
    if (user.role !== UserRole.CANDIDATE) return query;
    const contestId = query.contestId || user.candidateProfile?.assignedContestId;
    await assertRegisteredContest(this.prisma, user, contestId);
    return { ...query, contestId };
  }

  organizationId(user: any, query: Record<string, string | undefined>) {
    if (user.role === UserRole.SUPER_ADMIN) throw new ForbiddenException('Operational reports are not available to the platform administrator.');
    if (!user.organizationId) throw new ForbiddenException('Organization scope is required.');
    if (query.organizationId && query.organizationId !== user.organizationId) {
      throw new ForbiddenException('You cannot request another organization report.');
    }
    return user.organizationId;
  }

  private async electionOverview(organizationId: string | null, electionId?: string, contestId?: string) {
    const cacheKey = `${organizationId || ''}:${electionId || ''}:${contestId || ''}`;
    const cached = this.overviewCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) return cached.value;
    const value = await this.buildElectionOverview(organizationId, electionId, contestId);
    this.overviewCache.set(cacheKey, { expires: Date.now() + ReportsService.OVERVIEW_CACHE_MS, value });
    return value;
  }

  private async buildElectionOverview(organizationId: string | null, electionId?: string, contestId?: string) {
    const election = electionId
      ? await this.prisma.election.findUnique({ where: { id: electionId } })
      : await this.prisma.election.findFirst({ orderBy: { date: 'desc' } });
    if (!election) throw new NotFoundException('Election not found.');
    const selections = await this.prisma.electionTypeSelection.findMany({
      where: { electionId: election.id },
      include: { electionType: { select: { id: true, name: true } } },
    });
    const types = selections
      .map((row) => row.electionType)
      .sort((left, right) => left.name.localeCompare(right.name));
    const contestFilter = contestId ? { id: contestId } : { constituency: { electionId: election.id } };
    const constituencies = await this.prisma.constituency.count({ where: { electionId: election.id } });
    const stations = await this.prisma.pollingStation.count({ where: { constituency: { electionId: election.id } } });
    const expected = await this.prisma.stationContestLink.count({
      where: { contest: contestFilter },
    });
    const reported = organizationId
      ? await this.prisma.resultSubmission.count({
          where: {
            organizationId,
            ...FULL_FORM45_LATEST,
            numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
            contest: contestFilter,
          },
        })
      : 0;
    const last = organizationId
      ? await this.prisma.resultSubmission.findFirst({
          where: {
            organizationId,
            ...FULL_FORM45_LATEST,
            contest: contestFilter,
          },
          orderBy: { submissionTime: 'desc' },
        })
      : null;
    return {
      election: { id: election.id, title: election.title, types, status: election.status },
      constituencies,
      pollingStations: stations,
      expectedStations: expected,
      reportedStations: reported,
      pendingStations: Math.max(0, expected - reported),
      coveragePercent: expected ? Math.round((reported / expected) * 100) : 0,
      lastUpdated: last?.submissionTime || null,
    };
  }

  private async candidateResults(user: any, organizationId: string | null, query: Record<string, string | undefined>) {
    if (user.role === UserRole.CANDIDATE) {
      const contestId = query.contestId || user.candidateProfile?.assignedContestId;
      await assertRegisteredContest(this.prisma, user, contestId);
      return this.aggregation.candidateDashboard({
        ...user,
        candidateProfile: { ...user.candidateProfile, assignedContestId: contestId },
      });
    }
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    if (query.contestId) {
      return this.aggregation.summary({ ...user, role: UserRole.PARTY_ADMIN, organizationId }, query.contestId);
    }
    return this.aggregation.partyDashboard({ ...user, role: UserRole.PARTY_ADMIN, organizationId }, query);
  }

  private async stationRows(
    organizationId: string | null,
    query: Record<string, string | undefined>,
    opts: { skip: number; take: number; pendingOnly: boolean },
  ) {
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const contestWhere = query.contestId ? { contestId: query.contestId } : {};
    const links = await this.prisma.stationContestLink.findMany({
      where: {
        ...contestWhere,
        ...(query.electionId ? { contest: { constituency: { electionId: query.electionId } } } : {}),
      },
      include: {
        pollingStation: true,
        contest: { include: { constituency: { include: { electionType: { select: { id: true, name: true } } } } } },
      },
      skip: opts.skip,
      take: opts.take,
    });
    const submissions = await this.prisma.resultSubmission.findMany({
      where: {
        organizationId,
        ...FULL_FORM45_LATEST,
        numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
        pollingStationId: { in: links.map((link) => link.pollingStationId) },
        ...(query.contestId ? { contestId: query.contestId } : {}),
      },
    });
    const byKey = new Map(submissions.map((row) => [`${row.contestId}:${row.pollingStationId}`, row]));
    const assignments = await this.prisma.pollingAgentAssignment.findMany({
      where: { organizationId, pollingStationId: { in: links.map((link) => link.pollingStationId) } },
      include: { user: { select: { id: true, fullName: true, email: true, status: true } } },
    });
    let rows = links.map((link) => {
      const submission = byKey.get(`${link.contestId}:${link.pollingStationId}`);
      const agents = assignments.filter(
        (item) => item.pollingStationId === link.pollingStationId && item.contestId === link.contestId,
      );
      return {
        pollingStationId: link.pollingStationId,
        stationNumber: link.pollingStation.stationNumber,
        name: link.pollingStation.name,
        contestId: link.contestId,
        contestTitle: link.contest.contestTitle,
        constituency: link.contest.constituency.code,
        electionType: link.contest.constituency.electionType.name,
        agents: agents.map((item) => ({ id: item.user.id, name: item.user.fullName, status: item.user.status })),
        reportingStatus: submission ? 'reported' : 'pending',
        evidenceStatus: submission?.evidenceStatus || null,
        version: submission?.version || null,
        submittedAt: submission?.submissionTime || null,
        votes: submission ? submission.validBallots : null,
      };
    });
    if (opts.pendingOnly) rows = rows.filter((row) => row.reportingStatus === 'pending');
    return {
      total: rows.length,
      reportedStations: rows.filter((row) => row.reportingStatus === 'reported').length,
      pendingStations: rows.filter((row) => row.reportingStatus === 'pending').length,
      rows,
    };
  }

  private async agentCoverage(organizationId: string | null, query: Record<string, string | undefined>) {
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const contestWhere = query.contestId ? { contestId: query.contestId } : {};
    const links = await this.prisma.stationContestLink.findMany({
      where: contestWhere,
      select: { pollingStationId: true, contestId: true },
    });
    const assignments = await this.prisma.pollingAgentAssignment.findMany({
      where: { organizationId, ...contestWhere },
      include: { user: { select: { id: true, fullName: true, status: true } }, pollingStation: true, contest: true },
    });
    const invitations = await this.prisma.pollingAgentInvitation.findMany({
      where: { organizationId, ...contestWhere },
      select: { id: true, usedAt: true, pollingStationId: true, contestId: true },
    });
    const assignedKeys = new Set(assignments.map((item) => `${item.contestId}:${item.pollingStationId}`));
    const unassigned = links.filter((link) => !assignedKeys.has(`${link.contestId}:${link.pollingStationId}`)).length;
    const multiples = [...assignedKeys].filter(
      (key) => assignments.filter((item) => `${item.contestId}:${item.pollingStationId}` === key).length > 1,
    ).length;
    return {
      activeAgents: new Set(assignments.filter((item) => item.user.status === 'ACTIVE').map((item) => item.user.id)).size,
      assignments: assignments.length,
      unassignedStations: unassigned,
      stationsWithMultipleAssignments: multiples,
      invitations: {
        pending: invitations.filter((row) => !row.usedAt).length,
        used: invitations.filter((row) => row.usedAt).length,
      },
      rows: assignments.slice(0, 5000).map((item) => ({
        agent: item.user.fullName,
        status: item.user.status,
        station: item.pollingStation.stationNumber,
        contest: item.contest.contestTitle,
      })),
    };
  }

  private async evidence(organizationId: string | null, query: Record<string, string | undefined>, skip: number, take: number) {
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const rows = await this.prisma.resultSubmission.findMany({
      where: {
        organizationId,
        ...FULL_FORM45_LATEST,
        ...(query.contestId ? { contestId: query.contestId } : {}),
      },
      include: {
        pollingStation: true,
        contest: { include: { constituency: { include: { electionType: { select: { id: true, name: true } } } } } },
        evidenceFiles: { select: { id: true, createdAt: true, evidenceType: true, mimeType: true } },
      },
      skip,
      take,
      orderBy: { submissionTime: 'desc' },
    });
    return {
      rows: rows.map((row) => ({
        submissionId: row.id,
        station: row.pollingStation.stationNumber,
        contest: row.contest.contestTitle,
        constituency: row.contest.constituency.code,
        electionType: row.contest.constituency.electionType.name,
        evidenceStatus: row.evidenceStatus,
        uploadedAt: row.evidenceAttachedAt,
        reviewStatus: row.verificationStatus,
        files: row.evidenceFiles.length,
      })),
    };
  }

  private async corrections(organizationId: string | null, query: Record<string, string | undefined>, skip: number, take: number) {
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const rows = await this.prisma.resultCorrectionLog.findMany({
      where: {
        submission: {
          organizationId,
          ...(query.contestId ? { contestId: query.contestId } : {}),
        },
      },
      include: {
        correctedByUser: { select: { id: true, fullName: true } },
        submission: { select: { id: true, pollingStationId: true, contestId: true, version: true } },
      },
      skip,
      take,
      orderBy: { createdAt: 'desc' },
    });
    return {
      rows: rows.map((row) => ({
        currentSubmissionId: row.submissionId,
        previousVersion: row.previousVersion,
        revisedVersion: row.revisedVersion,
        reason: row.reason,
        correctedBy: row.correctedByUser.fullName,
        at: row.createdAt,
        previous: row.previousVoteSnapshot,
        revised: row.revisedVoteSnapshot,
      })),
    };
  }
}
