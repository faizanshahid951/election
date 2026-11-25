import { Injectable, NotFoundException, BadRequestException, ForbiddenException, ConflictException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { InviteAgentDto } from './dto/agent.dto';
import { AccountStatus, RegistrationStatus, UserRole } from '@prisma/client';

@Injectable()
export class AgentService {
  constructor(private prisma: PrismaService) {}

  async inviteAgent(dto: InviteAgentDto, inviterUser: any) {
    const { organizationId } = inviterUser;

    // If inviter is CANDIDATE, verify that contest matches candidate's assigned contest
    if (inviterUser.role === UserRole.CANDIDATE) {
      if (inviterUser.candidateProfile?.assignedContestId !== dto.contestId) {
        throw new ForbiddenException('Candidates can only invite polling agents for their own assigned election contest.');
      }
    }

    // Verify polling station exists
    const station = await this.prisma.pollingStation.findUnique({
      where: { id: dto.pollingStationId },
    });
    if (!station) {
      throw new NotFoundException('Polling station not found.');
    }

    // Verify contest exists
    const contest = await this.prisma.electionContest.findUnique({
      where: { id: dto.contestId },
    });
    if (!contest) {
      throw new NotFoundException('Election contest not found.');
    }

    const linked = await this.prisma.stationContestLink.findUnique({
      where: { pollingStationId_contestId: { pollingStationId: station.id, contestId: contest.id } },
    });
    if (station.constituencyId !== contest.constituencyId && !linked) {
      throw new BadRequestException('Polling station does not serve the selected contest.');
    }

    if (inviterUser.role !== UserRole.CANDIDATE) {
      throw new ForbiddenException('Only a candidate can invite polling agents.');
    }

    // Generate secure single-use 32-byte hex token and store SHA-256 hash in DB
    const rawInvitationToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawInvitationToken).digest('hex');
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000); // 48 hours validity

    const invitation = await this.prisma.pollingAgentInvitation.create({
      data: {
        organizationId,
        pollingStationId: dto.pollingStationId,
        contestId: dto.contestId,
        emailOrPhone: dto.emailOrPhone,
        invitationToken: tokenHash,
        expiresAt,
        createdByUserId: inviterUser.id,
      },
      include: {
        pollingStation: true,
        contest: true,
      },
    });

    // Audit Log (Redacting raw token)
    await this.prisma.auditLog.create({
      data: {
        userId: inviterUser.id,
        organizationId: inviterUser.organizationId,
        action: 'POLLING_AGENT_INVITED',
        entityType: 'PollingAgentInvitation',
        entityId: invitation.id,
        metadata: {
          destination: dto.emailOrPhone,
          pollingStationId: dto.pollingStationId,
          contestId: dto.contestId,
          tokenHash: tokenHash.slice(0, 10) + '...',
        },
      },
    });

    return {
      message: 'Secure single-use polling agent invitation generated.',
      invitationId: invitation.id,
      invitationToken: rawInvitationToken,
      expiresAt: invitation.expiresAt,
      stationNumber: invitation.pollingStation.stationNumber,
      stationName: invitation.pollingStation.name,
      contest: invitation.contest.contestTitle,
    };
  }

  async getStationAssignments(user: any) {
    const contestId = user.role === UserRole.CANDIDATE ? user.candidateProfile?.assignedContestId : undefined;
    if (user.role === UserRole.CANDIDATE && !contestId) return [];
    const organizationId = user.organizationId;
    return this.prisma.pollingAgentAssignment.findMany({
      where: {
        organizationId,
        ...(contestId ? { contestId } : {}),
      },
      include: {
        user: {
          select: { id: true, fullName: true, email: true, phone: true, status: true },
        },
        pollingStation: true,
        contest: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getMyAgentAssignment(agentUserId: string) {
    const assignment = await this.prisma.pollingAgentAssignment.findFirst({
      where: {
        userId: agentUserId,
        status: AccountStatus.ACTIVE,
      },
      include: {
        pollingStation: true,
        contest: {
          include: {
            constituency: true,
            candidates: {
              orderBy: { ballotNumber: 'asc' },
            },
          },
        },
        organization: true,
      },
    });

    if (!assignment) {
      throw new NotFoundException('No active polling station assignment found for this agent account.');
    }

    return assignment;
  }

  async listRegistrationRequests(user: any) {
    const where =
      user.role === UserRole.CANDIDATE
        ? { organizationId: user.organizationId, contestId: user.candidateProfile?.assignedContestId }
        : { organizationId: user.organizationId };
    if (user.role === UserRole.CANDIDATE && !where.contestId) return [];
    return this.prisma.agentRegistrationRequest.findMany({
      where,
      include: {
        contest: { include: { constituency: true } },
        organization: { select: { name: true, code: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async decideRegistration(requestId: string, user: any, action: 'approve' | 'reject', rejectionReason?: string) {
    const request = await this.prisma.agentRegistrationRequest.findUnique({ where: { id: requestId } });
    if (!request) throw new NotFoundException('Agent registration request not found.');
    if (request.organizationId !== user.organizationId) {
      throw new ForbiddenException('Cannot review agent requests for another party.');
    }
    if (user.role === UserRole.CANDIDATE && user.candidateProfile?.assignedContestId !== request.contestId) {
      throw new ForbiddenException('Candidates can only review agents for their assigned constituency.');
    }
    if (user.role !== UserRole.CANDIDATE && user.role !== UserRole.PARTY_ADMIN) {
      throw new ForbiddenException('Not authorized to review agent registrations.');
    }
    if (action === 'reject') {
      if (!rejectionReason) throw new BadRequestException('Rejection reason is required.');
      const claimed = await this.prisma.agentRegistrationRequest.updateMany({
        where: { id: request.id, status: { in: [RegistrationStatus.SUBMITTED, RegistrationStatus.UNDER_REVIEW] } },
        data: { status: RegistrationStatus.REJECTED, reviewedByUserId: user.id, rejectionReason },
      });
      if (!claimed.count) throw new ConflictException('This request has already been decided.');
      await this.prisma.auditLog.create({
        data: {
          userId: user.id,
          organizationId: request.organizationId,
          action: 'AGENT_REQUEST_REJECTED',
          entityType: 'AgentRegistrationRequest',
          entityId: request.id,
          metadata: { rejectionReason },
        },
      });
      return { message: 'Agent registration rejected.' };
    }
    const existingUser = await this.prisma.user.findFirst({
      where: { OR: [{ email: request.email }, ...(request.phone ? [{ phone: request.phone }] : [])] },
    });
    if (existingUser) throw new ConflictException('An account with this email or phone number already exists.');
    const canLoginNow = Boolean(request.passwordHash);
    const placeholderHash = request.passwordHash || await argon2.hash(crypto.randomBytes(32).toString('hex'));
    const rawToken = canLoginNow ? null : crypto.randomBytes(32).toString('hex');
    const result = await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.agentRegistrationRequest.updateMany({
        where: { id: request.id, status: { in: [RegistrationStatus.SUBMITTED, RegistrationStatus.UNDER_REVIEW] } },
        data: { status: RegistrationStatus.APPROVED, reviewedByUserId: user.id },
      });
      if (!claimed.count) throw new ConflictException('This request has already been decided.');
      const agentUser = await tx.user.create({
        data: {
          email: request.email,
          phone: request.phone,
          fullName: request.fullName,
          passwordHash: placeholderHash,
          role: UserRole.POLLING_AGENT,
          status: canLoginNow ? AccountStatus.ACTIVE : AccountStatus.INVITED,
          organizationId: request.organizationId,
        },
      });
      if (rawToken) {
        await tx.userActivationInvitation.create({
          data: {
            userId: agentUser.id,
            invitationToken: crypto.createHash('sha256').update(rawToken).digest('hex'),
            expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
          },
        });
      }
      await tx.agentRegistrationRequest.update({
        where: { id: request.id },
        data: { createdUserId: agentUser.id },
      });
      await tx.auditLog.create({
        data: {
          userId: user.id,
          organizationId: request.organizationId,
          action: 'AGENT_REQUEST_APPROVED',
          entityType: 'AgentRegistrationRequest',
          entityId: request.id,
          metadata: { userId: agentUser.id, contestId: request.contestId },
        },
      });
      return agentUser;
    }, { isolationLevel: 'Serializable' });
    return {
      message: canLoginNow
        ? 'Agent registration approved. The applicant can now sign in. Station assignment is still required before result submission.'
        : 'Agent registration approved. Share the activation link. Station assignment is still required before result submission.',
      invitationToken: rawToken,
      activationUrl: rawToken ? `/?activate=${rawToken}&role=agent` : null,
      userId: result.id,
    };
  }

  async assignAgent(user: any, dto: { agentUserId: string; pollingStationId: string; contestId: string }) {
    if (user.role !== UserRole.CANDIDATE) {
      throw new ForbiddenException('Only a candidate can assign polling agents to stations.');
    }
    const contestId = user.candidateProfile?.assignedContestId;
    if (!contestId || contestId !== dto.contestId) {
      throw new ForbiddenException('You can only assign agents within your authorized contest.');
    }
    const agent = await this.prisma.user.findFirst({
      where: { id: dto.agentUserId, organizationId: user.organizationId, role: UserRole.POLLING_AGENT },
    });
    if (!agent || agent.status !== AccountStatus.ACTIVE) {
      throw new BadRequestException('Agent must be an activated account in your party.');
    }
    const station = await this.prisma.pollingStation.findUnique({ where: { id: dto.pollingStationId } });
    if (!station) throw new NotFoundException('Polling station not found.');
    const contest = await this.prisma.electionContest.findUnique({ where: { id: contestId } });
    if (!contest) throw new NotFoundException('Contest not found.');
    const linked = await this.prisma.stationContestLink.findUnique({
      where: { pollingStationId_contestId: { pollingStationId: station.id, contestId } },
    });
    if (station.constituencyId !== contest.constituencyId && !linked) {
      throw new BadRequestException('Polling station does not serve the selected contest.');
    }
    const assignment = await this.prisma.pollingAgentAssignment.create({
      data: {
        organizationId: user.organizationId,
        userId: agent.id,
        pollingStationId: station.id,
        contestId,
        assignedByUserId: user.id,
        isPrimary: true,
        status: AccountStatus.ACTIVE,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: user.id,
        organizationId: user.organizationId,
        action: 'POLLING_AGENT_ASSIGNED',
        entityType: 'PollingAgentAssignment',
        entityId: assignment.id,
        metadata: { agentUserId: agent.id, pollingStationId: station.id, contestId },
      },
    });
    return { message: 'Agent assigned to polling station.', assignmentId: assignment.id };
  }
}
