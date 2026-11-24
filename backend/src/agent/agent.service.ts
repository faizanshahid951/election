import { Injectable, NotFoundException, BadRequestException, ForbiddenException } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { InviteAgentDto } from './dto/agent.dto';
import { AccountStatus, UserRole } from '@prisma/client';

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

  async getStationAssignments(organizationId: string, contestId?: string) {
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
}
