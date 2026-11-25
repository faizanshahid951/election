import { Injectable, ConflictException, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { ApproveCandidateDto, RejectCandidateDto, InviteCandidateDto } from './dto/party.dto';
import { AccountStatus, Prisma, RegistrationStatus, UserRole } from '@prisma/client';

@Injectable()
export class PartyService {
  constructor(private prisma: PrismaService) {}

  async getPendingCandidates(organizationId?: string) {
    const requests = await this.prisma.candidateRegistrationRequest.findMany({
      where: {
        ...(organizationId ? { organizationId } : {}),
        status: { in: [RegistrationStatus.SUBMITTED, RegistrationStatus.UNDER_REVIEW] },
      },
      select: {
        id: true,
        fullName: true,
        email: true,
        phone: true,
        requestedElectionId: true,
        requestedConstituencyCode: true,
        createdAt: true,
        status: true,
        organizationId: true,
        organization: { select: { id: true, name: true, code: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!requests.length) return [];
    const contests = await this.prisma.electionContest.findMany({
      where:{ constituency:{code:{in:requests.map(r=>r.requestedConstituencyCode)},election:{status:{in:['SCHEDULED','POLLING_ACTIVE']}}} },
      select:{id:true,contestTitle:true,constituency:{select:{code:true,electionId:true,election:{select:{isSynthetic:true}}}}},
    });
    return requests.map((r) => ({
      ...r,
      displayStatus: r.status === RegistrationStatus.SUBMITTED ? 'PENDING' : r.status,
      contests: contests
        .filter(
          (c) =>
            c.constituency.code === r.requestedConstituencyCode &&
            (c.constituency.electionId === r.requestedElectionId ||
              (r.requestedElectionId === 'demo-election' && c.constituency.election.isSynthetic)),
        )
        .map((c) => ({ id: c.id, title: c.contestTitle })),
    }));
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

  async approveCandidate(
    requestId: string,
    dto: ApproveCandidateDto,
    reviewerId: string,
    organizationId: string | null,
    options?: { platformAdmin?: boolean },
  ) {
    return this.prisma.$transaction(async tx => {
    const request = await tx.candidateRegistrationRequest.findUnique({
      where: { id: requestId },
    });

    if (!request) {
      throw new NotFoundException('Registration request not found.');
    }

    if (options?.platformAdmin) {
      throw new ForbiddenException('Only a Party Admin of the requested party can approve candidate registrations.');
    }
    const tenantId = organizationId;
    if (!tenantId) {
      throw new ForbiddenException('Organization scope is required to approve this request.');
    }
    if (request.organizationId !== tenantId) {
      throw new ForbiddenException("Cannot approve candidate requests belonging to another political party.");
    }

    if (request.status !== RegistrationStatus.SUBMITTED && request.status !== RegistrationStatus.UNDER_REVIEW) {
      throw new BadRequestException(`Request cannot be approved: current status is '${request.status}'.`);
    }

    const party = await tx.organization.findUnique({ where: { id: tenantId } });
    if (!party || party.status !== AccountStatus.ACTIVE) {
      throw new BadRequestException('The requested political party is not active.');
    }

    const electionFilter: Prisma.ElectionWhereInput =
      request.requestedElectionId === 'demo-election'
        ? { isSynthetic: true, status: { in: ['SCHEDULED', 'POLLING_ACTIVE'] } }
        : { id: request.requestedElectionId, status: { in: ['SCHEDULED', 'POLLING_ACTIVE'] } };

    const matches = await tx.electionContest.findMany({
      where: {
        ...(dto.contestId ? { id: dto.contestId } : {}),
        constituency: {
          code: request.requestedConstituencyCode,
          election: electionFilter,
        },
      },
      include: { constituency: true },
      take: 2,
    });
    if (matches.length !== 1) {
      throw new BadRequestException('The requested constituency must match a single eligible contest.');
    }
    const [contest] = matches;

      const existingUser = await tx.user.findFirst({
        where: { OR: [{ email: request.email }, { phone: request.phone }] },
      });
      if (existingUser) {
        throw new ConflictException('An account with this email or phone number already exists.');
      }

      const conflictingAssignment = await tx.candidateProfile.findFirst({
        where: {
          organizationId: tenantId,
          assignedContestId: contest.id,
          user: { status: AccountStatus.ACTIVE },
        },
      });
      if (conflictingAssignment) {
        throw new ConflictException('This party already has an active candidate assigned to that contest.');
      }

      const canLoginNow = Boolean(request.passwordHash);
      const placeholderHash = request.passwordHash || await argon2.hash(crypto.randomBytes(32).toString('hex'));
      const user = await tx.user.create({
        data: {
          email: request.email,
          phone: request.phone,
          fullName: request.fullName,
          passwordHash: placeholderHash,
          role: UserRole.CANDIDATE,
          status: canLoginNow ? AccountStatus.ACTIVE : AccountStatus.INVITED,
          organizationId: tenantId,
        },
      });
      const rawToken = canLoginNow ? null : crypto.randomBytes(32).toString('hex');
      if (rawToken) {
        await tx.userActivationInvitation.create({
          data: {
            userId: user.id,
            invitationToken: crypto.createHash('sha256').update(rawToken).digest('hex'),
            expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
          },
        });
      }

      // 2. Create CandidateProfile
      const candidateProfile = await tx.candidateProfile.create({
        data: {
          userId: user.id,
          organizationId: tenantId,
          assignedContestId: contest.id,
          electoralSymbol: dto.electoralSymbol || request.electoralSymbol || null,
        },
      });

      // 3. Register as participating ContestCandidate for results tallying
      const nextBallotNumber =
        ((await tx.contestCandidate.aggregate({ where: { contestId: contest.id }, _max: {ballotNumber:true} }))._max.ballotNumber ?? 0) + 1;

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
          reviewedByUserId: reviewerId,
          approvedContestId: contest.id,
          createdUserId: user.id,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: reviewerId,
          organizationId: request.organizationId,
          action: 'CANDIDATE_REQUEST_APPROVED',
          entityType: 'CandidateProfile',
          entityId: candidateProfile.id,
          metadata: {
            candidateUserId: user.id,
            contestId: contest.id,
            constituencyCode: contest.constituency.code,
            platformAdmin: Boolean(options?.platformAdmin),
          },
        },
      });

      return {
        message: canLoginNow
          ? 'Candidate request approved. The applicant can now sign in with the password they registered.'
          : 'Candidate request approved. Share the activation link for password setup.',
        invitationToken: rawToken,
        activationUrl: rawToken ? `/?activate=${rawToken}&role=candidate` : null,
        candidate: {
          id: candidateProfile.id,
          userId: user.id,
          fullName: user.fullName,
          email: user.email,
          contest: contest.contestTitle,
          constituency: contest.constituency.code,
          status: canLoginNow ? AccountStatus.ACTIVE : AccountStatus.INVITED,
        },
      };
    }, {isolationLevel:'Serializable'}).catch(error => {
      if (['P2002','P2034'].includes(error.code)) throw new ConflictException('Candidate or contest changed. Refresh and try again.');
      throw error;
    });
  }

  async rejectCandidate(
    requestId: string,
    dto: RejectCandidateDto,
    reviewerId: string,
    organizationId: string | null,
    options?: { platformAdmin?: boolean },
  ) {
    const request = await this.prisma.candidateRegistrationRequest.findUnique({
      where: { id: requestId },
    });

    if (!request) {
      throw new NotFoundException('Registration request not found.');
    }

    const tenantId = options?.platformAdmin ? request.organizationId : organizationId;
    if (!tenantId) {
      throw new ForbiddenException('Organization scope is required to reject this request.');
    }
    if (request.organizationId !== tenantId) {
      throw new ForbiddenException("Cannot reject candidate requests belonging to another political party.");
    }

    if (request.status !== RegistrationStatus.SUBMITTED && request.status !== RegistrationStatus.UNDER_REVIEW) {
      throw new BadRequestException(`Request cannot be rejected: current status is '${request.status}'.`);
    }

    const updated = await this.prisma.candidateRegistrationRequest.update({
      where: { id: request.id },
      data: {
        status: RegistrationStatus.REJECTED,
        reviewedByUserId: reviewerId,
        rejectionReason: dto.rejectionReason,
      },
    });

    await this.prisma.auditLog.create({
      data: {
        userId: reviewerId,
        organizationId: request.organizationId,
        action: 'CANDIDATE_REQUEST_REJECTED',
        entityType: 'CandidateRegistrationRequest',
        entityId: request.id,
        metadata: {
          rejectionReason: dto.rejectionReason,
          platformAdmin: Boolean(options?.platformAdmin),
        },
      },
    });

    return {
      message: 'Candidate request rejected.',
      request: updated,
    };
  }

  async inviteCandidate(dto: InviteCandidateDto, partyAdminId: string, organizationId: string) {
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org || org.status !== AccountStatus.ACTIVE) {
      throw new BadRequestException('The political party is not active.');
    }
    const contest = await this.prisma.electionContest.findUnique({
      where: { id: dto.contestId },
      include: { constituency: { include: { election: true } } },
    });
    if (!contest || !['SCHEDULED', 'POLLING_ACTIVE'].includes(contest.constituency.election.status)) {
      throw new BadRequestException('Contest is not available for candidate invitation.');
    }
    const existingUser = await this.prisma.user.findFirst({
      where: { OR: [{ email: dto.email }, { phone: dto.phone }] },
    });
    if (existingUser) throw new ConflictException('An account with this email or phone number already exists.');
    const openInvite = await this.prisma.candidateInvitation.findFirst({
      where: {
        usedAt: null,
        expiresAt: { gt: new Date() },
        OR: [{ email: dto.email }, { phone: dto.phone }],
      },
    });
    if (openInvite) throw new ConflictException('An unused candidate invitation already exists for this email or phone.');
    const conflictingAssignment = await this.prisma.candidateProfile.findFirst({
      where: {
        organizationId,
        assignedContestId: contest.id,
        user: { status: AccountStatus.ACTIVE },
      },
    });
    if (conflictingAssignment) {
      throw new ConflictException('This party already has an active candidate assigned to that contest.');
    }
    const raw = crypto.randomBytes(32).toString('hex');
    const invitation = await this.prisma.candidateInvitation.create({
      data: {
        organizationId,
        contestId: contest.id,
        fullName: dto.fullName,
        email: dto.email,
        phone: dto.phone,
        electoralSymbol: dto.electoralSymbol || null,
        invitationToken: crypto.createHash('sha256').update(raw).digest('hex'),
        expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
        createdByUserId: partyAdminId,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: partyAdminId,
        organizationId,
        action: 'CANDIDATE_INVITED',
        entityType: 'CandidateInvitation',
        entityId: invitation.id,
        metadata: { contestId: contest.id, email: dto.email },
      },
    });
    return {
      message: 'Candidate invitation issued. Share the token for password setup.',
      invitationId: invitation.id,
      invitationToken: raw,
      expiresAt: invitation.expiresAt,
      contest: contest.contestTitle,
    };
  }

  async setCandidateStatus(candidateUserId: string, status: AccountStatus, organizationId: string, adminId: string) {
    if (!([AccountStatus.ACTIVE, AccountStatus.SUSPENDED, AccountStatus.DEACTIVATED] as AccountStatus[]).includes(status)) {
      throw new BadRequestException('Unsupported candidate status.');
    }
    const user = await this.prisma.user.findFirst({
      where: { id: candidateUserId, organizationId, role: UserRole.CANDIDATE },
    });
    if (!user) throw new NotFoundException('Candidate not found in this party.');
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: { status },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: adminId,
        organizationId,
        action: 'CANDIDATE_STATUS_UPDATED',
        entityType: 'User',
        entityId: user.id,
        metadata: { oldStatus: user.status, newStatus: status },
      },
    });
    return { message: `Candidate status updated to ${updated.status}.`, userId: updated.id, status: updated.status };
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
