import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { ApproveCandidateDto, RejectCandidateDto } from './dto/party.dto';
import { AccountStatus, RegistrationStatus, UserRole } from '@prisma/client';

@Injectable()
export class PartyService {
  constructor(private prisma: PrismaService) {}

  async getPendingCandidates(organizationId: string) {
    return this.prisma.candidateRegistrationRequest.findMany({
      where: {
        organizationId,
        status: RegistrationStatus.SUBMITTED,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getAllCandidates(organizationId: string) {
    return this.prisma.candidateProfile.findMany({
      where: { organizationId },
      include: {
        user: {
          select: { id: true, email: true, phone: true, fullName: true, status: true },
        },
        assignedContest: {
          include: { constituency: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async approveCandidate(requestId: string, dto: ApproveCandidateDto, partyAdminId: string, organizationId: string) {
    const request = await this.prisma.candidateRegistrationRequest.findUnique({
      where: { id: requestId },
    });

    if (!request) {
      throw new NotFoundException('Registration request not found.');
    }

    // Multi-tenant check: ensure this candidate requested THIS party
    if (request.organizationId !== organizationId) {
      throw new ForbiddenException("Cannot approve candidate requests belonging to another political party.");
    }

    if (request.status !== RegistrationStatus.SUBMITTED) {
      throw new BadRequestException(`Request cannot be approved: current status is '${request.status}'.`);
    }

    // Verify contest exists
    const contest = await this.prisma.electionContest.findUnique({
      where: { id: dto.contestId },
      include: { constituency: true },
    });
    if (!contest) {
      throw new BadRequestException('Specified election contest does not exist.');
    }

    // Atomic transaction: create User, create CandidateProfile, update request status, record ContestCandidate
    return await this.prisma.$transaction(async (tx) => {
      // 1. Create User in ACTIVE status with CANDIDATE role
      const user = await tx.user.create({
        data: {
          email: request.email,
          phone: request.phone,
          fullName: request.fullName,
          passwordHash: request.passwordHash,
          role: UserRole.CANDIDATE,
          status: AccountStatus.ACTIVE,
          organizationId: organizationId,
        },
      });

      // 2. Create CandidateProfile
      const candidateProfile = await tx.candidateProfile.create({
        data: {
          userId: user.id,
          organizationId: organizationId,
          assignedContestId: contest.id,
          electoralSymbol: dto.electoralSymbol || request.electoralSymbol || null,
        },
      });

      // 3. Register as participating ContestCandidate for results tallying
      const nextBallotNumber =
        (await tx.contestCandidate.count({ where: { contestId: contest.id } })) + 1;

      const party = await tx.organization.findUnique({ where: { id: organizationId } });

      await tx.contestCandidate.create({
        data: {
          contestId: contest.id,
          candidateProfileId: candidateProfile.id,
          candidateName: user.fullName,
          partyName: party?.name || 'Authorized Party',
          partySymbol: candidateProfile.electoralSymbol || party?.officialSymbol || 'Party Symbol',
          ballotNumber: nextBallotNumber,
        },
      });

      // 4. Update request status to APPROVED
      await tx.candidateRegistrationRequest.update({
        where: { id: request.id },
        data: {
          status: RegistrationStatus.APPROVED,
          reviewedByUserId: partyAdminId,
          approvedContestId: contest.id,
          createdUserId: user.id,
        },
      });

      // 5. Audit Log
      await tx.auditLog.create({
        data: {
          userId: partyAdminId,
          action: 'CANDIDATE_REQUEST_APPROVED',
          entityType: 'CandidateProfile',
          entityId: candidateProfile.id,
          metadata: {
            candidateUserId: user.id,
            contestId: contest.id,
            constituencyCode: contest.constituency.code,
          },
        },
      });

      return {
        message: 'Candidate request approved. Candidate account is now ACTIVE.',
        candidate: {
          id: candidateProfile.id,
          userId: user.id,
          fullName: user.fullName,
          email: user.email,
          contest: contest.contestTitle,
          constituency: contest.constituency.code,
        },
      };
    });
  }

  async rejectCandidate(requestId: string, dto: RejectCandidateDto, partyAdminId: string, organizationId: string) {
    const request = await this.prisma.candidateRegistrationRequest.findUnique({
      where: { id: requestId },
    });

    if (!request) {
      throw new NotFoundException('Registration request not found.');
    }

    if (request.organizationId !== organizationId) {
      throw new ForbiddenException("Cannot reject candidate requests belonging to another political party.");
    }

    if (request.status !== RegistrationStatus.SUBMITTED) {
      throw new BadRequestException(`Request cannot be rejected: current status is '${request.status}'.`);
    }

    const updated = await this.prisma.candidateRegistrationRequest.update({
      where: { id: request.id },
      data: {
        status: RegistrationStatus.REJECTED,
        reviewedByUserId: partyAdminId,
        rejectionReason: dto.rejectionReason,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: partyAdminId,
        action: 'CANDIDATE_REQUEST_REJECTED',
        entityType: 'CandidateRegistrationRequest',
        entityId: request.id,
        metadata: {
          rejectionReason: dto.rejectionReason,
        },
      },
    });

    return {
      message: 'Candidate request rejected.',
      request: updated,
    };
  }

  async getPartyOverview(organizationId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: organizationId },
      include: {
        _count: {
          select: {
            candidates: true,
            agentAssignments: true,
            resultSubmissions: true,
          },
        },
      },
    });

    const pendingRequestsCount = await this.prisma.candidateRegistrationRequest.count({
      where: {
        organizationId,
        status: RegistrationStatus.SUBMITTED,
      },
    });

    return {
      organization: org,
      metrics: {
        candidatesCount: org?._count.candidates || 0,
        agentsCount: org?._count.agentAssignments || 0,
        pendingCandidateRequests: pendingRequestsCount,
        submissionsCount: org?._count.resultSubmissions || 0,
      },
    };
  }
}
