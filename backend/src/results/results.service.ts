import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AccountStatus,
  CountingStatus,
  ElectionStatus,
  EvidenceStatus,
  NumericalStatus,
  Prisma,
  ResultReportKind,
  UserRole,
  VerificationStatus,
  VoteEventKind,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertRegisteredContest } from '../common/candidate-contest-access';
import {
  CompleteCountingDto,
  AcceptCumulativeFinalDto,
  ConfirmStationResultDto,
  CorrectContestantCountDto,
  CorrectPartyCandidateVotesDto,
  RequestFinalCorrectionDto,
  StationResultCheckDto,
  CorrectResultDto,
  AddContestantVotesDto,
  IncrementPartyCandidateVotesDto,
  SaveStationResultDraftDto,
  SubmitPartyCandidateVotesDto,
  SubmitResultDto,
} from './results.dto';
import { EvidenceStore } from './evidence-store';
import { ResultsPublisher } from './results.publisher';
import { ContestantPublicationService } from '../party/contestant-publication.service';
import { PARTY_REPORTED_LABEL } from './report-kind';
import { completedStationVoteTotals, evidenceReviewLabel, form45Discrepancy, stationComparison, stationForm45Attachment, verificationBlockReason } from './station-standing';

type RosterContestant = {
  id: string;
  displayName: string;
  affiliation?: string;
  partyName?: string | null;
  symbol?: string | null;
  ballotNumber?: number | null;
  candidateProfileId?: string | null;
};

const COUNTING_LOCKED =
  'Counting is completed for this station. New vote additions are locked. Use the authorized correction process if a reported value needs to be corrected.';
const COUNTING_VERSION_CONFLICT =
  'The reported total changed. Review the latest cumulative total and confirm counting complete again.';

const evidencePublicSelect = {
  id: true,
  mimeType: true,
  fileSize: true,
  evidenceType: true,
  createdAt: true,
  uploadedByUserId: true,
} as const;

const receiptInclude = {
  voteEntries: { orderBy: { contestCandidate: { ballotNumber: 'asc' as const } }, include: { contestCandidate: true } },
  evidenceFiles: { select: evidencePublicSelect, orderBy: { createdAt: 'asc' as const } },
  pollingStation: { select: { id: true, name: true, stationNumber: true, area: true, fullAddress: true } },
  contest: {
    select: {
      id: true,
      contestTitle: true,
      constituency: { select: { code: true, name: true, election: { select: { title: true, status: true } } } },
    },
  },
  submittingUser: { select: { id: true, fullName: true } },
} satisfies Prisma.ResultSubmissionInclude;

@Injectable()
export class ResultsService {
  private readonly assignmentCache = new Map<string, { expires: number; value: Awaited<ReturnType<ResultsService['loadPartyAssignment']>> }>();
  private static readonly ASSIGNMENT_CACHE_MS = 2000;

  constructor(
    private prisma: PrismaService,
    private store: EvidenceStore,
    private publisher: ResultsPublisher,
    private publication: ContestantPublicationService,
  ) {}

  publishedRoster(user: { id: string; organizationId: string | null; role: string }, contestId: string) {
    if (!contestId) throw new BadRequestException('Select a contest.');
    return this.publication.forAgent(user, contestId);
  }

