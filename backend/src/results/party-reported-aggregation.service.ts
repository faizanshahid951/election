import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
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
export class PartyReportedAggregationService {
  constructor(private prisma: PrismaService) {}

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
    const contests = await this.visibleContests(organizationId);
    const rows = [];
    for (const contest of contests) {
      const own = contest.candidates.find((row) => row.candidateProfile?.organizationId === organizationId);
      if (!own) continue;
      const detail = await this.contestDetail(organizationId, contest, own.id, own.candidateName);
      rows.push({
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
      });
    }
    return {
      label: PARTY_REPORTED_LABEL,
      organizationId,
      rows,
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

  private async contest(contestId: string) {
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
        include: {
          voteEntries: true,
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
