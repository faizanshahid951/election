import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  ConflictException,
  BadGatewayException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { assertRegisteredContest, registeredContestIds } from '../common/candidate-contest-access';
import { MailService } from '../mail/mail.service';
import { TEMP_PASSWORD_HOURS } from '../auth/temp-password';
import { hashSecret, newSetupSecret } from '../auth/token-hash';
import { allocateUsername } from '../auth/username';
import { normalizeAgentPhone, packInvitationDestination } from '../common/phone-number';
import { CreateAgentDto, InviteAgentDto } from './dto/agent.dto';
import { ContestantPublicationService } from '../party/contestant-publication.service';
import { ResultsPublisher } from '../results/results.publisher';
import { SessionSockets } from '../common/session-sockets';
import { AccountStatus, RegistrationStatus, ResultReportKind, UserRole } from '@prisma/client';

@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);
  private readonly myStationCache = new Map<string, { expires: number; value: unknown }>();
  private static readonly MY_STATION_CACHE_MS = 1000;

  constructor(
    private prisma: PrismaService,
    private mail: MailService,
    private config: ConfigService,
    private publication: ContestantPublicationService,
    private publisher: ResultsPublisher,
    private sockets: SessionSockets,
  ) {}

  private isCandidateCreateAgentEnabled() {
    return this.config.get<string>('CANDIDATE_CREATE_AGENT') === 'true';
  }

  async createAgent(dto: CreateAgentDto, inviterUser: any) {
    if (!this.isCandidateCreateAgentEnabled()) {
      throw new ForbiddenException('Candidate agent creation is not enabled.');
    }
    if (inviterUser.role !== UserRole.CANDIDATE) {
      throw new ForbiddenException('Only a candidate can create polling agents.');
    }
    const organizationId = inviterUser.organizationId as string | undefined;
    const contestId = dto.contestId || (inviterUser.candidateProfile?.assignedContestId as string | undefined);
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    await assertRegisteredContest(this.prisma, inviterUser, contestId);
    if (!contestId) throw new NotFoundException('Contest not found.');

    const email = dto.email.trim().toLowerCase();
    const phone = this.requirePhone(dto.phone);

    const org = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org || org.status !== AccountStatus.ACTIVE) {
      throw new BadRequestException('The political party is not active.');
    }

    const station = await this.prisma.pollingStation.findUnique({ where: { id: dto.pollingStationId } });
    if (!station) throw new NotFoundException('Polling station not found.');
    const contest = await this.prisma.electionContest.findUnique({ where: { id: contestId } });
    if (!contest) throw new NotFoundException('Election contest not found.');
    const linked = await this.prisma.stationContestLink.findUnique({
      where: { pollingStationId_contestId: { pollingStationId: station.id, contestId } },
    });
    if (station.constituencyId !== contest.constituencyId && !linked) {
      throw new BadRequestException('Polling station does not serve your assigned contest.');
    }

    const existing = await this.prisma.user.findFirst({ where: { email } });
    if (existing) throw new ConflictException('An account with this email already exists.');

    const username = await allocateUsername(this.prisma, dto.fullName, 'agent');
    const passwordHash = await argon2.hash(crypto.randomBytes(32).toString('base64url'));
    const setupSecret = newSetupSecret();

    const created = await this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          email,
          username,
          phone,
          fullName: dto.fullName.trim(),
          passwordHash,
          role: UserRole.POLLING_AGENT,
          status: AccountStatus.INVITED,
          organizationId,
        },
      });
      await tx.accountSetupToken.create({
        data: {
          userId: user.id,
          tokenHash: hashSecret(setupSecret),
          expiresAt: new Date(Date.now() + TEMP_PASSWORD_HOURS * 60 * 60 * 1000),
        },
      });
      const assignment = await tx.pollingAgentAssignment.create({
        data: {
          organizationId,
          userId: user.id,
          pollingStationId: station.id,
          contestId,
          assignedByUserId: inviterUser.id,
          isPrimary: true,
          status: AccountStatus.ACTIVE,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: inviterUser.id,
          organizationId,
          action: 'POLLING_AGENT_ACCOUNT_CREATED',
          entityType: 'User',
          entityId: user.id,
          metadata: {
            username: user.username,
            pollingStationId: station.id,
            contestId,
            assignmentId: assignment.id,
            status: user.status,
          },
        },
      });
      return { user, assignment, setupSecret };
    });

    try {
      await this.deliverAgentWelcome(
        {
          userId: created.user.id,
          email: created.user.email,
          fullName: created.user.fullName,
          username: created.user.username!,
          setupSecret: created.setupSecret,
        },
        inviterUser.id,
        organizationId,
      );
    } catch (err) {
      await this.rollbackFailedOnboarding(created.user.id);
      throw err;
    }

    return {
      message: 'Polling agent created. A one-time password setup link was emailed.',
      agent: {
        id: created.user.id,
        userId: created.user.id,
        username: created.user.username,
        email: created.user.email,
        fullName: created.user.fullName,
        status: created.user.status,
        assignmentId: created.assignment.id,
        pollingStationId: station.id,
        stationNumber: station.stationNumber,
        stationName: station.name,
        contestId,
      },
    };
  }

  async updateAgentContact(agentUserId: string, phoneInput: string, actor: any) {
    if (actor.role !== UserRole.CANDIDATE) {
      throw new ForbiddenException('Only a candidate can update a polling agent phone number.');
    }
    const organizationId = actor.organizationId as string | undefined;
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const contestIds = await registeredContestIds(this.prisma, actor);
    if (!contestIds.length) throw new ForbiddenException('You can only update agents in your constituency.');
    const agent = await this.prisma.user.findFirst({
      where: { id: agentUserId, organizationId, role: UserRole.POLLING_AGENT },
      select: { id: true, phone: true, role: true, status: true, organizationId: true, email: true, fullName: true },
    });
    if (!agent) throw new NotFoundException('Polling agent not found in this party.');
    const inScope = await this.prisma.pollingAgentAssignment.findFirst({
      where: { userId: agent.id, organizationId, contestId: { in: contestIds } },
      select: { id: true },
    });
    if (!inScope) throw new ForbiddenException('You can only update agents in your constituency.');
    const phone = this.requirePhone(phoneInput);
    if (agent.phone !== phone) {
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: agent.id },
          data: { phone },
        });
        await tx.auditLog.create({
          data: {
            userId: actor.id,
            organizationId,
            action: 'POLLING_AGENT_CONTACT_UPDATED',
            entityType: 'User',
            entityId: agent.id,
            metadata: { hadPhone: Boolean(agent.phone?.trim()) },
          },
        });
      });
      const assignments = await this.prisma.pollingAgentAssignment.findMany({
        where: { userId: agent.id, organizationId, contestId: { in: contestIds }, status: AccountStatus.ACTIVE },
        select: { contestId: true, pollingStationId: true },
      });
      const seen = new Set<string>();
      for (const assignment of assignments) {
        if (seen.has(assignment.contestId)) continue;
        seen.add(assignment.contestId);
        this.publisher.emit(organizationId, assignment.contestId, 'dashboard.refresh_required', assignment.pollingStationId);
      }
    }
    return { message: 'Phone number saved.', phone };
  }

  async resendAgentCredentials(agentUserId: string, inviterUser: any, contestId?: string) {
    if (!this.isCandidateCreateAgentEnabled()) {
      throw new ForbiddenException('Candidate agent creation is not enabled.');
    }
    if (inviterUser.role !== UserRole.CANDIDATE) {
      throw new ForbiddenException('Only a candidate can resend polling agent credentials.');
    }
    const organizationId = inviterUser.organizationId as string | undefined;
    const contestIds = contestId ? [contestId] : await registeredContestIds(this.prisma, inviterUser);
    if (contestId) await assertRegisteredContest(this.prisma, inviterUser, contestId);
    if (!organizationId || !contestIds.length) {
      throw new ForbiddenException('Organization and assigned contest are required.');
    }
    const user = await this.prisma.user.findFirst({
      where: { id: agentUserId, organizationId, role: UserRole.POLLING_AGENT },
    });
    if (!user) throw new NotFoundException('Polling agent not found in this party.');
    const assignment = await this.prisma.pollingAgentAssignment.findFirst({
      where: { userId: user.id, organizationId, contestId: { in: contestIds } },
    });
    if (!assignment) throw new ForbiddenException('You can only resend credentials for agents in your contest.');
    if (user.status === AccountStatus.ACTIVE) {
      throw new BadRequestException('This agent already completed password setup. Use password reset instead.');
    }

    const setupSecret = newSetupSecret();
    const username = user.username || (await allocateUsername(this.prisma, user.fullName, 'agent'));
    await this.prisma.$transaction(async (tx) => {
      await tx.temporaryCredential.updateMany({
        where: { userId: user.id, replacedAt: null, invalidatedAt: null },
        data: { invalidatedAt: new Date(), challengeSid: null },
      });
      await tx.accountSetupToken.updateMany({
        where: { userId: user.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await tx.accountSetupToken.create({
        data: {
          userId: user.id,
          tokenHash: hashSecret(setupSecret),
          expiresAt: new Date(Date.now() + TEMP_PASSWORD_HOURS * 60 * 60 * 1000),
        },
      });
      await tx.user.update({
        where: { id: user.id },
        data: {
          username,
          status: AccountStatus.INVITED,
          refreshTokenHash: null,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: inviterUser.id,
          organizationId,
          action: 'POLLING_AGENT_CREDENTIALS_ROTATED',
          entityType: 'User',
          entityId: user.id,
          metadata: {},
        },
      });
    });
    this.sockets.disconnectUser(user.id);
    try {
      await this.deliverAgentWelcome(
        {
          userId: user.id,
          email: user.email,
          fullName: user.fullName,
          username,
          setupSecret,
        },
        inviterUser.id,
        organizationId,
      );
    } catch (err) {
      throw err;
    }
    return { message: 'A new one-time password setup link was emailed.' };
  }

  private requirePhone(input: string | null | undefined) {
    try {
      return normalizeAgentPhone(input);
    } catch (error) {
      throw new BadRequestException(error instanceof Error ? error.message : 'Enter a valid phone number.');
    }
  }

  private async deliverAgentWelcome(
    welcome: { userId: string; email: string; fullName: string; username: string; setupSecret: string },
    actorId: string,
    organizationId: string,
  ) {
    const mailResult = await this.mail.sendAccountWelcome({
      to: welcome.email,
      fullName: welcome.fullName,
      username: welcome.username,
      setupUrl: `${this.mail.appPublicUrl()}/account-setup?token=${encodeURIComponent(welcome.setupSecret)}`,
      expiresHours: TEMP_PASSWORD_HOURS,
      role: 'polling_agent',
    });
    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        organizationId,
        action: 'POLLING_AGENT_WELCOME_EMAIL',
        entityType: 'User',
        entityId: welcome.userId,
        metadata: {
          provider: mailResult.provider,
          delivered: mailResult.delivered,
        },
      },
    });
    if (!mailResult.delivered) {
      this.logger.warn(`Polling agent welcome email not delivered for user ${welcome.userId}`);
      throw new BadGatewayException(
        'Could not deliver polling agent credentials. The account was not onboarded. Try again after the mailbox is reachable.',
      );
    }
  }

  private async rollbackFailedOnboarding(userId: string) {
    await this.prisma.temporaryCredential.updateMany({
      where: { userId, replacedAt: null, invalidatedAt: null },
      data: { invalidatedAt: new Date(), challengeSid: null },
    });
    await this.prisma.user.delete({ where: { id: userId } }).catch(() => undefined);
  }

  async inviteAgent(dto: InviteAgentDto, inviterUser: any) {
    const { organizationId } = inviterUser;

    // If inviter is CANDIDATE, verify that contest matches candidate's assigned contest
    if (inviterUser.role === UserRole.CANDIDATE) {
      await assertRegisteredContest(this.prisma, inviterUser, dto.contestId);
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
    const destination = dto.emailOrPhone.trim();
    const email = destination.includes('@') ? destination.toLowerCase() : null;
    const explicitPhone = dto.phone?.trim() ? this.requirePhone(dto.phone) : null;
    const destinationPhone = email ? null : this.requirePhone(destination);
    if (explicitPhone && destinationPhone && explicitPhone !== destinationPhone) {
      throw new BadRequestException('Enter one phone number.');
    }
    const phone = explicitPhone || destinationPhone;
    if (!phone) throw new BadRequestException('Phone number is required.');

    // Generate secure single-use 32-byte hex token and store SHA-256 hash in DB
    const rawInvitationToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = crypto.createHash('sha256').update(rawInvitationToken).digest('hex');
    const expiresAt = new Date(Date.now() + 48 * 60 * 60 * 1000); // 48 hours validity

    const invitation = await this.prisma.pollingAgentInvitation.create({
      data: {
        organizationId,
        pollingStationId: dto.pollingStationId,
        contestId: dto.contestId,
        emailOrPhone: packInvitationDestination(email, phone),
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
          destinationKind: email ? 'email' : 'phone',
          ...(email ? { email } : {}),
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

  async getStationAssignments(user: any, requestedContestId?: string) {
    const registered = user.role === UserRole.CANDIDATE ? await registeredContestIds(this.prisma, user) : undefined;
    if (user.role === UserRole.CANDIDATE && requestedContestId) {
      await assertRegisteredContest(this.prisma, user, requestedContestId);
    }
    const contestIds = requestedContestId && registered ? [requestedContestId] : registered;
    const selected = user.candidateProfile?.assignedContestId as string | undefined;
    const contestId = contestIds?.length === 1 ? contestIds[0] : contestIds && selected && contestIds.includes(selected) ? selected : undefined;
    if (user.role === UserRole.CANDIDATE && !contestIds?.length) return [];
    const organizationId = user.organizationId;
    const include = {
      user: {
        select: { id: true, fullName: true, username: true, email: true, phone: true, status: true },
      },
      pollingStation: true,
      contest: { include: { constituency: { select: { code: true, name: true } } } },
    } as const;
    const assignments = await this.prisma.pollingAgentAssignment.findMany({
      where: {
        organizationId,
        ...(contestIds ? { contestId: { in: contestIds } } : {}),
        ...(user.role === UserRole.CANDIDATE ? { status: AccountStatus.ACTIVE } : {}),
      },
      include,
      orderBy: { createdAt: 'desc' },
    });
    let rows: Array<
      (typeof assignments)[number] & {
        reportingStatus?: string;
        lastSubmittedAt?: string | null;
        latestVotes?: number | null;
      }
    > = assignments;
    if (user.role === UserRole.CANDIDATE && contestId) {
      const activeUserIds = new Set(assignments.map((row) => row.userId));
      const contest = await this.prisma.electionContest.findUnique({
        where: { id: contestId },
        include: { constituency: { select: { code: true, name: true } } },
      });
      const unassignedAgents = await this.prisma.user.findMany({
        where: {
          organizationId,
          role: UserRole.POLLING_AGENT,
          agentAssignments: { some: { organizationId, contestId } },
          ...(activeUserIds.size ? { id: { notIn: [...activeUserIds] } } : {}),
        },
        select: { id: true, fullName: true, username: true, email: true, phone: true, status: true },
      });
      rows = [
        ...assignments,
        ...unassignedAgents.map((agent) => ({
          id: `unassigned:${agent.id}`,
          organizationId,
          userId: agent.id,
          pollingStationId: '',
          contestId,
          assignedByUserId: user.id,
          isPrimary: false,
          status: AccountStatus.DEACTIVATED,
          createdAt: new Date(0),
          user: agent,
          pollingStation: null,
          contest,
        })),
      ] as typeof rows;
    }
    const userIds = [...new Set(rows.map((row) => row.userId))];
    const latest = userIds.length
      ? await this.prisma.resultSubmission.findMany({
          where: {
            organizationId,
            reportKind: ResultReportKind.PARTY_REPORTED_CANDIDATE_VOTES,
            isLatestAccepted: true,
            ...(contestId ? { contestId } : {}),
            submittingUserId: { in: userIds },
          },
          select: {
            submittingUserId: true,
            pollingStationId: true,
            submissionTime: true,
            validBallots: true,
          },
        })
      : [];
    const latestByKey = new Map(
      latest.map((row) => [`${row.submittingUserId}:${row.pollingStationId}`, row]),
    );
    return rows.map((row) => {
      const report = row.pollingStationId ? latestByKey.get(`${row.userId}:${row.pollingStationId}`) : undefined;
      const constituency = row.contest?.constituency;
      return {
        ...row,
        halqa: constituency ? `${constituency.code} · ${constituency.name}` : null,
        reportingStatus: report ? 'reported' : 'pending',
        lastSubmittedAt: report?.submissionTime?.toISOString() || null,
        latestVotes: report ? report.validBallots : null,
      };
    });
  }

  async getMyAgentAssignment(user: { id: string; organizationId: string | null }) {
    const cacheKey = `${user.id}:${user.organizationId || ''}`;
    const cached = this.myStationCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) return cached.value;
    const value = await this.loadMyAgentAssignment(user);
    this.myStationCache.set(cacheKey, { expires: Date.now() + AgentService.MY_STATION_CACHE_MS, value });
    return value;
  }

  private async loadMyAgentAssignment(user: { id: string; organizationId: string | null }) {
    if (!user.organizationId) {
      throw new NotFoundException('No active polling station assignment found for this agent account.');
    }
    const assignment = await this.prisma.pollingAgentAssignment.findFirst({
      where: {
        userId: user.id,
        organizationId: user.organizationId,
        status: AccountStatus.ACTIVE,
      },
      select: {
        id: true,
        contestId: true,
        pollingStationId: true,
        isPrimary: true,
        status: true,
        pollingStation: {
          select: { id: true, name: true, stationNumber: true, area: true, registeredVoters: true },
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
                election: { select: { title: true, status: true } },
              },
            },
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    if (!assignment) {
      throw new NotFoundException('No active polling station assignment found for this agent account.');
    }

    return {
      ...assignment,
      contest: {
        ...assignment.contest,
        candidates: await this.publication.contestantsForAgent(user, assignment.contestId),
      },
    };
  }

  async listRegistrationRequests(user: any) {
    const contestIds = user.role === UserRole.CANDIDATE ? await registeredContestIds(this.prisma, user) : undefined;
    if (user.role === UserRole.CANDIDATE && !contestIds?.length) return [];
    const where =
      user.role === UserRole.CANDIDATE
        ? { organizationId: user.organizationId, contestId: { in: contestIds } }
        : { organizationId: user.organizationId };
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
    if (user.role === UserRole.CANDIDATE) {
      await assertRegisteredContest(this.prisma, user, request.contestId);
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
    const phone = this.requirePhone(request.phone);
    const existingUser = await this.prisma.user.findFirst({ where: { email: request.email } });
    if (existingUser) throw new ConflictException('An account with this email already exists.');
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
          phone,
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
    await assertRegisteredContest(this.prisma, user, dto.contestId);
    const contestId = dto.contestId;
    const agent = await this.prisma.user.findFirst({
      where: { id: dto.agentUserId, organizationId: user.organizationId, role: UserRole.POLLING_AGENT },
    });
    if (!agent || (agent.status !== AccountStatus.ACTIVE && agent.status !== AccountStatus.INVITED)) {
      throw new BadRequestException('Agent must belong to your party.');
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
    let assignment;
    try {
      assignment = await this.prisma.pollingAgentAssignment.create({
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
    } catch (err: any) {
      if (err?.code === 'P2002') {
        throw new ConflictException('This agent is already assigned to that polling station.');
      }
      throw err;
    }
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