  async assignments(user: { id: string; organizationId: string }) {
    const rows = await this.prisma.pollingAgentAssignment.findMany({
      where: { userId: user.id, organizationId: user.organizationId, status: AccountStatus.ACTIVE },
      select: {
        id: true,
        contestId: true,
        pollingStationId: true,
        isPrimary: true,
        status: true,
        createdAt: true,
        pollingStation: {
          select: { id: true, name: true, stationNumber: true, area: true, registeredVoters: true },
        },
        assignedByUser: {
          select: { id: true, fullName: true, role: true, candidateProfile: { select: { id: true } } },
        },
        contest: {
          select: {
            id: true,
            contestTitle: true,
            constituency: {
              select: {
                code: true,
                name: true,
                electionType: { select: { name: true } },
                election: {
                  select: {
                    title: true,
                    status: true,
                    typeSelections: { select: { electionType: { select: { name: true } } } },
                  },
                },
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
    return Promise.all(
      rows.map(async (row) => ({
        ...row,
        contest: {
          ...row.contest,
          candidates: await this.publication.contestantsForAgent(user, row.contestId),
        },
      })),
    );
  }

  async ballot(user: { id: string; organizationId: string }, contestId: string) {
    return this.publication.contestantsForAgent(user, contestId, { required: true });
  }

  async submit(user: any, dto: SubmitResultDto, meta: { ip?: string; ua?: string }) {
    this.assertAgent(user);
    const existing = await this.prisma.resultSubmission.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
      include: receiptInclude,
    });
    if (existing) {
      if (existing.organizationId !== user.organizationId) throw new ConflictException('Idempotency key already used.');
      if (!this.samePayload(existing, dto)) {
        throw new ConflictException('This idempotency key was already used for a different submission.');
      }
      return this.receipt(existing, true);
    }
    await this.assertEligible(user, dto);
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await this.lockPartyStation(tx, user.organizationId, dto.contestId, dto.pollingStationId);
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "ResultSubmission"
          WHERE "organizationId" = ${user.organizationId}
            AND "contestId" = ${dto.contestId}
            AND "pollingStationId" = ${dto.pollingStationId}
            AND "reportKind" = 'FULL_FORM45'::"ResultReportKind"
            AND "isLatestAccepted" = true
          FOR UPDATE
        `;
        if (locked.length) {
          throw new ConflictException('An accepted result already exists. Submit a correction instead of a new result.');
        }
        await this.assertStationVoteCap(tx, dto.pollingStationId, dto.totalBallotsCast);
        const row = await tx.resultSubmission.create({
          data: {
            organizationId: user.organizationId,
            contestId: dto.contestId,
            pollingStationId: dto.pollingStationId,
            submittingUserId: user.id,
            version: 1,
            isLatestAccepted: true,
            reportKind: ResultReportKind.FULL_FORM45,
            numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
            evidenceStatus: EvidenceStatus.EVIDENCE_PENDING,
            verificationStatus: VerificationStatus.PENDING_REVIEW,
            totalBallotsCast: dto.totalBallotsCast,
            validBallots: dto.validBallots,
            rejectedBallots: dto.rejectedBallots,
            idempotencyKey: dto.idempotencyKey,
            voteEntries: {
              create: dto.votes.map((vote) => ({
                contestCandidateId: vote.contestCandidateId,
                votesReceived: vote.votesReceived,
              })),
            },
          },
          include: receiptInclude,
        });
        await tx.auditLog.create({
          data: {
            userId: user.id,
            organizationId: user.organizationId,
            action: 'RESULT_PROVISIONAL_ACCEPTED',
            entityType: 'ResultSubmission',
            entityId: row.id,
            ipAddress: meta.ip,
            userAgent: meta.ua,
            metadata: { label: 'internal provisional result', version: 1 },
          },
        });
        return row;
      });
      this.publisher.emit(user.organizationId, dto.contestId, 'result.accepted', dto.pollingStationId);
      return this.receipt(created, false);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const again = await this.prisma.resultSubmission.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
          include: receiptInclude,
        });
        if (again && again.organizationId === user.organizationId && this.samePayload(again, dto)) {
          return this.receipt(again, true);
        }
        throw new ConflictException('Another accepted result was recorded for this station and contest.');
      }
      throw error;
    }
  }

  async submitPartyCandidateVotes(user: any, dto: SubmitPartyCandidateVotesDto, meta: { ip?: string; ua?: string }) {
    this.assertAgent(user);
    if (!Number.isInteger(dto.votesReceived) || dto.votesReceived < 0) {
      throw new BadRequestException('votesReceived must be a non-negative integer.');
    }
    const existing = await this.prisma.resultSubmission.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
      include: receiptInclude,
    });
    if (existing) {
      if (existing.organizationId !== user.organizationId) throw new ConflictException('Idempotency key already used.');
      const assignmentForKey = await this.prisma.pollingAgentAssignment.findFirst({
        where: { id: dto.assignmentId, userId: user.id, organizationId: user.organizationId },
      });
      if (
        !assignmentForKey ||
        !this.samePartyCandidatePayload(existing, dto.votesReceived, assignmentForKey, user.id)
      ) {
        throw new ConflictException('This idempotency key was already used for a different submission.');
      }
      return this.receipt(existing, true);
    }

    const assignment = await this.prisma.pollingAgentAssignment.findFirst({
      where: {
        id: dto.assignmentId,
        userId: user.id,
        organizationId: user.organizationId,
        status: AccountStatus.ACTIVE,
      },
      include: {
        pollingStation: true,
        assignedByUser: { include: { candidateProfile: true } },
        contest: { include: { constituency: { include: { election: true } }, candidates: true } },
      },
    });
    if (!assignment) throw new ForbiddenException('You are not authorized to submit for this assignment or station.');

    const assignedByProfileId = assignment.assignedByUser.candidateProfile?.id;
    const contestCandidate =
      (assignedByProfileId
        ? assignment.contest.candidates.find((row) => row.candidateProfileId === assignedByProfileId)
        : undefined) ||
      (await this.prisma.contestCandidate.findFirst({
        where: { contestId: assignment.contestId, candidateProfile: { organizationId: user.organizationId } },
        orderBy: { ballotNumber: 'asc' },
      }));
    if (!contestCandidate) {
      throw new ForbiddenException('No candidate for your party is assigned to this contest.');
    }

    const link = await this.prisma.stationContestLink.findUnique({
      where: {
        pollingStationId_contestId: {
          pollingStationId: assignment.pollingStationId,
          contestId: assignment.contestId,
        },
      },
    });
    if (!link || assignment.pollingStation.constituencyId !== assignment.contest.constituencyId) {
      throw new BadRequestException('This station is not part of the assigned contest.');
    }
    this.assertOpenForResults(assignment.contest.constituency.election.status);

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await this.lockPartyStation(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
        await this.assertProvisionalAdditionsOpen(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "ResultSubmission"
          WHERE "organizationId" = ${user.organizationId}
            AND "contestId" = ${assignment.contestId}
            AND "pollingStationId" = ${assignment.pollingStationId}
            AND "reportKind" = 'PARTY_REPORTED_CANDIDATE_VOTES'::"ResultReportKind"
            AND "isLatestAccepted" = true
          FOR UPDATE
        `;
        if (locked.length) {
          throw new ConflictException(
            'An accepted party-reported candidate vote already exists for this party, contest, and station.',
          );
        }
        await this.assertStationVoteCap(tx, assignment.pollingStationId, dto.votesReceived);
        const rosterVersionId = await this.publication.stampNewSubmission(
          tx,
          user.id,
          user.organizationId,
          assignment.contestId,
        );
        const row = await tx.resultSubmission.create({
          data: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            submittingUserId: user.id,
            contestantRosterVersionId: rosterVersionId,
            version: 1,
            isLatestAccepted: true,
            reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
            voteEventKind: VoteEventKind.INITIAL,
            numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
            evidenceStatus: EvidenceStatus.EVIDENCE_PENDING,
            verificationStatus: VerificationStatus.PENDING_REVIEW,
            totalBallotsCast: dto.votesReceived,
            validBallots: dto.votesReceived,
            rejectedBallots: 0,
            idempotencyKey: dto.idempotencyKey,
            voteEntries: {
              create: [{ contestCandidateId: contestCandidate.id, votesReceived: dto.votesReceived }],
            },
          },
          include: receiptInclude,
        });
        await tx.auditLog.create({
          data: {
            userId: user.id,
            organizationId: user.organizationId,
            action: 'PARTY_REPORTED_CANDIDATE_VOTES_ACCEPTED',
            entityType: 'ResultSubmission',
            entityId: row.id,
            ipAddress: meta.ip,
            userAgent: meta.ua,
            metadata: {
              reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
              voteEventKind: VoteEventKind.INITIAL,
              assignmentId: assignment.id,
              contestCandidateId: contestCandidate.id,
              contestId: assignment.contestId,
              pollingStationId: assignment.pollingStationId,
              stationNumber: assignment.pollingStation.stationNumber,
              stationName: assignment.pollingStation.name,
              agentName: user.fullName,
              votesAdded: dto.votesReceived,
              previousTotal: 0,
              cumulativeTotal: dto.votesReceived,
              version: 1,
            },
          },
        });
        await this.ensureCountingInProgress(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
        return row;
      });
      this.publisher.emit(user.organizationId, assignment.contestId, 'result.accepted', assignment.pollingStationId);
      return this.receipt(created, false);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const again = await this.prisma.resultSubmission.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
          include: receiptInclude,
        });
        if (
          again &&
          again.organizationId === user.organizationId &&
          this.samePartyCandidatePayload(again, dto.votesReceived, assignment, user.id)
        ) {
          return this.receipt(again, true);
        }
        throw new ConflictException(
          'Another accepted party-reported candidate vote was recorded for this party, contest, and station.',
        );
      }
      throw error;
    }
  }

  async incrementPartyCandidateVotes(user: any, dto: IncrementPartyCandidateVotesDto, meta: { ip?: string; ua?: string }) {
    this.assertAgent(user);
    if (!Number.isInteger(dto.votesAdded) || dto.votesAdded < 1) {
      throw new BadRequestException('votesAdded must be a positive integer of newly counted votes.');
    }
    const existing = await this.prisma.resultSubmission.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
      include: receiptInclude,
    });
    if (existing) {
      if (existing.organizationId !== user.organizationId) throw new ConflictException('Idempotency key already used.');
      const assignmentForKey = await this.prisma.pollingAgentAssignment.findFirst({
        where: { id: dto.assignmentId, userId: user.id, organizationId: user.organizationId },
      });
      if (!assignmentForKey || !this.samePartyIncrementPayload(existing, dto.votesAdded, assignmentForKey, user.id)) {
        throw new ConflictException('This idempotency key was already used for a different submission.');
      }
      return this.receipt(existing, true);
    }

    const resolved = await this.resolvePartyAssignment(user, dto.assignmentId);
    const { assignment, contestCandidate } = resolved;

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await this.lockPartyStation(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
        const replay = await tx.resultSubmission.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
          include: receiptInclude,
        });
        if (replay) {
          if (replay.organizationId !== user.organizationId) throw new ConflictException('Idempotency key already used.');
          if (!this.samePartyIncrementPayload(replay, dto.votesAdded, assignment, user.id)) {
            throw new ConflictException('This idempotency key was already used for a different submission.');
          }
          return { row: replay, replayed: true as const };
        }
        const latest = await tx.resultSubmission.findFirst({
          where: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
            isLatestAccepted: true,
          },
          include: { voteEntries: true },
        });
        await this.assertProvisionalAdditionsOpen(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
        if (!latest) {
          throw new ConflictException('No accepted party-reported result exists to increment. Submit an initial count first.');
        }
        const previousTotal = latest.voteEntries
          .filter((entry) => entry.contestCandidateId === contestCandidate.id)
          .reduce((total, entry) => total + entry.votesReceived, 0);
        const cumulative = previousTotal + dto.votesAdded;
        if (cumulative > 100_000_000) {
          throw new BadRequestException('That vote count is too large to submit.');
        }
        const combinedById = new Map<string, number>();
        for (const entry of latest.voteEntries) {
          combinedById.set(entry.contestCandidateId, (combinedById.get(entry.contestCandidateId) || 0) + entry.votesReceived);
        }
        combinedById.set(contestCandidate.id, cumulative);
        const combined = [...combinedById.values()].reduce((total, votes) => total + votes, 0);
        await this.assertStationVoteCap(tx, assignment.pollingStationId, combined);
        await tx.resultSubmission.update({
          where: { id: latest.id },
          data: { isLatestAccepted: false, numericalStatus: NumericalStatus.SUPERSEDED },
        });
        const rosterVersionId = await this.publication.stampNewSubmission(
          tx,
          user.id,
          user.organizationId,
          assignment.contestId,
        );
        const row = await tx.resultSubmission.create({
          data: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            submittingUserId: user.id,
            contestantRosterVersionId: rosterVersionId,
            version: latest.version + 1,
            isLatestAccepted: true,
            reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
            voteEventKind: VoteEventKind.INCREMENT,
            incrementAmount: dto.votesAdded,
            previousTotal,
            numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
            evidenceStatus: EvidenceStatus.EVIDENCE_PENDING,
            verificationStatus: VerificationStatus.PENDING_REVIEW,
            totalBallotsCast: cumulative,
            validBallots: cumulative,
            rejectedBallots: 0,
            idempotencyKey: dto.idempotencyKey,
            voteEntries: {
              create: [{ contestCandidateId: contestCandidate.id, votesReceived: cumulative }],
            },
          },
          include: receiptInclude,
        });
        await tx.auditLog.create({
          data: {
            userId: user.id,
            organizationId: user.organizationId,
            action: 'PARTY_REPORTED_CANDIDATE_VOTES_INCREMENT',
            entityType: 'ResultSubmission',
            entityId: row.id,
            ipAddress: meta.ip,
            userAgent: meta.ua,
            metadata: {
              reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
              voteEventKind: VoteEventKind.INCREMENT,
              assignmentId: assignment.id,
              contestCandidateId: contestCandidate.id,
              contestId: assignment.contestId,
              pollingStationId: assignment.pollingStationId,
              stationNumber: assignment.pollingStation.stationNumber,
              stationName: assignment.pollingStation.name,
              agentName: user.fullName,
              previousSubmissionId: latest.id,
              previousTotal,
              votesAdded: dto.votesAdded,
              cumulativeTotal: cumulative,
              version: row.version,
            },
          },
        });
        await this.ensureCountingInProgress(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
        return { row, replayed: false as const };
      });
      if (!created.replayed) {
        this.publisher.emit(user.organizationId, assignment.contestId, 'result.accepted', assignment.pollingStationId);
      }
      return this.receipt(created.row, created.replayed);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const again = await this.prisma.resultSubmission.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
          include: receiptInclude,
        });
        if (again && again.organizationId === user.organizationId && this.samePartyIncrementPayload(again, dto.votesAdded, assignment, user.id)) {
          return this.receipt(again, true);
        }
        throw new ConflictException(
          'Another accepted party-reported candidate vote was recorded for this party, contest, and station.',
        );
      }
      throw error;
    }
  }

  async addContestantVotes(user: any, dto: AddContestantVotesDto, meta: { ip?: string; ua?: string }) {
    this.assertAgent(user);
    const additions = this.normalizeAdditions(dto.additions);
    const existingKey = await this.prisma.resultSubmission.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
      select: { id: true },
    });
    if (existingKey) {
      const existing = await this.prisma.resultSubmission.findUnique({
        where: { id: existingKey.id },
        include: receiptInclude,
      });
      if (!existing) throw new ConflictException('Idempotency key already used.');
      if (existing.organizationId !== user.organizationId) throw new ConflictException('Idempotency key already used.');
      const assignmentForKey = await this.prisma.pollingAgentAssignment.findFirst({
        where: { id: dto.assignmentId, userId: user.id, organizationId: user.organizationId },
      });
      const stored = await this.storedAdditionLines(existing.id);
      if (!assignmentForKey || !this.sameAdditionPayload(existing, additions, stored, assignmentForKey, user.id)) {
        throw new ConflictException('This idempotency key was already used for a different submission.');
      }
      return { ...this.receipt(existing, true), additions: stored };
    }

    const resolved = await this.resolvePartyAssignment(user, dto.assignmentId);
    const { assignment, contestCandidate } = resolved;
    const roster = await this.publication.forAgent(user, assignment.contestId);
    const contestants = this.orderedRoster(roster.contestants);
    const known = new Set(contestants.map((row) => row.id));
    for (const line of additions) {
      if (!known.has(line.contestantId)) {
        throw new BadRequestException('A contestant is not on the published roster for this polling station.');
      }
    }

    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await this.lockPartyStation(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
        const replay = await tx.resultSubmission.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
          include: receiptInclude,
        });
        if (replay) {
          if (replay.organizationId !== user.organizationId) throw new ConflictException('Idempotency key already used.');
          const stored = await this.storedAdditionLines(replay.id, tx);
          if (!this.sameAdditionPayload(replay, additions, stored, assignment, user.id)) {
            throw new ConflictException('This idempotency key was already used for a different submission.');
          }
          return { row: replay, replayed: true as const, additions: stored };
        }
        await this.assertProvisionalAdditionsOpen(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
        const latest = await tx.resultSubmission.findFirst({
          where: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
            isLatestAccepted: true,
          },
          include: { voteEntries: true },
        });
        if (dto.expectedVersion != null && (latest?.version ?? null) !== dto.expectedVersion) {
          throw new ConflictException('The reported totals changed. Review the latest cumulative totals and submit again.');
        }
        const previousById = new Map<string, number>();
        for (const entry of latest?.voteEntries || []) {
          previousById.set(entry.contestCandidateId, (previousById.get(entry.contestCandidateId) || 0) + entry.votesReceived);
        }
        const addedById = new Map(additions.map((line) => [line.contestantId, line.votesAdded]));
        const recordsANewTotal = additions.some((line) => line.votesAdded > 0 || !previousById.has(line.contestantId));
        if (!recordsANewTotal) {
          throw new BadRequestException('Enter new votes for at least one contestant. Zero does not change a recorded total.');
        }
        const included = new Set<string>([...previousById.keys(), ...additions.map((line) => line.contestantId)]);
        const snapshot = contestants
          .filter((row) => included.has(row.id))
          .map((row) => {
            const recorded = previousById.has(row.id);
            const previous = recorded ? previousById.get(row.id)! : null;
            const added = addedById.has(row.id) ? addedById.get(row.id)! : null;
            const resulting = (previous ?? 0) + (added ?? 0);
            if (resulting > 100_000_000) throw new BadRequestException('That vote count is too large to submit.');
            return { contestantId: row.id, previous, added, resulting, recorded };
          });
        const lines = snapshot.filter((row) => row.added !== null);
        const totalAdded = lines.reduce((total, row) => total + (row.added ?? 0), 0);
        const previousSum = snapshot.reduce((total, row) => total + (row.previous ?? 0), 0);
        const resultingSum = snapshot.reduce((total, row) => total + row.resulting, 0);
        await this.assertStationVoteCap(tx, assignment.pollingStationId, resultingSum);
        const ownLine = snapshot.find((row) => row.contestantId === contestCandidate.id);
        if (latest) {
          await tx.resultSubmission.update({
            where: { id: latest.id },
            data: { isLatestAccepted: false, numericalStatus: NumericalStatus.SUPERSEDED },
          });
        }
        const rosterVersionId = await this.publication.stampNewSubmission(
          tx,
          user.id,
          user.organizationId,
          assignment.contestId,
        );
        const row = await tx.resultSubmission.create({
          data: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            submittingUserId: user.id,
            contestantRosterVersionId: rosterVersionId,
            version: (latest?.version || 0) + 1,
            isLatestAccepted: true,
            reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
            voteEventKind: VoteEventKind.INCREMENT,
            incrementAmount: totalAdded,
            previousTotal: previousSum,
            numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
            evidenceStatus: EvidenceStatus.EVIDENCE_PENDING,
            verificationStatus: VerificationStatus.PENDING_REVIEW,
            totalBallotsCast: resultingSum,
            validBallots: resultingSum,
            rejectedBallots: 0,
            idempotencyKey: dto.idempotencyKey,
            voteEntries: {
              create: snapshot.map((line) => ({ contestCandidateId: line.contestantId, votesReceived: line.resulting })),
            },
          },
        });
        await tx.auditLog.create({
          data: {
            userId: user.id,
            organizationId: user.organizationId,
            action: 'PARTY_REPORTED_CONTESTANT_ADDITIONS',
            entityType: 'ResultSubmission',
            entityId: row.id,
            ipAddress: meta.ip,
            userAgent: meta.ua,
            metadata: {
              reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
              voteEventKind: VoteEventKind.INCREMENT,
              assignmentId: assignment.id,
              contestId: assignment.contestId,
              pollingStationId: assignment.pollingStationId,
              stationNumber: assignment.pollingStation.stationNumber,
              stationName: assignment.pollingStation.name,
              agentName: user.fullName,
              partyOrganizationId: user.organizationId,
              previousSubmissionId: latest?.id || null,
              lines,
              totals: snapshot,
              ownContestantId: contestCandidate.id,
              ownPrevious: ownLine?.previous ?? 0,
              ownAdded: ownLine?.added ?? 0,
              ownResulting: ownLine?.resulting ?? 0,
              totalAdded,
              previousTotal: previousSum,
              cumulativeTotal: resultingSum,
              version: row.version,
              submissionTime: row.submissionTime.toISOString(),
            },
          },
        });
        await this.ensureCountingInProgress(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
        return { row, replayed: false as const, additions: lines, snapshot };
      });
      if (!created.replayed) {
        this.publisher.emit(user.organizationId, assignment.contestId, 'result.accepted', assignment.pollingStationId);
      }
      const receiptRow = created.replayed
        ? created.row
        : {
            ...created.row,
            pollingStation: {
              id: assignment.pollingStation.id,
              name: assignment.pollingStation.name,
              stationNumber: assignment.pollingStation.stationNumber,
              area: assignment.pollingStation.area,
              fullAddress: assignment.pollingStation.fullAddress,
            },
            contest: {
              id: assignment.contest.id,
              contestTitle: assignment.contest.contestTitle,
              constituency: {
                code: assignment.contest.constituency.code,
                name: assignment.contest.constituency.name,
                election: {
                  title: assignment.contest.constituency.election.title,
                  status: assignment.contest.constituency.election.status,
                },
              },
            },
            voteEntries: (created.snapshot || []).map((line) => ({
              contestCandidateId: line.contestantId,
              votesReceived: line.resulting,
              contestCandidate: contestants.find((row) => row.id === line.contestantId) || { id: line.contestantId },
            })),
            evidenceFiles: [],
            submittingUser: { id: user.id, fullName: user.fullName },
          };
      return {
        ...this.receipt(receiptRow, created.replayed),
        additions: created.additions,
        message: created.replayed
          ? 'This submission was already accepted. Provisional totals were not changed again.'
          : 'Provisional votes added. Cumulative totals now include only contestants with a recorded count.',
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const again = await this.prisma.resultSubmission.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
          include: receiptInclude,
        });
        const stored = again ? await this.storedAdditionLines(again.id) : [];
        if (again && again.organizationId === user.organizationId && this.sameAdditionPayload(again, additions, stored, assignment, user.id)) {
          return { ...this.receipt(again, true), additions: stored };
        }
        throw new ConflictException(
          'Another accepted party-reported candidate vote was recorded for this party, contest, and station.',
        );
      }
      throw error;
    }
  }

  async countingStatus(user: any, query: { stationId?: string; contestId?: string; assignmentId?: string }) {
    this.assertAgent(user);
    const resolved = query.assignmentId
      ? await this.resolvePartyAssignment(user, query.assignmentId)
      : await this.resolvePartyStation(user, query.stationId, query.contestId);
    const { assignment, contestCandidate } = resolved;
    const [counting, latest, finalResult] = await Promise.all([
      this.prisma.stationCountingState.findUnique({
        where: {
          organizationId_contestId_pollingStationId: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
          },
        },
      }),
      this.prisma.resultSubmission.findFirst({
        where: {
          organizationId: user.organizationId,
          contestId: assignment.contestId,
          pollingStationId: assignment.pollingStationId,
          reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
          isLatestAccepted: true,
        },
        include: receiptInclude,
      }),
      this.prisma.resultSubmission.findFirst({
        where: {
          organizationId: user.organizationId,
          contestId: assignment.contestId,
          pollingStationId: assignment.pollingStationId,
          reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
          isLatestAccepted: true,
        },
        select: {
          id: true,
          validBallots: true,
          evidenceStatus: true,
          verificationStatus: true,
          evidenceAttachedAt: true,
          form45ValidVotes: true,
          stationDiscrepancy: true,
          evidenceFiles: { select: { id: true, createdAt: true }, orderBy: { createdAt: 'asc' as const } },
          voteEntries: { select: { contestCandidateId: true, votesReceived: true } },
        },
      }),
    ]);
    const derived =
      counting?.status || (latest ? CountingStatus.IN_PROGRESS : CountingStatus.NOT_STARTED);
    const displayedVotes = completedStationVoteTotals({
      countingCompleted: derived === CountingStatus.COMPLETED,
      finalEntries: finalResult?.voteEntries,
      provisionalEntries: latest?.voteEntries,
    });
    const votes = displayedVotes.votesByContestant.get(contestCandidate.id) || 0;
    let rosterContestants: RosterContestant[] = [];
    try {
      const roster = await this.publication.forAgent(user, assignment.contestId);
      rosterContestants = this.orderedRoster(roster.contestants);
    } catch {
      rosterContestants = [];
    }
    const votesById = displayedVotes.votesByContestant;
    const contestants = rosterContestants.map((row) => {
      const reported = votesById.has(row.id);
      return {
        id: row.id,
        ballotNumber: row.ballotNumber ?? null,
        displayName: row.displayName,
        affiliation: row.affiliation || null,
        partyName: row.partyName || null,
        symbol: row.symbol || null,
        reported,
        cumulativeVotes: reported ? votesById.get(row.id)! : null,
      };
    });
    const rosterTotal = contestants.reduce((total, row) => total + (row.cumulativeVotes ?? 0), 0);
    const totalReportedVotes = displayedVotes.useFinal ? displayedVotes.totalReportedVotes : rosterTotal;
    const form45 = stationForm45Attachment({ party: latest, finalResult });
    return {
      countingStatus: derived,
      countingStatusLabel: this.countingLabel(derived),
      election: assignment.contest.constituency.election.title,
      constituency: `${assignment.contest.constituency.code} · ${assignment.contest.constituency.name}`,
      pollingStationNumber: assignment.pollingStation.stationNumber,
      pollingStationName: assignment.pollingStation.name,
      registeredVoters: assignment.pollingStation.registeredVoters,
      assignedCandidate: contestCandidate.candidateName,
      contestId: assignment.contestId,
      stationId: assignment.pollingStationId,
      assignmentId: assignment.id,
      cumulativeVotes: votes,
      totalReportedVotes,
      ownContestantId: contestCandidate.id,
      contestants,
      noVotesReported: !latest,
      currentResultId: latest?.id || null,
      currentVersion: latest?.version || null,
      lastSubmissionAt: latest?.submissionTime || null,
      form45EvidenceStatus: form45.form45EvidenceStatus,
      countStatus: finalResult ? 'Final Submitted' : 'Counting In Progress',
      evidenceReviewStatus: form45.evidenceReviewStatus,
      evidenceUploadedAt: form45.evidenceUploadedAt,
      evidenceFiles: form45.evidenceFiles,
      mismatch: Boolean(finalResult?.stationDiscrepancy),
      completedAt: counting?.completedAt || null,
      completedByUserId: counting?.completedByUserId || null,
      completedVersion: counting?.completedVersion || null,
      canAddVotes: derived !== CountingStatus.COMPLETED && !finalResult,
      canComplete: derived === CountingStatus.IN_PROGRESS && Boolean(latest) && !finalResult,
      canCorrect: Boolean(latest),
      finalStationResultAccepted: Boolean(finalResult),
      finalStationResultId: finalResult?.id || null,
      finalValidVotes: finalResult?.validBallots ?? null,
    };
  }

  async completeCounting(user: any, dto: CompleteCountingDto, meta: { ip?: string; ua?: string }) {
    this.assertAgent(user);
    const resolved = dto.assignmentId
      ? await this.resolvePartyAssignment(user, dto.assignmentId)
      : await this.resolvePartyStation(user, dto.stationId, dto.contestId);
    const { assignment, contestCandidate } = resolved;
    const completed = await this.prisma.$transaction(async (tx) => {
      await this.lockPartyStation(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
      const existing = await tx.stationCountingState.findUnique({
        where: {
          organizationId_contestId_pollingStationId: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
          },
        },
      });
      const latest = await tx.resultSubmission.findFirst({
        where: {
          organizationId: user.organizationId,
          contestId: assignment.contestId,
          pollingStationId: assignment.pollingStationId,
          reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
          isLatestAccepted: true,
        },
        include: { voteEntries: true, evidenceFiles: { select: { id: true } } },
      });
      if (existing?.status === CountingStatus.COMPLETED) {
        return { row: existing, latest, replayed: true as const };
      }
      if (!latest || latest.numericalStatus !== NumericalStatus.PROVISIONAL_ACCEPTED) {
        throw new BadRequestException('Counting cannot be completed until an accepted numerical result exists.');
      }
      if (latest.id !== dto.expectedResultId || latest.version !== dto.expectedVersion) {
        throw new ConflictException(COUNTING_VERSION_CONFLICT);
      }
      const reportedTotal = latest.voteEntries.reduce((total, entry) => total + entry.votesReceived, 0);
      await this.assertStationVoteCap(tx, assignment.pollingStationId, reportedTotal);
      const votes = latest.voteEntries
        .filter((entry) => entry.contestCandidateId === contestCandidate.id)
        .reduce((total, entry) => total + entry.votesReceived, 0);
      const now = new Date();
      const row = existing
        ? await tx.stationCountingState.update({
            where: { id: existing.id },
            data: {
              status: CountingStatus.COMPLETED,
              completedAt: now,
              completedByUserId: user.id,
              completedSubmissionId: latest.id,
              completedVersion: latest.version,
            },
          })
        : await tx.stationCountingState.create({
            data: {
              organizationId: user.organizationId,
              contestId: assignment.contestId,
              pollingStationId: assignment.pollingStationId,
              status: CountingStatus.COMPLETED,
              completedAt: now,
              completedByUserId: user.id,
              completedSubmissionId: latest.id,
              completedVersion: latest.version,
            },
          });
      await tx.auditLog.create({
        data: {
          userId: user.id,
          organizationId: user.organizationId,
          action: 'COUNTING_COMPLETED',
          entityType: 'StationCountingState',
          entityId: row.id,
          ipAddress: meta.ip,
          userAgent: meta.ua,
          metadata: {
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            assignmentId: assignment.id,
            resultId: latest.id,
            version: latest.version,
            cumulativeVotes: votes,
            completedAt: now.toISOString(),
          },
        },
      });
      return { row, latest, replayed: false as const };
    });
    if (!completed.replayed) {
      this.publisher.emit(user.organizationId, assignment.contestId, 'counting.completed', assignment.pollingStationId);
      this.publisher.emit(
        user.organizationId,
        assignment.contestId,
        'dashboard.refresh_required',
        assignment.pollingStationId,
      );
    }
    const votes = completed.latest
      ? completed.latest.voteEntries
          .filter((entry) => entry.contestCandidateId === contestCandidate.id)
          .reduce((total, entry) => total + entry.votesReceived, 0)
      : 0;
    return {
      countingStatus: CountingStatus.COMPLETED,
      countingStatusLabel: this.countingLabel(CountingStatus.COMPLETED),
      confirmedCumulativeVotes: votes,
      currentResultId: completed.latest?.id || null,
      currentVersion: completed.latest?.version || null,
      completedAt: completed.row.completedAt,
      replayed: completed.replayed,
      message: completed.replayed
        ? 'Counting was already marked complete for this station.'
        : 'Counting completed. New vote additions are locked.',
    };
  }

  async cumulativeFinalReview(user: any, assignmentId: string) {
    this.assertAgent(user);
    if (!assignmentId) throw new BadRequestException('Select an assignment.');
    return this.cumulativeFinalView(user, assignmentId);
  }

  async acceptCumulativeFinal(user: any, dto: AcceptCumulativeFinalDto, meta: { ip?: string; ua?: string }) {
    this.assertAgent(user);
    const preview = await this.cumulativeFinalView(user, dto.assignmentId);
    if (preview.alreadyAccepted) {
      return { ...preview, replayed: true, message: 'A final station result is already accepted for this station.' };
    }
    if (!preview.provisionalResultId || preview.provisionalVersion == null) {
      throw new BadRequestException('Counting cannot be completed until an accepted numerical result exists.');
    }
    if (preview.provisionalResultId !== dto.expectedResultId || preview.provisionalVersion !== dto.expectedVersion) {
      throw new ConflictException(COUNTING_VERSION_CONFLICT);
    }
    const existingKey = await this.prisma.resultSubmission.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
      include: receiptInclude,
    });
    if (existingKey) {
      if (
        existingKey.organizationId !== user.organizationId ||
        existingKey.reportKind !== ResultReportKind.STATION_COMPLETE_RESULT ||
        existingKey.contestId !== preview.contestId ||
        existingKey.pollingStationId !== preview.stationId
      ) {
        throw new ConflictException('This idempotency key was already used for a different submission.');
      }
      return { ...(await this.cumulativeFinalView(user, dto.assignmentId)), replayed: true };
    }

    const resolved = await this.resolvePartyAssignment(user, dto.assignmentId);
    const { assignment } = resolved;
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await this.lockPartyStation(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
        const replay = await tx.resultSubmission.findUnique({ where: { idempotencyKey: dto.idempotencyKey } });
        const currentFinal = await tx.resultSubmission.findFirst({
          where: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
            isLatestAccepted: true,
          },
          select: { id: true },
        });
        if (replay || currentFinal) {
          return { replayed: true as const };
        }
        const latest = await tx.resultSubmission.findFirst({
          where: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
            isLatestAccepted: true,
          },
          include: { voteEntries: true },
        });
        if (!latest || latest.id !== dto.expectedResultId || latest.version !== dto.expectedVersion) {
          throw new ConflictException(COUNTING_VERSION_CONFLICT);
        }
        const provisionalBefore = latest.voteEntries.reduce((total, entry) => total + entry.votesReceived, 0);
        const roster = await this.publication.forAgent(user, assignment.contestId);
        const contestants = this.orderedRoster(roster.contestants);
        const previous = new Map<string, number>();
        for (const entry of latest.voteEntries) {
          previous.set(entry.contestCandidateId, (previous.get(entry.contestCandidateId) || 0) + entry.votesReceived);
        }
        const missing = contestants.filter((row) => !previous.has(row.id));
        if (missing.length) {
          throw new BadRequestException(
            `Every contestant needs a recorded count or an explicit zero before counting can be completed. Still unreported: ${missing.map((row) => row.displayName).join(', ')}.`,
          );
        }
        const lines = contestants.map((row) => ({ contestantId: row.id, votes: previous.get(row.id)! }));
        const total = lines.reduce((sum, line) => sum + line.votes, 0);
        await this.assertStationVoteCap(tx, assignment.pollingStationId, total);
        const rosterVersionId = await this.publication.stampNewSubmission(tx, user.id, user.organizationId, assignment.contestId);
        const row = await tx.resultSubmission.create({
          data: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            submittingUserId: user.id,
            contestantRosterVersionId: rosterVersionId,
            version: 1,
            isLatestAccepted: true,
            reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
            voteEventKind: VoteEventKind.INITIAL,
            numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
            evidenceStatus: EvidenceStatus.EVIDENCE_PENDING,
            verificationStatus: VerificationStatus.PENDING_REVIEW,
            totalBallotsCast: total,
            validBallots: total,
            rejectedBallots: 0,
            idempotencyKey: dto.idempotencyKey,
            voteEntries: { create: lines.map((line) => ({ contestCandidateId: line.contestantId, votesReceived: line.votes })) },
          },
        });
        const counting = await tx.stationCountingState.findUnique({
          where: {
            organizationId_contestId_pollingStationId: {
              organizationId: user.organizationId,
              contestId: assignment.contestId,
              pollingStationId: assignment.pollingStationId,
            },
          },
        });
        const now = new Date();
        if (counting?.status !== CountingStatus.COMPLETED) {
          if (counting) {
            await tx.stationCountingState.update({
              where: { id: counting.id },
              data: {
                status: CountingStatus.COMPLETED,
                completedAt: now,
                completedByUserId: user.id,
                completedSubmissionId: latest.id,
                completedVersion: latest.version,
              },
            });
          } else {
            await tx.stationCountingState.create({
              data: {
                organizationId: user.organizationId,
                contestId: assignment.contestId,
                pollingStationId: assignment.pollingStationId,
                status: CountingStatus.COMPLETED,
                completedAt: now,
                completedByUserId: user.id,
                completedSubmissionId: latest.id,
                completedVersion: latest.version,
              },
            });
          }
        }
        await tx.auditLog.create({
          data: {
            userId: user.id,
            organizationId: user.organizationId,
            action: 'STATION_COMPLETE_RESULT_ACCEPTED',
            entityType: 'ResultSubmission',
            entityId: row.id,
            ipAddress: meta.ip,
            userAgent: meta.ua,
            metadata: {
              reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
              source: 'cumulative-additions',
              assignmentId: assignment.id,
              contestId: assignment.contestId,
              pollingStationId: assignment.pollingStationId,
              provisionalResultId: latest.id,
              provisionalVersion: latest.version,
              contestantCount: lines.length,
              validBallots: total,
              copiedFromCumulative: true,
              officialCertification: false,
            },
          },
        });
        const unchanged = await tx.candidateVoteEntry.findMany({ where: { submissionId: latest.id }, select: { votesReceived: true } });
        if (unchanged.reduce((sum, entry) => sum + entry.votesReceived, 0) !== provisionalBefore) {
          throw new ConflictException('Accepted cumulative totals could not be copied safely.');
        }
        return { replayed: false as const };
      });
      if (!created.replayed) {
        this.publisher.emit(user.organizationId, assignment.contestId, 'result.accepted', assignment.pollingStationId);
        this.publisher.emit(user.organizationId, assignment.contestId, 'counting.completed', assignment.pollingStationId);
      }
      const view = await this.cumulativeFinalView(user, dto.assignmentId);
      return {
        ...view,
        replayed: created.replayed,
        message: created.replayed
          ? 'A final station result is already accepted for this station.'
          : 'Final station result accepted from the cumulative totals. New vote additions are locked.',
      };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const again = await this.cumulativeFinalView(user, dto.assignmentId);
        if (again.alreadyAccepted) return { ...again, replayed: true };
      }
      throw error;
    }
  }

  private async cumulativeFinalView(user: any, assignmentId: string) {
    const { assignment, contestCandidate } = await this.resolvePartyAssignment(user, assignmentId);
    const roster = await this.publication.forAgent(user, assignment.contestId);
    const contestants = this.orderedRoster(roster.contestants);
    const [finalResult, provisional] = await Promise.all([
      this.prisma.resultSubmission.findFirst({
        where: {
          organizationId: user.organizationId,
          contestId: assignment.contestId,
          pollingStationId: assignment.pollingStationId,
          reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
          isLatestAccepted: true,
        },
        include: { voteEntries: true },
      }),
      this.prisma.resultSubmission.findFirst({
        where: {
          organizationId: user.organizationId,
          contestId: assignment.contestId,
          pollingStationId: assignment.pollingStationId,
          reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
          isLatestAccepted: true,
        },
        include: { voteEntries: true },
      }),
    ]);
    if (!finalResult && !provisional) {
      throw new BadRequestException('Counting cannot be completed until an accepted numerical result exists.');
    }
    const stored = new Map<string, number>();
    for (const entry of (finalResult || provisional)!.voteEntries) {
      stored.set(entry.contestCandidateId, (stored.get(entry.contestCandidateId) || 0) + entry.votesReceived);
    }
    const lines = finalResult
      ? finalResult.voteEntries.map((entry) => {
          const contestant = contestants.find((row) => row.id === entry.contestCandidateId);
          return {
            id: entry.contestCandidateId,
            ballotNumber: contestant?.ballotNumber ?? null,
            displayName: contestant?.displayName || 'Contestant',
            affiliation: contestant?.affiliation || null,
            partyName: contestant?.partyName || null,
            symbol: contestant?.symbol || null,
            votes: entry.votesReceived,
            reported: true,
          };
        })
      : contestants.map((row) => ({
          id: row.id,
          ballotNumber: row.ballotNumber ?? null,
          displayName: row.displayName,
          affiliation: row.affiliation || null,
          partyName: row.partyName || null,
          symbol: row.symbol || null,
          votes: stored.has(row.id) ? stored.get(row.id)! : null,
          reported: stored.has(row.id),
        }));
    const ownContestantId = contestCandidate.id;
    const comparableLines = lines.filter((line) => line.votes !== null);
    const comparison = stationComparison({
      lines: comparableLines.map((line) => ({
        contestantId: line.id,
        votes: line.votes as number,
        displayName: line.displayName,
        affiliation: line.affiliation,
      })),
      ownContestantId,
      rosterIds: finalResult ? lines.map((line) => line.id) : contestants.map((row) => row.id),
    });
    const shares = new Map(comparison.shares.map((share) => [share.contestantId, share.voteShare]));
    const missingContestants = finalResult ? [] : contestants.filter((row) => !stored.has(row.id)).map((row) => row.displayName);
    const evidenceAttached = (finalResult || provisional)?.evidenceStatus === EvidenceStatus.EVIDENCE_ATTACHED;
    return {
      assignmentId: assignment.id,
      agentName: user.fullName,
      rosterVersion: roster.version,
      rosterVersionId: roster.versionId,
      evidenceStatus: evidenceAttached ? 'Form-45 Attached' : 'Form-45 Pending',
      readyToFinalize: missingContestants.length === 0,
      missingContestants,
      contestId: assignment.contestId,
      stationId: assignment.pollingStationId,
      alreadyAccepted: Boolean(finalResult),
      submissionId: finalResult?.id || null,
      provisionalResultId: provisional?.id || null,
      provisionalVersion: provisional?.version ?? null,
      election: assignment.contest.constituency.election.title,
      constituency: `${assignment.contest.constituency.code} · ${assignment.contest.constituency.name}`,
      pollingStationNumber: assignment.pollingStation.stationNumber,
      pollingStationName: assignment.pollingStation.name,
      source: finalResult ? 'accepted-final' : 'cumulative-additions',
      totalValidCandidateVotes: comparison.totalValidCandidateVotes,
      comparison,
      contestants: lines
        .map((line) => ({ ...line, voteShare: shares.get(line.id) ?? null }))
        .sort((left, right) => (left.ballotNumber ?? Number.MAX_SAFE_INTEGER) - (right.ballotNumber ?? Number.MAX_SAFE_INTEGER)),
    };
  }

  async correctContestantCount(user: any, dto: CorrectContestantCountDto, meta: { ip?: string; ua?: string }) {
    this.assertAgent(user);
    if (!Number.isInteger(dto.correctedVotes) || dto.correctedVotes < 0) {
      throw new BadRequestException('A corrected count must be a non-negative whole number.');
    }
    if (!dto.reason?.trim() || dto.reason.trim().length < 3) throw new BadRequestException('A correction reason is required.');
    const existing = await this.prisma.resultSubmission.findUnique({ where: { idempotencyKey: dto.idempotencyKey }, include: receiptInclude });
    if (existing) return this.replayContestantCorrection(existing, user, dto);
    const { assignment } = await this.resolvePartyAssignment(user, dto.assignmentId);
    const roster = await this.publication.forAgent(user, assignment.contestId);
    if (!this.orderedRoster(roster.contestants).some((row) => row.id === dto.contestantId)) {
      throw new BadRequestException('A contestant is not on the published roster for this polling station.');
    }
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await this.lockPartyStation(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
        const replay = await tx.resultSubmission.findUnique({ where: { idempotencyKey: dto.idempotencyKey }, include: receiptInclude });
        if (replay) return { row: replay, replayed: true as const, difference: 0 };
        const finalResult = await tx.resultSubmission.findFirst({
          where: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
            isLatestAccepted: true,
          },
          select: { id: true },
        });
        if (finalResult) {
          throw new ConflictException('A final station result is accepted. Correct that result instead of changing the provisional total.');
        }
        const latest = await tx.resultSubmission.findFirst({
          where: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
            isLatestAccepted: true,
          },
          include: { voteEntries: true },
        });
        if (!latest) throw new ConflictException('No accepted provisional count exists to correct.');
        if (latest.version !== dto.expectedVersion) throw new ConflictException(COUNTING_VERSION_CONFLICT);
        const current = latest.voteEntries.find((entry) => entry.contestCandidateId === dto.contestantId);
        if (!current) throw new BadRequestException('That contestant has no recorded count to correct.');
        if (current.votesReceived === dto.correctedVotes) {
          throw new BadRequestException('The corrected count is the same as the accepted count.');
        }
        const difference = dto.correctedVotes - current.votesReceived;
        const nextEntries = latest.voteEntries.map((entry) => ({
          contestCandidateId: entry.contestCandidateId,
          votesReceived: entry.contestCandidateId === dto.contestantId ? dto.correctedVotes : entry.votesReceived,
        }));
        const total = nextEntries.reduce((sum, entry) => sum + entry.votesReceived, 0);
        await this.assertStationVoteCap(tx, assignment.pollingStationId, total);
        await tx.resultSubmission.update({
          where: { id: latest.id },
          data: { isLatestAccepted: false, numericalStatus: NumericalStatus.SUPERSEDED },
        });
        const rosterVersionId = await this.publication.stampNewSubmission(tx, user.id, user.organizationId, assignment.contestId);
        const row = await tx.resultSubmission.create({
          data: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            submittingUserId: user.id,
            contestantRosterVersionId: rosterVersionId,
            version: latest.version + 1,
            isLatestAccepted: true,
            reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
            voteEventKind: VoteEventKind.CORRECTION,
            previousTotal: current.votesReceived,
            numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
            evidenceStatus: latest.evidenceStatus,
            verificationStatus: VerificationStatus.PENDING_REVIEW,
            totalBallotsCast: total,
            validBallots: total,
            rejectedBallots: 0,
            idempotencyKey: dto.idempotencyKey,
            voteEntries: { create: nextEntries },
          },
          include: receiptInclude,
        });
        await tx.resultCorrectionLog.create({
          data: {
            submissionId: row.id,
            previousVersion: latest.version,
            revisedVersion: row.version,
            reason: dto.reason.trim(),
            correctedByUserId: user.id,
            previousVoteSnapshot: { contestantId: dto.contestantId, votes: current.votesReceived, submissionId: latest.id },
            revisedVoteSnapshot: { contestantId: dto.contestantId, votes: dto.correctedVotes, submissionId: row.id },
          },
        });
        await tx.auditLog.create({
          data: {
            userId: user.id,
            organizationId: user.organizationId,
            action: 'PROVISIONAL_CONTESTANT_COUNT_CORRECTED',
            entityType: 'ResultSubmission',
            entityId: row.id,
            ipAddress: meta.ip,
            userAgent: meta.ua,
            metadata: {
              assignmentId: assignment.id,
              contestId: assignment.contestId,
              pollingStationId: assignment.pollingStationId,
              contestantId: dto.contestantId,
              previousCount: current.votesReceived,
              correctedCount: dto.correctedVotes,
              difference,
              reason: dto.reason.trim(),
              requestedByUserId: user.id,
              previousSubmissionId: latest.id,
              previousVersion: latest.version,
              correctedVersion: row.version,
            },
          },
        });
        return { row, replayed: false as const, difference };
      });
      if (!created.replayed) {
        this.publisher.emit(user.organizationId, assignment.contestId, 'result.corrected', assignment.pollingStationId);
        this.publisher.emit(user.organizationId, assignment.contestId, 'dashboard.refresh_required', assignment.pollingStationId);
      }
      return { ...this.receipt(created.row, created.replayed), difference: created.difference, message: 'Provisional count corrected. The earlier submission is still in the history.' };
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const again = await this.prisma.resultSubmission.findUnique({ where: { idempotencyKey: dto.idempotencyKey }, include: receiptInclude });
        if (again) return this.replayContestantCorrection(again, user, dto);
      }
      throw error;
    }
  }

  async correctFinalResult(user: any, dto: RequestFinalCorrectionDto, meta: { ip?: string; ua?: string }) {
    this.assertAgent(user);
    if (!Number.isInteger(dto.correctedVotes) || dto.correctedVotes < 0) {
      throw new BadRequestException('A corrected count must be a non-negative whole number.');
    }
    if (!dto.reason?.trim() || dto.reason.trim().length < 3) throw new BadRequestException('A correction reason is required.');
    const { assignment } = await this.resolvePartyAssignment(user, dto.assignmentId);
    const roster = await this.publication.forAgent(user, assignment.contestId);
    if (!this.orderedRoster(roster.contestants).some((row) => row.id === dto.contestantId)) {
      throw new BadRequestException('That contestant is not on the published roster for this polling station.');
    }
    const existing = await this.prisma.resultSubmission.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
      include: { voteEntries: true },
    });
    if (existing) return this.replayFinalCorrection(existing, user, dto);
    const applied = await this.prisma.$transaction(async (tx) => {
      await this.lockPartyStation(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
      const replay = await tx.resultSubmission.findUnique({
        where: { idempotencyKey: dto.idempotencyKey },
        include: { voteEntries: true },
      });
      if (replay) return { replayed: true as const, row: replay, previousVotes: null as number | null, countingStatus: CountingStatus.COMPLETED };
      const counting = await tx.stationCountingState.findUnique({
        where: {
          organizationId_contestId_pollingStationId: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
          },
        },
      });
      if (counting?.status !== CountingStatus.COMPLETED) {
        throw new ConflictException('Counting must be completed before this result can be corrected.');
      }
      const finalResult = await tx.resultSubmission.findFirst({
        where: {
          organizationId: user.organizationId,
          contestId: assignment.contestId,
          pollingStationId: assignment.pollingStationId,
          reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
          isLatestAccepted: true,
        },
        include: { voteEntries: true, evidenceFiles: true },
      });
      if (!finalResult) throw new ConflictException('No accepted final station result exists to correct.');
      const current = finalResult.voteEntries.find((entry) => entry.contestCandidateId === dto.contestantId);
      if (!current) throw new BadRequestException('That contestant is not on the accepted final result.');
      if (current.votesReceived === dto.correctedVotes) {
        throw new BadRequestException('The corrected count is the same as the accepted count.');
      }
      const nextEntries = finalResult.voteEntries.map((entry) => ({
        contestCandidateId: entry.contestCandidateId,
        votesReceived: entry.contestCandidateId === dto.contestantId ? dto.correctedVotes : entry.votesReceived,
      }));
      const total = nextEntries.reduce((sum, entry) => sum + entry.votesReceived, 0);
      await this.assertStationVoteCap(tx, assignment.pollingStationId, total);
      const figures = form45Discrepancy({
        candidateTotal: total,
        form45ValidVotes: finalResult.form45ValidVotes,
        form45ExcludedVotes: finalResult.form45ExcludedVotes,
        form45VotesPolled: finalResult.form45VotesPolled,
      });
      await tx.resultSubmission.update({
        where: { id: finalResult.id },
        data: { isLatestAccepted: false, numericalStatus: NumericalStatus.SUPERSEDED },
      });
      const now = new Date();
      const row = await tx.resultSubmission.create({
        data: {
          organizationId: user.organizationId,
          contestId: assignment.contestId,
          pollingStationId: assignment.pollingStationId,
          submittingUserId: user.id,
          contestantRosterVersionId: finalResult.contestantRosterVersionId,
          version: finalResult.version + 1,
          isLatestAccepted: true,
          reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
          voteEventKind: VoteEventKind.CORRECTION,
          previousTotal: current.votesReceived,
          numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
          evidenceStatus: finalResult.evidenceStatus,
          evidenceAttachedAt: finalResult.evidenceAttachedAt,
          verificationStatus: VerificationStatus.PENDING_REVIEW,
          form45ValidVotes: finalResult.form45ValidVotes,
          form45ExcludedVotes: finalResult.form45ExcludedVotes,
          form45VotesPolled: finalResult.form45VotesPolled,
          stationDiscrepancy: figures.flagged,
          stationDiscrepancyDetail: figures.notes.join('\n') || null,
          totalBallotsCast: total,
          validBallots: total,
          rejectedBallots: 0,
          idempotencyKey: dto.idempotencyKey,
          voteEntries: { create: nextEntries },
          evidenceFiles: {
            create: finalResult.evidenceFiles.map((file) => ({
              fileKey: file.fileKey,
              mimeType: file.mimeType,
              fileSize: file.fileSize,
              evidenceType: file.evidenceType,
              uploadedByUserId: file.uploadedByUserId,
              createdAt: file.createdAt,
            })),
          },
        },
      });
      await tx.resultCorrectionLog.create({
        data: {
          submissionId: row.id,
          previousVersion: finalResult.version,
          revisedVersion: row.version,
          reason: dto.reason.trim(),
          correctedByUserId: user.id,
          previousVoteSnapshot: {
            contestantId: dto.contestantId,
            votes: current.votesReceived,
            submissionId: finalResult.id,
          },
          revisedVoteSnapshot: {
            contestantId: dto.contestantId,
            votes: dto.correctedVotes,
            submissionId: row.id,
          },
        },
      });
      if (finalResult.verificationStatus !== VerificationStatus.PENDING_REVIEW) {
        await this.recordVerificationReset(tx, {
          user,
          submission: finalResult,
          reason: 'Vote correction applied',
          meta,
        });
      }
      await tx.auditLog.create({
        data: {
          userId: user.id,
          organizationId: user.organizationId,
          action: 'FINAL_RESULT_CORRECTED',
          entityType: 'ResultSubmission',
          entityId: row.id,
          ipAddress: meta.ip,
          userAgent: meta.ua,
          metadata: {
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            contestantId: dto.contestantId,
            previousCount: current.votesReceived,
            correctedCount: dto.correctedVotes,
            difference: dto.correctedVotes - current.votesReceived,
            reason: dto.reason.trim(),
            correctedByUserId: user.id,
            previousSubmissionId: finalResult.id,
            resultingSubmissionId: row.id,
            previousVersion: finalResult.version,
            correctedVersion: row.version,
            previousVerificationStatus: finalResult.verificationStatus,
            verificationStatus: VerificationStatus.PENDING_REVIEW,
            countingStatus: counting.status,
            evidencePreserved: finalResult.evidenceFiles.length,
            appliedAt: now.toISOString(),
          },
        },
      });
      return {
        replayed: false as const,
        row,
        previousVotes: current.votesReceived,
        stationTotal: total,
        countingStatus: counting.status,
        contestId: assignment.contestId,
        pollingStationId: assignment.pollingStationId,
      };
    });
    if (!applied.replayed && applied.contestId) {
      this.publisher.emit(user.organizationId, applied.contestId, 'result.corrected', applied.pollingStationId);
      this.publisher.emit(user.organizationId, applied.contestId, 'result.accepted', applied.pollingStationId);
      this.publisher.emit(user.organizationId, applied.contestId, 'dashboard.refresh_required', applied.pollingStationId);
    }
    if (applied.replayed) return this.replayFinalCorrection(applied.row, user, dto);
    return {
      submissionId: applied.row.id,
      version: applied.row.version,
      contestantId: dto.contestantId,
      previousVotes: applied.previousVotes,
      correctedVotes: dto.correctedVotes,
      stationTotal: applied.stationTotal,
      verificationStatus: VerificationStatus.PENDING_REVIEW,
      countingStatus: applied.countingStatus,
      replayed: false,
      message: 'Result corrected. The contestant total was replaced. Verification returned to Pending Review, and counting stays completed.',
    };
  }

  private replayFinalCorrection(
    existing: { id: string; organizationId: string; submittingUserId: string; reportKind: ResultReportKind; voteEventKind: VoteEventKind; version: number; verificationStatus: VerificationStatus; validBallots: number; voteEntries: { contestCandidateId: string; votesReceived: number }[] },
    user: { id: string; organizationId: string },
    dto: RequestFinalCorrectionDto,
  ) {
    const entry = existing.voteEntries.find((row) => row.contestCandidateId === dto.contestantId);
    if (
      existing.organizationId !== user.organizationId ||
      existing.submittingUserId !== user.id ||
      existing.reportKind !== ResultReportKind.STATION_COMPLETE_RESULT ||
      existing.voteEventKind !== VoteEventKind.CORRECTION ||
      !entry ||
      entry.votesReceived !== dto.correctedVotes
    ) {
      throw new ConflictException('This idempotency key was already used for a different correction.');
    }
    return {
      submissionId: existing.id,
      version: existing.version,
      contestantId: dto.contestantId,
      previousVotes: null,
      correctedVotes: dto.correctedVotes,
      stationTotal: existing.validBallots,
      verificationStatus: existing.verificationStatus,
      countingStatus: CountingStatus.COMPLETED,
      replayed: true,
      message: 'This correction was already applied.',
    };
  }

  private replayContestantCorrection(existing: any, user: any, dto: CorrectContestantCountDto) {
    if (existing.organizationId !== user.organizationId || existing.submittingUserId !== user.id || existing.voteEventKind !== VoteEventKind.CORRECTION) {
      throw new ConflictException('This idempotency key was already used for a different submission.');
    }
    const entry = existing.voteEntries?.find((row: { contestCandidateId: string; votesReceived: number }) => row.contestCandidateId === dto.contestantId);
    if (!entry || entry.votesReceived !== dto.correctedVotes) {
      throw new ConflictException('This idempotency key was already used for a different submission.');
    }
    return { ...this.receipt(existing, true), replayed: true, message: 'This correction was already accepted.' };
  }

  async correctPartyCandidateVotes(user: any, dto: CorrectPartyCandidateVotesDto, meta: { ip?: string; ua?: string }) {
    this.assertAgent(user);
    if (!Number.isInteger(dto.votesReceived) || dto.votesReceived < 0) {
      throw new BadRequestException('votesReceived must be a non-negative integer.');
    }
    if (!dto.reason?.trim()) throw new BadRequestException('A correction reason is required.');
    const existing = await this.prisma.resultSubmission.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
      include: receiptInclude,
    });
    if (existing) {
      if (existing.organizationId !== user.organizationId) throw new ConflictException('Idempotency key already used.');
      if (
        existing.voteEventKind !== VoteEventKind.CORRECTION ||
        existing.validBallots !== dto.votesReceived ||
        existing.submittingUserId !== user.id
      ) {
        throw new ConflictException('This idempotency key was already used for a different submission.');
      }
      return this.receipt(existing, true);
    }
    const resolved = await this.resolvePartyAssignment(user, dto.assignmentId);
    const { assignment, contestCandidate } = resolved;
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await this.lockPartyStation(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
        const replay = await tx.resultSubmission.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
          include: receiptInclude,
        });
        if (replay) {
          if (replay.organizationId !== user.organizationId) throw new ConflictException('Idempotency key already used.');
          return { row: replay, replayed: true as const };
        }
        const latest = await tx.resultSubmission.findFirst({
          where: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
            isLatestAccepted: true,
          },
          include: { voteEntries: true },
        });
        if (!latest) {
          throw new ConflictException('No accepted party-reported result exists to correct.');
        }
        if (latest.version !== dto.expectedVersion) {
          throw new ConflictException(COUNTING_VERSION_CONFLICT);
        }
        if (latest.voteEntries.some((entry) => entry.contestCandidateId !== contestCandidate.id)) {
          throw new BadRequestException('Correct one published contestant with the contestant correction. This snapshot includes more than the assigned candidate.');
        }
        const finalResult = await tx.resultSubmission.findFirst({
          where: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
            isLatestAccepted: true,
          },
          select: { id: true },
        });
        if (finalResult) {
          throw new ConflictException('A final station result is accepted. Request an authorized final correction instead.');
        }
        const previousTotal = latest.voteEntries
          .filter((entry) => entry.contestCandidateId === contestCandidate.id)
          .reduce((total, entry) => total + entry.votesReceived, 0);
        const resultingTotal = latest.voteEntries
          .filter((entry) => entry.contestCandidateId !== contestCandidate.id)
          .reduce((total, entry) => total + entry.votesReceived, dto.votesReceived);
        await this.assertStationVoteCap(tx, assignment.pollingStationId, resultingTotal);
        await tx.resultSubmission.update({
          where: { id: latest.id },
          data: { isLatestAccepted: false, numericalStatus: NumericalStatus.SUPERSEDED },
        });
        const rosterVersionId = await this.publication.stampNewSubmission(
          tx,
          user.id,
          user.organizationId,
          assignment.contestId,
        );
        const row = await tx.resultSubmission.create({
          data: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            submittingUserId: user.id,
            contestantRosterVersionId: rosterVersionId,
            version: latest.version + 1,
            isLatestAccepted: true,
            reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
            voteEventKind: VoteEventKind.CORRECTION,
            previousTotal,
            numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
            evidenceStatus: EvidenceStatus.EVIDENCE_PENDING,
            verificationStatus: VerificationStatus.PENDING_REVIEW,
            totalBallotsCast: dto.votesReceived,
            validBallots: dto.votesReceived,
            rejectedBallots: 0,
            idempotencyKey: dto.idempotencyKey,
            voteEntries: {
              create: [{ contestCandidateId: contestCandidate.id, votesReceived: dto.votesReceived }],
            },
          },
          include: receiptInclude,
        });
        await tx.resultCorrectionLog.create({
          data: {
            submissionId: row.id,
            previousVersion: latest.version,
            revisedVersion: row.version,
            reason: dto.reason.trim(),
            correctedByUserId: user.id,
            previousVoteSnapshot: { votesReceived: previousTotal, submissionId: latest.id },
            revisedVoteSnapshot: { votesReceived: dto.votesReceived, submissionId: row.id },
          },
        });
        await tx.auditLog.create({
          data: {
            userId: user.id,
            organizationId: user.organizationId,
            action: 'PARTY_REPORTED_CANDIDATE_VOTES_CORRECTED',
            entityType: 'ResultSubmission',
            entityId: row.id,
            ipAddress: meta.ip,
            userAgent: meta.ua,
            metadata: {
              reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
              voteEventKind: VoteEventKind.CORRECTION,
              assignmentId: assignment.id,
              previousSubmissionId: latest.id,
              previousTotal,
              correctedTotal: dto.votesReceived,
              version: row.version,
              reason: dto.reason.trim(),
            },
          },
        });
        return { row, replayed: false as const };
      });
      if (!created.replayed) {
        this.publisher.emit(user.organizationId, assignment.contestId, 'result.corrected', assignment.pollingStationId);
        this.publisher.emit(
          user.organizationId,
          assignment.contestId,
          'dashboard.refresh_required',
          assignment.pollingStationId,
        );
      }
      return this.receipt(created.row, created.replayed);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const again = await this.prisma.resultSubmission.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
          include: receiptInclude,
        });
        if (again && again.organizationId === user.organizationId && again.voteEventKind === VoteEventKind.CORRECTION) {
          return this.receipt(again, true);
        }
        throw new ConflictException(
          'Another accepted party-reported candidate vote was recorded for this party, contest, and station.',
        );
      }
      throw error;
    }
  }

  async mine(user: { id: string; role: UserRole; organizationId: string }) {
    if (user.role === UserRole.POLLING_AGENT) {
      const assignments = await this.prisma.pollingAgentAssignment.findMany({
        where: { userId: user.id, organizationId: user.organizationId, status: AccountStatus.ACTIVE },
        select: { contestId: true, pollingStationId: true },
      });
      return this.prisma.resultSubmission.findMany({
        where: {
          organizationId: user.organizationId,
          OR: [
            { submittingUserId: user.id },
            ...assignments.map((row) => ({
              contestId: row.contestId,
              pollingStationId: row.pollingStationId,
            })),
          ],
        },
        include: receiptInclude,
        orderBy: { submissionTime: 'desc' },
      });
    }
    return this.prisma.resultSubmission.findMany({
      where: { organizationId: user.organizationId },
      include: receiptInclude,
      orderBy: { submissionTime: 'desc' },
    });
  }

  async one(
    user: {
      id: string;
      role: UserRole;
      organizationId: string;
      candidateProfile?: { assignedContestId?: string | null } | null;
    },
    id: string,
  ) {
    const row = await this.prisma.resultSubmission.findUnique({
      where: { id },
      include: { ...receiptInclude, correctionHistory: true },
    });
    if (!row || row.organizationId !== user.organizationId) throw new NotFoundException('Submission not found.');
    if (user.role === UserRole.POLLING_AGENT && row.submittingUserId !== user.id) {
      const assigned = await this.prisma.pollingAgentAssignment.findFirst({
        where: {
          userId: user.id,
          organizationId: user.organizationId,
          contestId: row.contestId,
          pollingStationId: row.pollingStationId,
          status: AccountStatus.ACTIVE,
        },
      });
      if (!assigned) throw new NotFoundException('Submission not found.');
    }
    if (user.role === UserRole.CANDIDATE) {
      await assertRegisteredContest(this.prisma, user, row.contestId);
      return {
        ...row,
        label:
          row.reportKind === ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES
            ? PARTY_REPORTED_LABEL
            : 'Historical full Form-45 (separate from party-reported totals)',
        readOnly: true,
      };
    }
    if (user.role !== UserRole.POLLING_AGENT && user.role !== UserRole.PARTY_ADMIN) {
      throw new ForbiddenException('You cannot view this submission.');
    }
    return { ...row, label: 'Internal provisional result', readOnly: true };
  }

  async evidence(user: any, submissionId: string, file?: { mimetype: string; size: number; buffer: Buffer }, meta?: { ip?: string; ua?: string }) {
    if (!file) throw new BadRequestException('A Form-45 image is required.');
    const allowed: Record<string, string> = {
      'image/jpeg': '.jpg',
      'image/png': '.png',
      'image/webp': '.webp',
    };
    const extension = allowed[file.mimetype];
    if (!extension) throw new BadRequestException('Form-45 evidence must be a JPEG, PNG, or WebP image.');
    if (file.size > 8 * 1024 * 1024) throw new BadRequestException('Form-45 evidence must be 8 MB or smaller.');
    if (!this.matchesImageSignature(file.buffer, extension)) {
      throw new BadRequestException('Form-45 evidence file signature does not match JPEG, PNG, or WebP.');
    }
    if (user.role !== UserRole.POLLING_AGENT) throw new ForbiddenException('Only a polling agent can attach Form-45 evidence.');
    const submission = await this.owned(user, submissionId);
    const assignment = await this.prisma.pollingAgentAssignment.findFirst({
      where: {
        userId: user.id,
        organizationId: user.organizationId,
        contestId: submission.contestId,
        pollingStationId: submission.pollingStationId,
        status: AccountStatus.ACTIVE,
      },
    });
    if (!assignment) throw new ForbiddenException('You are not authorized to attach evidence for this station.');
    const finalResult = await this.prisma.resultSubmission.findFirst({
      where: {
        organizationId: user.organizationId,
        contestId: submission.contestId,
        pollingStationId: submission.pollingStationId,
        reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
        isLatestAccepted: true,
      },
      include: { voteEntries: true, evidenceFiles: { select: { id: true } } },
    });
    if (finalResult && submission.reportKind === ResultReportKind.STATION_COMPLETE_RESULT && submission.id !== finalResult.id) {
      throw new ConflictException('Attach Form-45 evidence to the current final station result. Earlier evidence is kept.');
    }
    const target = finalResult || submission;
    const voteKey = (entries: { contestCandidateId: string; votesReceived: number }[]) =>
      [...entries]
        .sort((left, right) => left.contestCandidateId.localeCompare(right.contestCandidateId))
        .map((entry) => `${entry.contestCandidateId}:${entry.votesReceived}`)
        .join();
    const before = target.voteEntries.map((entry) => entry.votesReceived);
    const beforeKey = voteKey(target.voteEntries);
    const previousEvidencePreserved = finalResult
      ? finalResult.evidenceFiles.length > 0
      : (await this.prisma.resultEvidence.count({ where: { submissionId: submission.id } })) > 0;
    const fileKey = await this.store.save(file.buffer, extension);
    const saved = await this.prisma.$transaction(async (tx) => {
      const evidence = await tx.resultEvidence.create({
        data: {
          submissionId: target.id,
          fileKey,
          mimeType: file.mimetype,
          fileSize: file.size,
          evidenceType: 'FORM_45',
          uploadedByUserId: user.id,
        },
        select: evidencePublicSelect,
      });
      await tx.resultSubmission.update({
        where: { id: target.id },
        data: {
          evidenceStatus: EvidenceStatus.EVIDENCE_ATTACHED,
          verificationStatus: VerificationStatus.PENDING_REVIEW,
          ...(target.evidenceAttachedAt ? {} : { evidenceAttachedAt: new Date() }),
        },
      });
      if (target.verificationStatus !== VerificationStatus.PENDING_REVIEW) {
        await this.recordVerificationReset(tx, {
          user,
          submission: target,
          reason: 'Form-45 evidence changed',
          meta,
        });
      }
      await tx.auditLog.create({
        data: {
          userId: user.id,
          organizationId: user.organizationId,
          action: 'EVIDENCE_ATTACHED',
          entityType: 'ResultEvidence',
          entityId: evidence.id,
          ipAddress: meta?.ip,
          userAgent: meta?.ua,
          metadata: {
            submissionId: target.id,
            contestId: submission.contestId,
            pollingStationId: submission.pollingStationId,
            previousEvidencePreserved,
            contestCandidateId: submission.voteEntries[0]?.contestCandidateId,
            reportKind: submission.reportKind,
            agentName: user.fullName,
            votesUnchanged: true,
            voteSnapshot: before,
          },
        },
      });
      return evidence;
    });
    this.publisher.emit(submission.organizationId, submission.contestId, 'result.evidence_updated', submission.pollingStationId);
    const after = await this.prisma.candidateVoteEntry.findMany({
      where: { submissionId: target.id },
      orderBy: { contestCandidate: { ballotNumber: 'asc' } },
    });
    if (beforeKey !== voteKey(after)) {
      throw new ConflictException('Evidence upload changed vote totals.');
    }
    return {
      ...saved,
      submissionId: target.id,
      evidenceStatus: EvidenceStatus.EVIDENCE_ATTACHED,
      evidenceReviewStatus: 'Attached',
      verificationStatus: VerificationStatus.PENDING_REVIEW,
      previousEvidencePreserved,
      votesUnchanged: true,
      message: previousEvidencePreserved
        ? 'Another Form-45 photo was attached. The earlier photo and the vote counts were not changed.'
        : 'Form-45 photo attached. Vote counts were not changed and the photo is not verified.',
    };
  }

  async recordForm45Figures(
    user: any,
    submissionId: string,
    dto: { validVotes: number; excludedVotes: number; votesPolled: number },
    meta: { ip?: string; ua?: string },
  ) {
    if (user.role !== UserRole.POLLING_AGENT) throw new ForbiddenException('Only a polling agent can record Form-45 figures.');
    for (const value of [dto.validVotes, dto.excludedVotes, dto.votesPolled]) {
      if (!Number.isInteger(value) || value < 0) throw new BadRequestException('Form-45 figures must be non-negative whole numbers.');
    }
    const submission = await this.owned(user, submissionId);
    if (submission.reportKind !== ResultReportKind.STATION_COMPLETE_RESULT || !submission.isLatestAccepted) {
      throw new ConflictException('Record Form-45 figures on the current accepted final station result.');
    }
    const assignment = await this.prisma.pollingAgentAssignment.findFirst({
      where: {
        userId: user.id,
        organizationId: user.organizationId,
        contestId: submission.contestId,
        pollingStationId: submission.pollingStationId,
        status: AccountStatus.ACTIVE,
      },
    });
    if (!assignment) throw new ForbiddenException('You are not authorized to record Form-45 figures for this station.');
    const before = submission.voteEntries.map((entry) => entry.votesReceived);
    const candidateTotal = before.reduce((total, votes) => total + votes, 0);
    const check = form45Discrepancy({
      candidateTotal,
      form45ValidVotes: dto.validVotes,
      form45ExcludedVotes: dto.excludedVotes,
      form45VotesPolled: dto.votesPolled,
    });
    const resetVerification = submission.verificationStatus !== VerificationStatus.PENDING_REVIEW;
    await this.prisma.$transaction(async (tx) => {
      await tx.resultSubmission.update({
        where: { id: submission.id },
        data: {
          form45ValidVotes: dto.validVotes,
          form45ExcludedVotes: dto.excludedVotes,
          form45VotesPolled: dto.votesPolled,
          stationDiscrepancy: check.flagged,
          stationDiscrepancyDetail: check.notes.join('\n') || null,
          ...(resetVerification ? { verificationStatus: VerificationStatus.PENDING_REVIEW } : {}),
        },
      });
      if (resetVerification) {
        await this.recordVerificationReset(tx, {
          user,
          submission,
          reason: 'Form-45 figures changed',
          meta,
        });
      }
    });
    const after = await this.prisma.candidateVoteEntry.findMany({
      where: { submissionId: submission.id },
      orderBy: { contestCandidate: { ballotNumber: 'asc' } },
    });
    if (before.join() !== after.map((entry) => entry.votesReceived).join()) {
      throw new ConflictException('Form-45 figures changed vote totals.');
    }
    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        organizationId: user.organizationId,
        action: 'FORM45_FIGURES_RECORDED',
        entityType: 'ResultSubmission',
        entityId: submission.id,
        ipAddress: meta.ip,
        userAgent: meta.ua,
        metadata: {
          contestId: submission.contestId,
          pollingStationId: submission.pollingStationId,
          validVotes: dto.validVotes,
          excludedVotes: dto.excludedVotes,
          votesPolled: dto.votesPolled,
          reportedCandidateVotes: candidateTotal,
          discrepancy: check.flagged,
          notes: check.notes,
          votesUnchanged: true,
        },
      },
    });
    this.publisher.emit(user.organizationId, submission.contestId, 'result.evidence_updated', submission.pollingStationId);
    return {
      submissionId: submission.id,
      votesUnchanged: true,
      discrepancy: check.flagged,
      notes: check.notes,
      evidenceReviewStatus: evidenceReviewLabel({
        evidenceStatus: submission.evidenceStatus,
        verificationStatus: resetVerification ? VerificationStatus.PENDING_REVIEW : submission.verificationStatus,
        form45ValidVotes: dto.validVotes,
        stationDiscrepancy: check.flagged,
      }),
      message: check.flagged
        ? 'The Form-45 figures do not match the reported candidate votes. Both records are kept for comparison.'
        : 'Form-45 figures recorded. They are not verified until a party admin reviews them. Vote counts were not changed.',
    };
  }

  async reviewQueue(user: { role: UserRole; organizationId: string }) {
    if (user.role !== UserRole.PARTY_ADMIN) throw new ForbiddenException('Only a party admin can review submissions.');
    return this.prisma.resultSubmission.findMany({
      where: { organizationId: user.organizationId, isLatestAccepted: true },
      include: receiptInclude,
      orderBy: { submissionTime: 'desc' },
      take: 100,
    });
  }

  async setVerification(
    user: { id: string; role: UserRole; organizationId: string },
    submissionId: string,
    status: VerificationStatus,
    meta: { ip?: string; ua?: string },
    reason?: string,
  ) {
    if (user.role !== UserRole.PARTY_ADMIN) throw new ForbiddenException('Only a party admin can review submissions.');
    if (status === VerificationStatus.PENDING_REVIEW) throw new BadRequestException('Choose verified or disputed.');
    const current = await this.owned(user, submissionId);
    if (current.submittingUserId === user.id) throw new ForbiddenException('You cannot review your own submission.');
    const counting = await this.prisma.stationCountingState.findUnique({
      where: {
        organizationId_contestId_pollingStationId: {
          organizationId: current.organizationId,
          contestId: current.contestId,
          pollingStationId: current.pollingStationId,
        },
      },
      select: { status: true },
    });
    const evidenceCount = await this.prisma.resultEvidence.count({ where: { submissionId: current.id } });
    const block = verificationBlockReason({
      latestFinal: current.reportKind === ResultReportKind.STATION_COMPLETE_RESULT && current.isLatestAccepted,
      countingCompleted: counting?.status === CountingStatus.COMPLETED,
      evidenceCount,
      status: status === VerificationStatus.DISPUTED ? 'DISPUTED' : 'VERIFIED',
      reason,
    });
    if (block) {
      throw block.startsWith('A reason') ? new BadRequestException(block) : new ConflictException(block);
    }
    const previousStatus = current.verificationStatus;
    const beforeVotes = current.voteEntries.map((entry) => entry.votesReceived).join();
    const event = await this.prisma.$transaction(async (tx) => {
      await tx.resultSubmission.update({ where: { id: current.id }, data: { verificationStatus: status } });
      const created = await tx.resultReviewEvent.create({
        data: {
          submissionId: current.id,
          status,
          reason: reason?.trim() || null,
          reviewedByUserId: user.id,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: user.id,
          organizationId: user.organizationId,
          action: status === VerificationStatus.VERIFIED ? 'RESULT_VERIFIED' : 'RESULT_DISPUTED',
          entityType: 'ResultReviewEvent',
          entityId: created.id,
          metadata: {
            contestId: current.contestId,
            pollingStationId: current.pollingStationId,
            submissionId: current.id,
            previousStatus,
            newStatus: status,
            reason: reason?.trim() || null,
          } as Prisma.InputJsonValue,
          ipAddress: meta.ip,
          userAgent: meta.ua,
        },
      });
      return created;
    });
    const afterVotes = (await this.prisma.candidateVoteEntry.findMany({
      where: { submissionId: current.id },
      orderBy: { contestCandidate: { ballotNumber: 'asc' } },
    })).map((entry) => entry.votesReceived).join();
    if (beforeVotes !== afterVotes) throw new ConflictException('Verification changed vote totals.');
    this.publisher.emit(current.organizationId, current.contestId, 'dashboard.refresh_required', current.pollingStationId);
    return {
      message: 'Review recorded without changing submitted numbers.',
      submissionId: current.id,
      previousStatus,
      verificationStatus: status,
      evidenceReviewStatus: evidenceReviewLabel({ ...current, verificationStatus: status }),
      review: event,
    };
  }

  forbidCorrection() {
    throw new ForbiddenException('Submitted result numbers are immutable. Corrections through the application are disabled.');
  }

  async openEvidence(user: any, submissionId: string, evidenceId: string) {
    await this.owned(user, submissionId);
    const evidence = await this.prisma.resultEvidence.findFirst({ where: { id: evidenceId, submissionId } });
    if (!evidence) throw new NotFoundException('Evidence not found.');
    const stream = this.store.open(evidence.fileKey);
    if (!stream) throw new NotFoundException('Evidence file is unavailable.');
    return { stream, mimeType: evidence.mimeType };
  }

  async correct(_user: any, _submissionId: string, _dto: CorrectResultDto, _meta: { ip?: string; ua?: string }) {
    return this.forbidCorrection();
  }

  private assertAgent(user: { role: UserRole; status: AccountStatus; organization?: { status: AccountStatus } | null }) {
    if (user.role !== UserRole.POLLING_AGENT) throw new ForbiddenException('Only a polling agent can submit a result.');
    if (user.status !== AccountStatus.ACTIVE) throw new ForbiddenException('Inactive agents cannot submit results.');
    if (user.organization?.status !== AccountStatus.ACTIVE) throw new ForbiddenException('This organization cannot submit results.');
  }

  private countingLabel(status: CountingStatus) {
    if (status === CountingStatus.COMPLETED) return 'Counting Completed';
    if (status === CountingStatus.IN_PROGRESS) return 'Counting In Progress';
    return 'Not Started';
  }

  private voteCapMessage(reported: number, registered: number) {
    return `Reported votes (${reported}) cannot exceed this polling station's registered voters (${registered}).`;
  }

  private async assertStationVoteCap(
    tx: Prisma.TransactionClient | PrismaService,
    pollingStationId: string,
    reported: number,
  ) {
    const station = await tx.pollingStation.findUniqueOrThrow({
      where: { id: pollingStationId },
      select: { registeredVoters: true },
    });
    if (reported > station.registeredVoters) {
      throw new BadRequestException(this.voteCapMessage(reported, station.registeredVoters));
    }
  }

  private async lockPartyStation(
    tx: Prisma.TransactionClient,
    organizationId: string,
    contestId: string,
    pollingStationId: string,
  ) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`${organizationId}:${contestId}:${pollingStationId}:PARTY`}))`;
  }

  async stationResultDraft(user: any, assignmentId: string) {
    this.assertAgent(user);
    if (!assignmentId) throw new BadRequestException('Select an assignment.');
    const { assignment } = await this.resolvePartyAssignment(user, assignmentId);
    const roster = await this.publication.forAgent(user, assignment.contestId);
    const contestants = this.orderedRoster(roster.contestants);
    const draft = await this.prisma.stationResultDraft.findUnique({
      where: { userId_assignmentId: { userId: user.id, assignmentId: assignment.id } },
    });
    return {
      assignmentId: assignment.id,
      contestId: assignment.contestId,
      pollingStationId: assignment.pollingStationId,
      election: assignment.contest.constituency.election.title,
      constituency: `${assignment.contest.constituency.code} · ${assignment.contest.constituency.name}`,
      pollingStationNumber: assignment.pollingStation.stationNumber,
      pollingStationName: assignment.pollingStation.name,
      agentName: user.fullName,
      rosterVersionId: roster.versionId || null,
      ownContestantId: this.ownContestantId(contestants, assignment.assignedByUser.candidateProfile?.id),
      contestants,
      draft: draft
        ? { entries: draft.entries, updatedAt: draft.updatedAt, rosterVersionId: draft.rosterVersionId }
        : null,
    };
  }

  async saveStationResultDraft(user: any, dto: SaveStationResultDraftDto) {
    this.assertAgent(user);
    const { assignment } = await this.resolvePartyAssignment(user, dto.assignmentId);
    const before = await this.prisma.resultSubmission.count({
      where: { organizationId: user.organizationId, contestId: assignment.contestId, pollingStationId: assignment.pollingStationId },
    });
    const roster = await this.publication.forAgent(user, assignment.contestId);
    const contestants = this.orderedRoster(roster.contestants);
    const entries = this.normalizeStationLines(contestants, dto.entries, true);
    const saved = await this.prisma.stationResultDraft.upsert({
      where: { userId_assignmentId: { userId: user.id, assignmentId: assignment.id } },
      create: {
        organizationId: user.organizationId,
        userId: user.id,
        assignmentId: assignment.id,
        contestId: assignment.contestId,
        pollingStationId: assignment.pollingStationId,
        rosterVersionId: roster.versionId || null,
        entries,
      },
      update: { entries, rosterVersionId: roster.versionId || null },
    });
    const after = await this.prisma.resultSubmission.count({
      where: { organizationId: user.organizationId, contestId: assignment.contestId, pollingStationId: assignment.pollingStationId },
    });
    if (after !== before) throw new ConflictException('Saving a draft must not change accepted results.');
    return {
      saved: true,
      updatedAt: saved.updatedAt,
      rosterVersionId: saved.rosterVersionId,
      entries,
    };
  }

  async previewStationResult(user: any, dto: StationResultCheckDto) {
    this.assertAgent(user);
    const before = await this.prisma.resultSubmission.count({ where: { submittingUserId: user.id } });
    const prepared = await this.prepareStationResult(user, dto);
    const after = await this.prisma.resultSubmission.count({ where: { submittingUserId: user.id } });
    if (after !== before) throw new ConflictException('Preview must not store a result.');
    return {
      stored: false,
      reportingStatuses: ['Draft'],
      officialCertification: false,
      rosterVersionId: prepared.roster.versionId,
      comparison: prepared.comparison,
      discrepancyFlagged: prepared.check.flagged,
      discrepancyNotes: prepared.check.notes,
    };
  }

  async stationResult(user: any, assignmentId: string) {
    this.assertAgent(user);
    if (!assignmentId) throw new BadRequestException('Select an assignment.');
    const { assignment } = await this.resolvePartyAssignment(user, assignmentId);
    const roster = await this.publication.forAgent(user, assignment.contestId);
    const contestants = this.orderedRoster(roster.contestants);
    const ownContestantId = this.ownContestantId(contestants, assignment.assignedByUser.candidateProfile?.id);
    const [finalResult, provisional, draft, counting] = await Promise.all([
      this.prisma.resultSubmission.findFirst({
        where: {
          organizationId: user.organizationId,
          contestId: assignment.contestId,
          pollingStationId: assignment.pollingStationId,
          reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
          isLatestAccepted: true,
        },
        include: receiptInclude,
      }),
      this.prisma.resultSubmission.findFirst({
        where: {
          organizationId: user.organizationId,
          contestId: assignment.contestId,
          pollingStationId: assignment.pollingStationId,
          reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
          isLatestAccepted: true,
        },
        select: { id: true, validBallots: true },
      }),
      this.prisma.stationResultDraft.findUnique({
        where: { userId_assignmentId: { userId: user.id, assignmentId: assignment.id } },
        select: { id: true },
      }),
      this.prisma.stationCountingState.findUnique({
        where: {
          organizationId_contestId_pollingStationId: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
          },
        },
      }),
    ]);
    const reportingStatuses = this.stationReportingStatuses({
      finalResult,
      provisional: Boolean(provisional),
      draft: Boolean(draft),
      counting: counting?.status,
    });
    return {
      reportingStatuses,
      officialCertification: false,
      submissionId: finalResult?.id || null,
      submittingAgentId: finalResult?.submittingUserId || null,
      submittedAt: finalResult?.submissionTime || null,
      rosterVersionId: finalResult?.contestantRosterVersionId || roster.versionId,
      comparison: finalResult ? this.comparisonForRow(finalResult, contestants, ownContestantId) : null,
      discrepancyFlagged: Boolean(finalResult?.stationDiscrepancy),
      discrepancyNotes: finalResult?.stationDiscrepancyDetail ? finalResult.stationDiscrepancyDetail.split('\n') : [],
      form45: finalResult
        ? {
            validVotes: finalResult.form45ValidVotes,
            excludedVotes: finalResult.form45ExcludedVotes,
            votesPolled: finalResult.form45VotesPolled,
          }
        : null,
      provisionalPreserved: Boolean(provisional),
      provisionalVotes: provisional?.validBallots ?? null,
    };
  }

  async confirmStationResult(user: any, dto: ConfirmStationResultDto, meta: { ip?: string; ua?: string }) {
    this.assertAgent(user);
    const existing = await this.prisma.resultSubmission.findUnique({
      where: { idempotencyKey: dto.idempotencyKey },
      include: receiptInclude,
    });
    const prepared = await this.prepareStationResult(user, dto);
    const { assignment, contestants, entries, total, check } = prepared;
    if (existing) {
      if (existing.organizationId !== user.organizationId || !this.sameStationResult(existing, entries, assignment, user.id)) {
        throw new ConflictException('This idempotency key was already used for a different submission.');
      }
      return this.stationReceipt(existing, contestants, prepared.ownContestantId, true);
    }
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        await this.lockPartyStation(tx, user.organizationId, assignment.contestId, assignment.pollingStationId);
        const locked = await tx.resultSubmission.findFirst({
          where: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
            isLatestAccepted: true,
          },
          select: { id: true },
        });
        if (locked) {
          throw new ConflictException('A final station result is already accepted for this station.');
        }
        await this.assertStationVoteCap(tx, assignment.pollingStationId, total);
        const rosterVersionId = await this.publication.stampNewSubmission(
          tx,
          user.id,
          user.organizationId,
          assignment.contestId,
        );
        if (rosterVersionId !== dto.rosterVersionId) {
          throw new BadRequestException('The submission must reference the published roster version for this contest.');
        }
        const row = await tx.resultSubmission.create({
          data: {
            organizationId: user.organizationId,
            contestId: assignment.contestId,
            pollingStationId: assignment.pollingStationId,
            submittingUserId: user.id,
            contestantRosterVersionId: rosterVersionId,
            version: 1,
            isLatestAccepted: true,
            reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
            voteEventKind: VoteEventKind.INITIAL,
            numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED,
            evidenceStatus: EvidenceStatus.EVIDENCE_PENDING,
            verificationStatus: VerificationStatus.PENDING_REVIEW,
            totalBallotsCast: total,
            validBallots: total,
            rejectedBallots: 0,
            form45ValidVotes: dto.form45ValidVotes ?? null,
            form45ExcludedVotes: dto.form45ExcludedVotes ?? null,
            form45VotesPolled: dto.form45VotesPolled ?? null,
            stationDiscrepancy: check.flagged,
            stationDiscrepancyDetail: check.notes.length ? check.notes.join('\n') : null,
            idempotencyKey: dto.idempotencyKey,
            voteEntries: {
              create: entries.map((entry) => ({
                contestCandidateId: entry.contestantId,
                votesReceived: entry.votes as number,
              })),
            },
          },
          include: receiptInclude,
        });
        await tx.stationResultDraft.deleteMany({
          where: { userId: user.id, assignmentId: assignment.id },
        });
        const counting = await tx.stationCountingState.findUnique({
          where: {
            organizationId_contestId_pollingStationId: {
              organizationId: user.organizationId,
              contestId: assignment.contestId,
              pollingStationId: assignment.pollingStationId,
            },
          },
        });
        if (counting?.status !== CountingStatus.COMPLETED) {
          const now = new Date();
          if (counting) {
            await tx.stationCountingState.update({
              where: { id: counting.id },
              data: {
                status: CountingStatus.COMPLETED,
                completedAt: now,
                completedByUserId: user.id,
                completedSubmissionId: row.id,
                completedVersion: row.version,
              },
            });
          } else {
            await tx.stationCountingState.create({
              data: {
                organizationId: user.organizationId,
                contestId: assignment.contestId,
                pollingStationId: assignment.pollingStationId,
                status: CountingStatus.COMPLETED,
                completedAt: now,
                completedByUserId: user.id,
                completedSubmissionId: row.id,
                completedVersion: row.version,
              },
            });
          }
        }
        await tx.auditLog.create({
          data: {
            userId: user.id,
            organizationId: user.organizationId,
            action: 'STATION_COMPLETE_RESULT_ACCEPTED',
            entityType: 'ResultSubmission',
            entityId: row.id,
            ipAddress: meta.ip,
            userAgent: meta.ua,
            metadata: {
              reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
              assignmentId: assignment.id,
              contestId: assignment.contestId,
              pollingStationId: assignment.pollingStationId,
              rosterVersionId,
              contestantCount: entries.length,
              validBallots: total,
              discrepancyFlagged: check.flagged,
              officialCertification: false,
            },
          },
        });
        return row;
      });
      this.publisher.emit(user.organizationId, assignment.contestId, 'result.accepted', assignment.pollingStationId);
      return this.stationReceipt(created, contestants, prepared.ownContestantId, false);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const again = await this.prisma.resultSubmission.findUnique({
          where: { idempotencyKey: dto.idempotencyKey },
          include: receiptInclude,
        });
        if (again && again.organizationId === user.organizationId && this.sameStationResult(again, entries, assignment, user.id)) {
          return this.stationReceipt(again, contestants, prepared.ownContestantId, true);
        }
        throw new ConflictException('A final station result is already accepted for this station.');
      }
      throw error;
    }
  }

  private async prepareStationResult(user: any, dto: StationResultCheckDto) {
    const { assignment } = await this.resolvePartyAssignment(user, dto.assignmentId);
    const roster = await this.publication.forAgent(user, assignment.contestId);
    if (!dto.rosterVersionId || dto.rosterVersionId !== roster.versionId) {
      throw new BadRequestException('The submission must reference the published roster version for this contest.');
    }
    const contestants = this.orderedRoster(roster.contestants);
    const entries = this.normalizeStationLines(contestants, dto.entries, false);
    const total = entries.reduce((sum, entry) => sum + (entry.votes as number), 0);
    if (!Number.isSafeInteger(total)) throw new BadRequestException('Vote totals are too large to store safely.');
    const check = form45Discrepancy({
      candidateTotal: total,
      form45ValidVotes: dto.form45ValidVotes,
      form45ExcludedVotes: dto.form45ExcludedVotes,
      form45VotesPolled: dto.form45VotesPolled,
    });
    const ownContestantId = this.ownContestantId(contestants, assignment.assignedByUser.candidateProfile?.id);
    const comparison = stationComparison({
      lines: entries.map((entry) => {
        const contestant = contestants.find((row) => row.id === entry.contestantId);
        return {
          contestantId: entry.contestantId,
          votes: entry.votes as number,
          displayName: contestant?.displayName || null,
          affiliation: contestant?.affiliation || null,
        };
      }),
      ownContestantId,
      rosterIds: contestants.map((row) => row.id),
    });
    return { assignment, roster, contestants, entries, total, check, comparison, ownContestantId };
  }

  private orderedRoster(snapshot: unknown) {
    const rows = Array.isArray(snapshot) ? (snapshot as RosterContestant[]) : [];
    return [...rows].sort((left, right) => (left.ballotNumber ?? Number.MAX_SAFE_INTEGER) - (right.ballotNumber ?? Number.MAX_SAFE_INTEGER));
  }

  private ownContestantId(contestants: RosterContestant[], profileId?: string | null) {
    const linked = profileId ? contestants.find((row) => row.candidateProfileId === profileId) : undefined;
    if (linked) return linked.id;
    const own = contestants.filter((row) => row.affiliation === 'OWN_PARTY');
    return own.length === 1 ? own[0].id : null;
  }

  private normalizeStationLines(
    contestants: RosterContestant[],
    entries: { contestantId: string; votes?: number | null }[],
    allowBlank: boolean,
  ) {
    const ids = entries.map((entry) => entry.contestantId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Duplicate contestant rows are not allowed.');
    const known = new Map(contestants.map((row) => [row.id, row]));
    for (const entry of entries) {
      if (!known.has(entry.contestantId)) throw new BadRequestException('A contestant is not on the published roster.');
      if (entry.votes === null || entry.votes === undefined) {
        if (!allowBlank) throw new BadRequestException('Enter a vote count for every contestant. Blank is not zero.');
        continue;
      }
      if (!Number.isInteger(entry.votes) || entry.votes < 0 || entry.votes > 100_000_000) {
        throw new BadRequestException('Vote counts must be non-negative whole numbers.');
      }
    }
    if (!allowBlank && contestants.some((row) => !ids.includes(row.id))) {
      throw new BadRequestException('Enter a vote count for every contestant. Blank is not zero.');
    }
    return contestants.map((row) => {
      const entry = entries.find((item) => item.contestantId === row.id);
      return { contestantId: row.id, votes: entry?.votes ?? null };
    });
  }

  private sameStationResult(
    row: { reportKind: ResultReportKind; submittingUserId: string; contestId: string; pollingStationId: string; voteEntries: { contestCandidateId: string; votesReceived: number }[] },
    entries: { contestantId: string; votes: number | null }[],
    assignment: { contestId: string; pollingStationId: string },
    userId: string,
  ) {
    if (row.reportKind !== ResultReportKind.STATION_COMPLETE_RESULT) return false;
    if (row.submittingUserId !== userId) return false;
    if (row.contestId !== assignment.contestId || row.pollingStationId !== assignment.pollingStationId) return false;
    const left = [...row.voteEntries].sort((a, b) => a.contestCandidateId.localeCompare(b.contestCandidateId));
    const right = entries
      .filter((entry) => entry.votes !== null)
      .sort((a, b) => a.contestantId.localeCompare(b.contestantId));
    return left.length === right.length && left.every((entry, index) => entry.contestCandidateId === right[index].contestantId && entry.votesReceived === right[index].votes);
  }

  private comparisonForRow(row: { voteEntries: { contestCandidateId: string; votesReceived: number }[] }, contestants: RosterContestant[], ownContestantId: string | null) {
    const byId = new Map(contestants.map((contestant) => [contestant.id, contestant]));
    return stationComparison({
      lines: row.voteEntries.map((entry) => ({
        contestantId: entry.contestCandidateId,
        votes: entry.votesReceived,
        displayName: byId.get(entry.contestCandidateId)?.displayName || null,
        affiliation: byId.get(entry.contestCandidateId)?.affiliation || null,
      })),
      ownContestantId,
      rosterIds: contestants.map((contestant) => contestant.id),
    });
  }

  private stationReportingStatuses(input: {
    finalResult: { evidenceStatus?: EvidenceStatus; evidenceFiles?: { id: string }[]; stationDiscrepancy?: boolean | null } | null;
    provisional: boolean;
    draft: boolean;
    counting?: CountingStatus | null;
  }) {
    if (input.finalResult) {
      const evidenceAttached =
        input.finalResult.evidenceStatus === EvidenceStatus.EVIDENCE_ATTACHED || Boolean(input.finalResult.evidenceFiles?.length);
      return [
        'Final Station Count Submitted',
        evidenceAttached ? 'Evidence Attached' : 'Evidence Pending',
        ...(input.finalResult.stationDiscrepancy ? ['Discrepancy Flagged'] : []),
      ];
    }
    if (input.provisional || input.counting === CountingStatus.IN_PROGRESS || input.counting === CountingStatus.COMPLETED) {
      return ['Provisional / Counting in Progress'];
    }
    return ['Draft'];
  }

  private stationReceipt(row: any, contestants: RosterContestant[], ownContestantId: string | null, replayed: boolean) {
    const comparison = this.comparisonForRow(row, contestants, ownContestantId);
    return {
      ...this.receipt(row, replayed),
      reportKind: row.reportKind,
      contestantRosterVersionId: row.contestantRosterVersionId,
      submittingUserId: row.submittingUserId,
      contestantCount: comparison.shares.length,
      totalValidCandidateVotes: comparison.totalValidCandidateVotes,
      lines: comparison.shares,
      comparison,
      reportingStatuses: this.stationReportingStatuses({
        finalResult: row,
        provisional: false,
        draft: false,
      }),
      discrepancyFlagged: Boolean(row.stationDiscrepancy),
      discrepancyNotes: row.stationDiscrepancyDetail ? String(row.stationDiscrepancyDetail).split('\n') : [],
      officialCertification: false,
    };
  }

  private async assertProvisionalAdditionsOpen(
    tx: Prisma.TransactionClient,
    organizationId: string,
    contestId: string,
    pollingStationId: string,
  ) {
    await this.assertCountingOpen(tx, organizationId, contestId, pollingStationId);
    const finalResult = await tx.resultSubmission.findFirst({
      where: {
        organizationId,
        contestId,
        pollingStationId,
        reportKind: ResultReportKind.STATION_COMPLETE_RESULT,
        isLatestAccepted: true,
      },
      select: { id: true },
    });
    if (finalResult) {
      throw new ConflictException('A final station result is accepted. Provisional vote additions are locked.');
    }
  }

  private async assertCountingOpen(
    tx: Prisma.TransactionClient,
    organizationId: string,
    contestId: string,
    pollingStationId: string,
  ) {
    const row = await tx.stationCountingState.findUnique({
      where: {
        organizationId_contestId_pollingStationId: { organizationId, contestId, pollingStationId },
      },
    });
    if (row?.status === CountingStatus.COMPLETED) {
      throw new ConflictException(COUNTING_LOCKED);
    }
  }

  private async ensureCountingInProgress(
    tx: Prisma.TransactionClient,
    organizationId: string,
    contestId: string,
    pollingStationId: string,
  ) {
    const existing = await tx.stationCountingState.findUnique({
      where: {
        organizationId_contestId_pollingStationId: { organizationId, contestId, pollingStationId },
      },
    });
    if (existing?.status === CountingStatus.COMPLETED) {
      throw new ConflictException(COUNTING_LOCKED);
    }
    if (existing) {
      if (existing.status !== CountingStatus.IN_PROGRESS) {
        await tx.stationCountingState.update({
          where: { id: existing.id },
          data: { status: CountingStatus.IN_PROGRESS },
        });
      }
      return;
    }
    await tx.stationCountingState.create({
      data: { organizationId, contestId, pollingStationId, status: CountingStatus.IN_PROGRESS },
    });
  }

  private async resolvePartyStation(user: any, stationId?: string, contestId?: string) {
    if (!stationId || !contestId) {
      throw new BadRequestException('stationId and contestId are required.');
    }
    const assignment = await this.prisma.pollingAgentAssignment.findFirst({
      where: {
        userId: user.id,
        organizationId: user.organizationId,
        pollingStationId: stationId,
        contestId,
        status: AccountStatus.ACTIVE,
      },
    });
    if (!assignment) throw new ForbiddenException('You are not assigned to this station and contest.');
    return this.resolvePartyAssignment(user, assignment.id);
  }

  private assertOpenForResults(status: ElectionStatus) {
    if (status === ElectionStatus.SCHEDULED || status === ElectionStatus.POLLING_ACTIVE) return;
    if (status === ElectionStatus.DRAFT) {
      throw new BadRequestException('This election is still a draft.');
    }
    throw new BadRequestException('This election is closed.');
  }

  private async assertEligible(user: any, dto: SubmitResultDto, correction = false) {
    if (!correction) this.assertAgent(user);
    if (user.organization?.status !== AccountStatus.ACTIVE) {
      throw new ForbiddenException('This organization cannot submit results.');
    }
    if (user.role === UserRole.POLLING_AGENT) {
      const assignment = await this.prisma.pollingAgentAssignment.findFirst({
        where: {
          userId: user.id,
          organizationId: user.organizationId,
          pollingStationId: dto.pollingStationId,
          contestId: dto.contestId,
          status: AccountStatus.ACTIVE,
        },
      });
      if (!assignment) throw new ForbiddenException('You are not assigned to this station and contest.');
    }
    const link = await this.prisma.stationContestLink.findUnique({
      where: { pollingStationId_contestId: { pollingStationId: dto.pollingStationId, contestId: dto.contestId } },
      include: {
        pollingStation: true,
        contest: { include: { constituency: { include: { election: true } }, candidates: true } },
      },
    });
    if (!link || link.pollingStation.constituencyId !== link.contest.constituencyId) {
      throw new BadRequestException('This station is not part of the selected contest.');
    }
    this.assertOpenForResults(link.contest.constituency.election.status);
    const ids = dto.votes.map((vote) => vote.contestCandidateId);
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Each candidate may be entered once.');
    const expected = new Set(link.contest.candidates.map((candidate) => candidate.id));
    if (ids.length !== expected.size || ids.some((id) => !expected.has(id))) {
      throw new BadRequestException('Enter a vote count for every candidate on the ballot. Missing values are not zero.');
    }
    const sum = dto.votes.reduce((total, vote) => total + vote.votesReceived, 0);
    if (sum !== dto.validBallots) {
      throw new BadRequestException('The sum of candidate votes must equal the valid ballot count.');
    }
    if (dto.validBallots + dto.rejectedBallots !== dto.totalBallotsCast) {
      throw new BadRequestException('Total ballots cast must equal valid ballots plus rejected ballots.');
    }
  }

  private samePayload(row: { totalBallotsCast: number; validBallots: number; rejectedBallots: number; pollingStationId: string; contestId: string; voteEntries: { contestCandidateId: string; votesReceived: number }[] }, dto: SubmitResultDto) {
    if (
      row.totalBallotsCast !== dto.totalBallotsCast ||
      row.validBallots !== dto.validBallots ||
      row.rejectedBallots !== dto.rejectedBallots ||
      row.pollingStationId !== dto.pollingStationId ||
      row.contestId !== dto.contestId
    ) {
      return false;
    }
    const left = [...row.voteEntries].sort((a, b) => a.contestCandidateId.localeCompare(b.contestCandidateId));
    const right = [...dto.votes].sort((a, b) => a.contestCandidateId.localeCompare(b.contestCandidateId));
    return left.length === right.length && left.every((entry, index) => entry.contestCandidateId === right[index].contestCandidateId && entry.votesReceived === right[index].votesReceived);
  }

  private async resolvePartyAssignment(user: any, assignmentId: string) {
    const cacheKey = `${user.id}:${user.organizationId}:${assignmentId}`;
    const cached = this.assignmentCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) return cached.value;
    const value = await this.loadPartyAssignment(user, assignmentId);
    this.assignmentCache.set(cacheKey, { expires: Date.now() + ResultsService.ASSIGNMENT_CACHE_MS, value });
    return value;
  }

  private async loadPartyAssignment(user: any, assignmentId: string) {
    const assignment = await this.prisma.pollingAgentAssignment.findFirst({
      where: {
        id: assignmentId,
        userId: user.id,
        organizationId: user.organizationId,
        status: AccountStatus.ACTIVE,
      },
      include: {
        pollingStation: true,
        assignedByUser: { include: { candidateProfile: true } },
        contest: { include: { constituency: { include: { election: true } }, candidates: true } },
      },
    });
    if (!assignment) throw new ForbiddenException('You are not authorized to submit for this assignment or station.');
    const assignedByProfileId = assignment.assignedByUser.candidateProfile?.id;
    const contestCandidate =
      (assignedByProfileId
        ? assignment.contest.candidates.find((row) => row.candidateProfileId === assignedByProfileId)
        : undefined) ||
      (await this.prisma.contestCandidate.findFirst({
        where: { contestId: assignment.contestId, candidateProfile: { organizationId: user.organizationId } },
        orderBy: { ballotNumber: 'asc' },
      }));
    if (!contestCandidate) {
      throw new ForbiddenException('No candidate for your party is assigned to this contest.');
    }
    const link = await this.prisma.stationContestLink.findUnique({
      where: {
        pollingStationId_contestId: {
          pollingStationId: assignment.pollingStationId,
          contestId: assignment.contestId,
        },
      },
    });
    if (!link || assignment.pollingStation.constituencyId !== assignment.contest.constituencyId) {
      throw new BadRequestException('This station is not part of the assigned contest.');
    }
    this.assertOpenForResults(assignment.contest.constituency.election.status);
    return { assignment, contestCandidate };
  }

  private normalizeAdditions(additions: { contestantId: string; votesAdded: number }[]) {
    if (!additions?.length) {
      throw new BadRequestException('Enter new votes for at least one contestant. A blank form is not a submission.');
    }
    const seen = new Set<string>();
    const lines: { contestantId: string; votesAdded: number }[] = [];
    for (const line of additions) {
      if (seen.has(line.contestantId)) throw new BadRequestException('Duplicate contestant rows are not allowed.');
      seen.add(line.contestantId);
      if (!Number.isInteger(line.votesAdded) || line.votesAdded < 0 || line.votesAdded > 100_000_000) {
        throw new BadRequestException('New votes must be a non-negative whole number. Zero adds nothing and does not reset the total.');
      }
      lines.push({ contestantId: line.contestantId, votesAdded: line.votesAdded });
    }
    return lines;
  }

  private async storedAdditionLines(submissionId: string, tx: Prisma.TransactionClient | PrismaService = this.prisma) {
    const audit = await tx.auditLog.findFirst({
      where: { entityId: submissionId, action: 'PARTY_REPORTED_CONTESTANT_ADDITIONS' },
      orderBy: { createdAt: 'desc' },
    });
    const lines = (audit?.metadata as { lines?: { contestantId?: string; votesAdded?: number; added?: number }[] } | null)?.lines;
    if (!Array.isArray(lines)) return [] as { contestantId: string; votesAdded: number }[];
    return lines
      .filter((line) => line.contestantId)
      .map((line) => ({ contestantId: line.contestantId as string, votesAdded: Number(line.votesAdded ?? line.added ?? 0) }));
  }

  private sameAdditionPayload(
    row: { reportKind: ResultReportKind; pollingStationId: string; contestId: string; submittingUserId: string },
    additions: { contestantId: string; votesAdded: number }[],
    stored: { contestantId: string; votesAdded: number }[],
    assignment: { pollingStationId: string; contestId: string },
    userId: string,
  ) {
    if (row.reportKind !== ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES) return false;
    if (row.submittingUserId !== userId) return false;
    if (row.pollingStationId !== assignment.pollingStationId || row.contestId !== assignment.contestId) return false;
    const left = [...stored].sort((a, b) => a.contestantId.localeCompare(b.contestantId));
    const right = [...additions].sort((a, b) => a.contestantId.localeCompare(b.contestantId));
    return left.length === right.length && left.every((line, index) => line.contestantId === right[index].contestantId && line.votesAdded === right[index].votesAdded);
  }

  private samePartyIncrementPayload(
    row: {
      reportKind: ResultReportKind;
      voteEventKind?: VoteEventKind;
      incrementAmount?: number | null;
      pollingStationId: string;
      contestId: string;
      submittingUserId: string;
    },
    votesAdded: number,
    assignment: { pollingStationId: string; contestId: string },
    userId: string,
  ) {
    if (row.reportKind !== ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES) return false;
    if (row.voteEventKind !== VoteEventKind.INCREMENT) return false;
    if (row.submittingUserId !== userId) return false;
    if (row.pollingStationId !== assignment.pollingStationId || row.contestId !== assignment.contestId) return false;
    if (row.incrementAmount !== votesAdded) return false;
    return true;
  }

  private samePartyCandidatePayload(
    row: {
      reportKind: ResultReportKind;
      validBallots: number;
      pollingStationId: string;
      contestId: string;
      submittingUserId: string;
      voteEntries: { votesReceived: number }[];
    },
    votesReceived: number,
    assignment: { pollingStationId: string; contestId: string },
    userId: string,
  ) {
    if (row.reportKind !== ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES) return false;
    if (row.submittingUserId !== userId) return false;
    if (row.pollingStationId !== assignment.pollingStationId || row.contestId !== assignment.contestId) return false;
    if (row.validBallots !== votesReceived) return false;
    if (row.voteEntries.length !== 1 || row.voteEntries[0].votesReceived !== votesReceived) return false;
    return true;
  }

  private receipt(row: any, replayed: boolean) {
    return {
      receipt: row.id,
      replayed,
      label: 'Internal provisional result',
      id: row.id,
      reportKind: row.reportKind,
      contestId: row.contestId,
      pollingStationId: row.pollingStationId,
      organizationId: row.organizationId,
      version: row.version,
      numericalStatus: row.numericalStatus,
      evidenceStatus: row.evidenceStatus,
      verificationStatus: row.verificationStatus,
      submissionTime: row.submissionTime,
      totalBallotsCast: row.totalBallotsCast,
      validBallots: row.validBallots,
      rejectedBallots: row.rejectedBallots,
      pollingStation: row.pollingStation,
      contest: row.contest,
      voteEntries: row.voteEntries,
      evidenceFiles: row.evidenceFiles || [],
      submittingUser: row.submittingUser,
      isLatestAccepted: row.isLatestAccepted,
      voteEventKind: row.voteEventKind,
      incrementAmount: row.incrementAmount,
      previousTotal: row.previousTotal,
    };
  }

  private matchesImageSignature(buffer: Buffer, extension: string) {
    if (!buffer?.length || buffer.length < 12) return false;
    if (extension === '.jpg') return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    if (extension === '.png') return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
    if (extension === '.webp') {
      return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
    }
    return false;
  }

  private async recordVerificationReset(
    tx: Prisma.TransactionClient,
    input: {
      user: { id: string; organizationId: string };
      submission: { id: string; contestId: string; pollingStationId: string; verificationStatus: VerificationStatus };
      reason: string;
      meta?: { ip?: string; ua?: string };
    },
  ) {
    const created = await tx.resultReviewEvent.create({
      data: {
        submissionId: input.submission.id,
        status: VerificationStatus.PENDING_REVIEW,
        reason: input.reason,
        reviewedByUserId: input.user.id,
      },
    });
    await tx.auditLog.create({
      data: {
        userId: input.user.id,
        organizationId: input.user.organizationId,
        action: 'RESULT_VERIFICATION_RESET',
        entityType: 'ResultReviewEvent',
        entityId: created.id,
        ipAddress: input.meta?.ip,
        userAgent: input.meta?.ua,
        metadata: {
          contestId: input.submission.contestId,
          pollingStationId: input.submission.pollingStationId,
          submissionId: input.submission.id,
          previousStatus: input.submission.verificationStatus,
          newStatus: VerificationStatus.PENDING_REVIEW,
          reason: input.reason,
        },
      },
    });
  }

  private async owned(
    user: {
      id: string;
      role: UserRole;
      organizationId: string;
      candidateProfile?: { assignedContestId?: string | null } | null;
    },
    submissionId: string,
  ) {
    const row = await this.prisma.resultSubmission.findUnique({
      where: { id: submissionId },
      include: { voteEntries: { orderBy: { contestCandidate: { ballotNumber: 'asc' } } } },
    });
    if (!row || row.organizationId !== user.organizationId) throw new NotFoundException('Submission not found.');
    if (user.role === UserRole.POLLING_AGENT && row.submittingUserId !== user.id) {
      throw new NotFoundException('Submission not found.');
    }
    if (user.role === UserRole.CANDIDATE) {
      await assertRegisteredContest(this.prisma, user, row.contestId);
      return row;
    }
    if (user.role !== UserRole.POLLING_AGENT && user.role !== UserRole.PARTY_ADMIN) {
      throw new ForbiddenException('You cannot access this submission.');
    }
    return row;
  }
}
