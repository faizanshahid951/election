import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AccountStatus,
  ElectionStatus,
  EvidenceStatus,
  NumericalStatus,
  Prisma,
  UserRole,
  VerificationStatus,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CorrectResultDto, SubmitResultDto } from './results.dto';
import { EvidenceStore } from './evidence-store';
import { ResultsPublisher } from './results.publisher';

const receiptInclude = {
  voteEntries: { orderBy: { contestCandidate: { ballotNumber: 'asc' as const } }, include: { contestCandidate: true } },
  evidenceFiles: true,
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
  constructor(
    private prisma: PrismaService,
    private store: EvidenceStore,
    private publisher: ResultsPublisher,
  ) {}

  async assignments(user: { id: string; organizationId: string }) {
    return this.prisma.pollingAgentAssignment.findMany({
      where: { userId: user.id, organizationId: user.organizationId, status: AccountStatus.ACTIVE },
      include: {
        pollingStation: true,
        contest: {
          include: {
            constituency: { include: { election: true } },
            candidates: { orderBy: { ballotNumber: 'asc' } },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });
  }

  async ballot(user: { id: string; organizationId: string }, contestId: string) {
    const assigned = await this.prisma.pollingAgentAssignment.findFirst({
      where: { userId: user.id, organizationId: user.organizationId, contestId, status: AccountStatus.ACTIVE },
    });
    if (!assigned) throw new ForbiddenException('You are not assigned to this contest.');
    return this.prisma.contestCandidate.findMany({
      where: { contestId },
      orderBy: { ballotNumber: 'asc' },
    });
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
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM "ResultSubmission"
          WHERE "organizationId" = ${user.organizationId}
            AND "contestId" = ${dto.contestId}
            AND "pollingStationId" = ${dto.pollingStationId}
            AND "isLatestAccepted" = true
          FOR UPDATE
        `;
        if (locked.length) {
          throw new ConflictException('An accepted result already exists. Submit a correction instead of a new result.');
        }
        const row = await tx.resultSubmission.create({
          data: {
            organizationId: user.organizationId,
            contestId: dto.contestId,
            pollingStationId: dto.pollingStationId,
            submittingUserId: user.id,
            version: 1,
            isLatestAccepted: true,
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

  async mine(user: { id: string; role: UserRole; organizationId: string }) {
    return this.prisma.resultSubmission.findMany({
      where: {
        organizationId: user.organizationId,
        ...(user.role === UserRole.POLLING_AGENT ? { submittingUserId: user.id } : {}),
      },
      include: receiptInclude,
      orderBy: { submissionTime: 'desc' },
    });
  }

  async one(user: { id: string; role: UserRole; organizationId: string }, id: string) {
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
    if (user.role !== UserRole.POLLING_AGENT && user.role !== UserRole.PARTY_ADMIN) {
      throw new ForbiddenException('You cannot view this submission.');
    }
    return { ...row, label: 'Internal provisional result' };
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
    const submission = await this.owned(user, submissionId);
    const before = submission.voteEntries.map((entry) => entry.votesReceived);
    const fileKey = await this.store.save(file.buffer, extension);
    const saved = await this.prisma.$transaction(async (tx) => {
      const evidence = await tx.resultEvidence.create({
        data: {
          submissionId,
          fileKey,
          mimeType: file.mimetype,
          fileSize: file.size,
          evidenceType: 'FORM_45',
          uploadedByUserId: user.id,
        },
      });
      await tx.resultSubmission.update({
        where: { id: submissionId },
        data: { evidenceStatus: EvidenceStatus.EVIDENCE_ATTACHED, evidenceAttachedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          userId: user.id,
          organizationId: user.organizationId,
          action: 'EVIDENCE_ATTACHED',
          entityType: 'ResultEvidence',
          entityId: evidence.id,
          ipAddress: meta?.ip,
          userAgent: meta?.ua,
          metadata: { submissionId },
        },
      });
      return evidence;
    });
    this.publisher.emit(submission.organizationId, submission.contestId, 'result.evidence_updated', submission.pollingStationId);
    const after = await this.prisma.candidateVoteEntry.findMany({
      where: { submissionId },
      orderBy: { contestCandidate: { ballotNumber: 'asc' } },
    });
    if (before.join() !== after.map((entry) => entry.votesReceived).join()) {
      throw new ConflictException('Evidence upload changed vote totals.');
    }
    return saved;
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
  ) {
    if (user.role !== UserRole.PARTY_ADMIN) throw new ForbiddenException('Only a party admin can review submissions.');
    if (status === VerificationStatus.PENDING_REVIEW) throw new BadRequestException('Choose verified or disputed.');
    const current = await this.owned(user, submissionId);
    if (!current.isLatestAccepted) throw new ConflictException('Only the current accepted version can be reviewed.');
    if (current.submittingUserId === user.id) throw new ForbiddenException('You cannot review your own submission.');
    const event = await this.prisma.$transaction(async (tx) => {
      const created = await tx.resultReviewEvent.create({
        data: {
          submissionId,
          status,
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
          metadata: { contestId: current.contestId, pollingStationId: current.pollingStationId, submissionId } as Prisma.InputJsonValue,
          ipAddress: meta.ip,
          userAgent: meta.ua,
        },
      });
      return created;
    });
    this.publisher.emit(current.organizationId, current.contestId, 'dashboard.refresh_required', current.pollingStationId);
    return { message: 'Review recorded without changing submitted numbers.', review: event };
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
    if (link.contest.constituency.election.status !== ElectionStatus.POLLING_ACTIVE) {
      throw new BadRequestException('This election is not open for result submission.');
    }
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

  private receipt(row: any, replayed: boolean) {
    return {
      receipt: row.id,
      replayed,
      label: 'Internal provisional result',
      id: row.id,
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
      submittingUser: row.submittingUser,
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

  private async owned(user: { id: string; role: UserRole; organizationId: string }, submissionId: string) {
    const row = await this.prisma.resultSubmission.findUnique({
      where: { id: submissionId },
      include: { voteEntries: { orderBy: { contestCandidate: { ballotNumber: 'asc' } } } },
    });
    if (!row || row.organizationId !== user.organizationId) throw new NotFoundException('Submission not found.');
    if (user.role === UserRole.POLLING_AGENT && row.submittingUserId !== user.id) {
      throw new NotFoundException('Submission not found.');
    }
    if (user.role !== UserRole.POLLING_AGENT && user.role !== UserRole.PARTY_ADMIN) {
      throw new ForbiddenException('You cannot access this submission.');
    }
    return row;
  }
}
