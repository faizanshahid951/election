import {
  Injectable,
  UnauthorizedException,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { SessionSockets } from '../common/session-sockets';
import {
  LoginDto,
  RefreshTokenDto,
  RegisterCandidateDto,
  RegisterPartyAdminDto,
  RegisterAgentDto,
  ActivateInvitationDto,
  ActivateAgentDto,
} from './dto/auth.dto';
import { JwtPayload } from './jwt.strategy';
import { AccountStatus, RegistrationStatus, UserRole } from '@prisma/client';

@Injectable()
export class AuthService {
  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private configService: ConfigService,
    private sockets: SessionSockets,
  ) {}

  async login(loginDto: LoginDto) {
    const { emailOrPhone, password } = loginDto;

    const user = await this.prisma.user.findFirst({
      where: {
        OR: [{ email: emailOrPhone }, { phone: emailOrPhone }],
      },
      include: {
        organization: true,
        candidateProfile: true,
      },
    });

    if (!user) {
      const pendingMessage = await this.pendingAccessMessage(emailOrPhone);
      if (pendingMessage) throw new UnauthorizedException(pendingMessage);
      throw new UnauthorizedException('Invalid credentials.');
    }

    const isPasswordValid = await argon2.verify(user.passwordHash, password);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid credentials.');
    }

    if (user.status !== AccountStatus.ACTIVE) {
      throw new UnauthorizedException(
        `Account cannot log in: current status is '${user.status}'. Requires activation or approval.`,
      );
    }

    if (user.role !== UserRole.SUPER_ADMIN && user.organization?.status !== AccountStatus.ACTIVE) {
      throw new UnauthorizedException(
        `Party account is '${user.organization?.status}'. Contact Super Administrator.`,
      );
    }

    this.sockets.disconnectUser(user.id);
    const sessionId = crypto.randomUUID();
    const tokens = await this.generateTokens(user.id, user.email, user.role, user.organizationId, sessionId);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date(), refreshTokenHash: sessionId + ':' + await argon2.hash(tokens.refreshToken) },
    });

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      user: {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        role: user.role,
        status: user.status,
        organizationId: user.organizationId,
        organizationName: user.organization?.name || null,
        candidateProfile: user.candidateProfile
          ? {
              id: user.candidateProfile.id,
              assignedContestId: user.candidateProfile.assignedContestId,
              electoralSymbol: user.candidateProfile.electoralSymbol,
            }
          : null,
      },
    };
  }

  async refreshToken(dto: RefreshTokenDto) {
    try {
      const refreshSecret =
        this.configService.getOrThrow<string>('JWT_REFRESH_SECRET');

      const decoded = this.jwtService.verify(dto.refreshToken, { secret: refreshSecret });
      const user = await this.prisma.user.findUnique({
        where: { id: decoded.sub },
        include: { organization: { select: { status: true } } },
      });

      if (!user || !user.refreshTokenHash) {
        throw new UnauthorizedException('Invalid refresh session.');
      }

      const [sessionId, tokenHash] = user.refreshTokenHash.split(':');
      if (!decoded.sid || decoded.sid !== sessionId || !tokenHash) throw new UnauthorizedException();
      const isRefreshMatch = await argon2.verify(tokenHash, dto.refreshToken);
      if (!isRefreshMatch) {
        // Refresh token replay attack detected: Invalidate stored token immediately to lock out compromise
        await this.prisma.user.updateMany({
          where: { id: user.id, refreshTokenHash: user.refreshTokenHash },
          data: { refreshTokenHash: null },
        });
        throw new UnauthorizedException('Security Alert: Refresh token replay detected. Session revoked.');
      }

      if (user.status !== AccountStatus.ACTIVE ||
          (user.role !== UserRole.SUPER_ADMIN && user.organization?.status !== AccountStatus.ACTIVE)) {
        throw new UnauthorizedException('Account or organization is inactive.');
      }

      const tokens = await this.generateTokens(user.id, user.email, user.role, user.organizationId, sessionId);
      const rotated = await this.prisma.user.updateMany({
        where: { id: user.id, refreshTokenHash: user.refreshTokenHash },
        data: { refreshTokenHash: sessionId + ':' + await argon2.hash(tokens.refreshToken) },
      });
      if (rotated.count !== 1) throw new UnauthorizedException('Refresh session has changed.');

      return tokens;
    } catch (e) {
      throw new UnauthorizedException('Invalid or expired refresh token.');
    }
  }

  async logout(userId: string) {
    await this.clearSession(userId);
    return { success: true, message: 'Logged out successfully.' };
  }

  async logoutRequest(authorization?: string, refreshToken?: string) {
    let userId: string | null = null;
    if (authorization?.startsWith('Bearer ')) {
      try {
        const payload = this.jwtService.verify(authorization.slice(7), {
          secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
        }) as { sub: string };
        userId = payload.sub;
      } catch {
        userId = null;
      }
    }
    if (!userId && refreshToken) {
      try {
        const payload = this.jwtService.verify(refreshToken, {
          secret: this.configService.getOrThrow<string>('JWT_REFRESH_SECRET'),
        }) as { sub: string };
        userId = payload.sub;
      } catch {
        userId = null;
      }
    }
    if (userId) await this.clearSession(userId);
    return { success: true, message: 'Logged out successfully.' };
  }

  private async clearSession(userId: string) {
    await this.prisma.user.updateMany({ where: { id: userId }, data: { refreshTokenHash: null } });
    this.sockets.disconnectUser(userId);
  }

  registrationElections() {
    return this.prisma.election.findMany({
      where: { status: { in: ['SCHEDULED','POLLING_ACTIVE'] } },
      select: { id: true, title: true, isSynthetic: true }, orderBy: { date: 'desc' },
    });
  }

  registrationParties() {
    return this.prisma.organization.findMany({
      where: { status: AccountStatus.ACTIVE },
      select: { id: true, name: true, code: true, officialSymbol: true },
      orderBy: { name: 'asc' },
    });
  }

  registrationContests(electionId?: string) {
    return this.prisma.electionContest.findMany({
      where: {
        constituency: {
          ...(electionId ? { electionId } : {}),
          election: { status: { in: ['SCHEDULED', 'POLLING_ACTIVE'] } },
        },
      },
      select: {
        id: true,
        contestTitle: true,
        constituency: { select: { code: true, name: true, electionId: true } },
      },
      orderBy: { contestTitle: 'asc' },
      take: 250,
    });
  }

  private async pendingAccessMessage(emailOrPhone: string) {
    const candidate = await this.prisma.candidateRegistrationRequest.findFirst({
      where: { OR: [{ email: emailOrPhone }, { phone: emailOrPhone }] },
      orderBy: { createdAt: 'desc' },
    });
    if (candidate?.status === RegistrationStatus.SUBMITTED || candidate?.status === RegistrationStatus.UNDER_REVIEW) {
      return 'Your candidate registration is pending Party Admin approval.';
    }
    if (candidate?.status === RegistrationStatus.REJECTED) {
      return 'Your candidate registration was not approved.';
    }
    const party = await this.prisma.partyAdminRegistrationRequest.findFirst({
      where: { OR: [{ email: emailOrPhone }, { phone: emailOrPhone }] },
      orderBy: { createdAt: 'desc' },
    });
    if (party?.status === RegistrationStatus.SUBMITTED || party?.status === RegistrationStatus.UNDER_REVIEW) {
      return 'Your Party Admin registration is pending Super Admin approval.';
    }
    if (party?.status === RegistrationStatus.REJECTED) {
      return 'Your Party Admin registration was not approved.';
    }
    const agent = await this.prisma.agentRegistrationRequest.findFirst({
      where: { OR: [{ email: emailOrPhone }, { phone: emailOrPhone }] },
      orderBy: { createdAt: 'desc' },
    });
    if (agent?.status === RegistrationStatus.SUBMITTED || agent?.status === RegistrationStatus.UNDER_REVIEW) {
      return 'Your polling agent registration is pending approval.';
    }
    if (agent?.status === RegistrationStatus.REJECTED) {
      return 'Your polling agent registration was not approved.';
    }
    return null;
  }

  async registerCandidate(dto: RegisterCandidateDto) {
    const org = await this.prisma.organization.findUnique({ where: { id: dto.organizationId } });
    if (!org || org.status !== AccountStatus.ACTIVE) {
      throw new BadRequestException('Requested political party does not exist or is inactive.');
    }
    const election = await this.prisma.election.findFirst({
      where: { id: dto.requestedElectionId, status: { in: ['SCHEDULED', 'POLLING_ACTIVE'] } },
    });
    if (!election) throw new BadRequestException('Requested election is not available for candidate registration.');
    const constituencyCode = dto.requestedConstituencyCode.trim().toUpperCase();
    const contests = await this.prisma.electionContest.findMany({
      where: {
        constituency: {
          code: constituencyCode,
          electionId: election.id,
          election: { status: { in: ['SCHEDULED', 'POLLING_ACTIVE'] } },
        },
      },
      take: 2,
    });
    if (contests.length !== 1) {
      throw new BadRequestException('Requested constituency must match a single eligible contest for that election.');
    }
    const existingUser = await this.prisma.user.findFirst({
      where: { OR: [{ email: dto.email }, ...(dto.phone ? [{ phone: dto.phone }] : [])] },
    });
    if (existingUser) throw new ConflictException('An account with this email or phone number already exists.');
    const existingReq = await this.prisma.candidateRegistrationRequest.findFirst({
      where: {
        OR: [{ email: dto.email }, ...(dto.phone ? [{ phone: dto.phone }] : [])],
        status: { in: [RegistrationStatus.SUBMITTED, RegistrationStatus.UNDER_REVIEW] },
      },
    });
    if (existingReq) throw new ConflictException('A pending candidate registration request already exists.');
    const duplicateSeat = await this.prisma.candidateRegistrationRequest.findFirst({
      where: {
        organizationId: org.id,
        requestedElectionId: election.id,
        requestedConstituencyCode: constituencyCode,
        status: { in: [RegistrationStatus.SUBMITTED, RegistrationStatus.UNDER_REVIEW] },
      },
    });
    if (duplicateSeat) {
      throw new ConflictException('This party already has a pending candidate application for that constituency.');
    }
    const request = await this.prisma.candidateRegistrationRequest.create({
      data: {
        organizationId: org.id,
        fullName: dto.fullName,
        email: dto.email,
        phone: dto.phone,
        passwordHash: await argon2.hash(dto.password),
        requestedElectionId: election.id,
        requestedConstituencyCode: constituencyCode,
        electoralSymbol: dto.electoralSymbol || null,
        nationalIdNumber: dto.nationalIdNumber || null,
        status: RegistrationStatus.SUBMITTED,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        organizationId: org.id,
        action: 'CANDIDATE_REGISTRATION_SUBMITTED',
        entityType: 'CandidateRegistrationRequest',
        entityId: request.id,
        metadata: { electionId: election.id, constituencyCode, contestId: contests[0].id },
      },
    });
    return {
      message: 'Candidate registration submitted. After Party Admin approval you can sign in with this email and password.',
      requestId: request.id,
      status: 'PENDING',
    };
  }

  async registerAgent(dto: RegisterAgentDto) {
    const org = await this.prisma.organization.findUnique({ where: { id: dto.organizationId } });
    if (!org || org.status !== AccountStatus.ACTIVE) {
      throw new BadRequestException('Requested political party does not exist or is inactive.');
    }
    const contest = await this.prisma.electionContest.findUnique({
      where: { id: dto.contestId },
      include: { constituency: { include: { election: true } } },
    });
    if (!contest || !['SCHEDULED', 'POLLING_ACTIVE'].includes(contest.constituency.election.status)) {
      throw new BadRequestException('Requested constituency contest is not available.');
    }
    const existingUser = await this.prisma.user.findFirst({
      where: { OR: [{ email: dto.email }, ...(dto.phone ? [{ phone: dto.phone }] : [])] },
    });
    if (existingUser) throw new ConflictException('An account with this email or phone number already exists.');
    const pending = await this.prisma.agentRegistrationRequest.findFirst({
      where: {
        status: { in: [RegistrationStatus.SUBMITTED, RegistrationStatus.UNDER_REVIEW] },
        OR: [{ email: dto.email }, ...(dto.phone ? [{ phone: dto.phone }] : [])],
      },
    });
    if (pending) throw new ConflictException('A pending polling agent registration request already exists.');
    const request = await this.prisma.agentRegistrationRequest.create({
      data: {
        organizationId: org.id,
        contestId: contest.id,
        fullName: dto.fullName,
        email: dto.email,
        phone: dto.phone || null,
        passwordHash: await argon2.hash(dto.password),
        status: RegistrationStatus.SUBMITTED,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        organizationId: org.id,
        action: 'AGENT_REGISTRATION_SUBMITTED',
        entityType: 'AgentRegistrationRequest',
        entityId: request.id,
        metadata: { contestId: contest.id },
      },
    });
    return {
      message: 'Polling agent registration submitted. After approval you can sign in with this email and password.',
      requestId: request.id,
      status: 'PENDING',
    };
  }

  async activateAccount(dto: ActivateInvitationDto) {
    const tokenHash = crypto.createHash('sha256').update(dto.token).digest('hex');
    const invitation = await this.prisma.userActivationInvitation.findUnique({
      where: { invitationToken: tokenHash },
      include: { user: true },
    });
    if (invitation) {
      if (invitation.usedAt) throw new BadRequestException('This invitation token has already been used.');
      if (new Date() > invitation.expiresAt) throw new BadRequestException('This invitation token has expired.');
      const passwordHash = await argon2.hash(dto.password);
      await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.userActivationInvitation.updateMany({
          where: { id: invitation.id, usedAt: null, expiresAt: { gt: new Date() } },
          data: { usedAt: new Date() },
        });
        if (!claimed.count) throw new BadRequestException('Invitation is no longer available.');
        await tx.user.update({
          where: { id: invitation.userId },
          data: { passwordHash, status: AccountStatus.ACTIVE },
        });
        await tx.auditLog.create({
          data: {
            userId: invitation.userId,
            organizationId: invitation.user.organizationId,
            action: 'ACCOUNT_ACTIVATED',
            entityType: 'User',
            entityId: invitation.userId,
            metadata: { role: invitation.user.role },
          },
        });
      });
      return { message: 'Account activated. You can now log in.', email: invitation.user.email, role: invitation.user.role };
    }
    try {
      return await this.activatePartyAdmin(dto);
    } catch {
      try {
        return await this.activateCandidate(dto);
      } catch {
        return this.activateAgent(dto);
      }
    }
  }

  async registerPartyAdmin(dto: RegisterPartyAdminDto) {
    const partyCode = dto.partyCode.trim().toUpperCase();
    const existingUser = await this.prisma.user.findFirst({
      where: { OR: [{ email: dto.email }, { phone: dto.phone }] },
    });
    if (existingUser) {
      throw new ConflictException('An account with this email or phone number already exists.');
    }
    const existingOrg = await this.prisma.organization.findFirst({
      where: { OR: [{ code: partyCode }, { name: dto.partyName.trim() }] },
    });
    if (existingOrg) {
      throw new ConflictException('A political party with this code or name already exists.');
    }
    const pending = await this.prisma.partyAdminRegistrationRequest.findFirst({
      where: {
        status: { in: [RegistrationStatus.SUBMITTED, RegistrationStatus.UNDER_REVIEW] },
        OR: [{ email: dto.email }, { phone: dto.phone }, { partyCode }],
      },
    });
    if (pending) {
      throw new ConflictException('A pending Party Admin registration request already exists for this email, phone, or party code.');
    }
    const request = await this.prisma.partyAdminRegistrationRequest.create({
      data: {
        fullName: dto.fullName,
        email: dto.email,
        phone: dto.phone,
        partyCode,
        partyName: dto.partyName.trim(),
        officialSymbol: dto.officialSymbol || null,
        notes: dto.notes || null,
        passwordHash: await argon2.hash(dto.password),
        status: RegistrationStatus.SUBMITTED,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        action: 'PARTY_ADMIN_REGISTRATION_SUBMITTED',
        entityType: 'PartyAdminRegistrationRequest',
        entityId: request.id,
        metadata: { partyCode, partyName: request.partyName },
      },
    });
    return {
      message: 'Party Admin registration submitted. After Super Admin approval you can sign in with this email and password.',
      requestId: request.id,
      status: 'PENDING',
    };
  }

  async activatePartyAdmin(dto: ActivateInvitationDto) {
    const tokenHash = crypto.createHash('sha256').update(dto.token).digest('hex');
    const invitation = await this.prisma.partyAdminInvitation.findUnique({
      where: { invitationToken: tokenHash },
      include: { user: true, organization: true },
    });
    if (!invitation) throw new NotFoundException('Invalid invitation token.');
    if (invitation.usedAt) throw new BadRequestException('This invitation token has already been used.');
    if (new Date() > invitation.expiresAt) throw new BadRequestException('This invitation token has expired.');
    if (invitation.organization.status !== AccountStatus.ACTIVE) {
      throw new BadRequestException('The political party is not active.');
    }
    const passwordHash = await argon2.hash(dto.password);
    await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.partyAdminInvitation.updateMany({
        where: { id: invitation.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (!claimed.count) throw new BadRequestException('Invitation is no longer available.');
      await tx.user.update({
        where: { id: invitation.userId },
        data: { passwordHash, status: AccountStatus.ACTIVE },
      });
      await tx.auditLog.create({
        data: {
          userId: invitation.userId,
          organizationId: invitation.organizationId,
          action: 'PARTY_ADMIN_ACTIVATED',
          entityType: 'User',
          entityId: invitation.userId,
        },
      });
    });
    return { message: 'Party Admin account activated. You can now log in.', email: invitation.user.email };
  }

  async activateCandidate(dto: ActivateInvitationDto) {
    const tokenHash = crypto.createHash('sha256').update(dto.token).digest('hex');
    const invitation = await this.prisma.candidateInvitation.findUnique({
      where: { invitationToken: tokenHash },
      include: { organization: true, contest: { include: { constituency: true } } },
    });
    if (!invitation) throw new NotFoundException('Invalid invitation token.');
    if (invitation.usedAt) throw new BadRequestException('This invitation token has already been used.');
    if (new Date() > invitation.expiresAt) throw new BadRequestException('This invitation token has expired.');
    if (invitation.organization.status !== AccountStatus.ACTIVE) {
      throw new BadRequestException('The inviting party is not active.');
    }
    const existingUser = await this.prisma.user.findFirst({
      where: { OR: [{ email: invitation.email }, { phone: invitation.phone }] },
    });
    if (existingUser) throw new ConflictException('An account with this email or phone number already exists.');
    const passwordHash = await argon2.hash(dto.password);
    return this.prisma.$transaction(async (tx) => {
      const claimed = await tx.candidateInvitation.updateMany({
        where: { id: invitation.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (!claimed.count) throw new BadRequestException('Invitation is no longer available.');
      const user = await tx.user.create({
        data: {
          email: invitation.email,
          phone: invitation.phone,
          fullName: invitation.fullName,
          passwordHash,
          role: UserRole.CANDIDATE,
          status: AccountStatus.ACTIVE,
          organizationId: invitation.organizationId,
        },
      });
      const profile = await tx.candidateProfile.create({
        data: {
          userId: user.id,
          organizationId: invitation.organizationId,
          assignedContestId: invitation.contestId,
          electoralSymbol: invitation.electoralSymbol,
        },
      });
      const nextBallotNumber =
        ((await tx.contestCandidate.aggregate({ where: { contestId: invitation.contestId }, _max: { ballotNumber: true } }))._max.ballotNumber ?? 0) + 1;
      await tx.contestCandidate.create({
        data: {
          contestId: invitation.contestId,
          candidateProfileId: profile.id,
          candidateName: user.fullName,
          partyName: invitation.organization.name,
          partySymbol: invitation.electoralSymbol || invitation.organization.officialSymbol || 'Party Symbol',
          ballotNumber: nextBallotNumber,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: user.id,
          organizationId: invitation.organizationId,
          action: 'CANDIDATE_ACTIVATED',
          entityType: 'User',
          entityId: user.id,
          metadata: { contestId: invitation.contestId, invitationId: invitation.id },
        },
      });
      return {
        message: 'Candidate account activated. You can now log in.',
        email: user.email,
        userId: user.id,
      };
    }, { isolationLevel: 'Serializable' }).catch((error) => {
      if (['P2002', 'P2034'].includes(error.code)) throw new ConflictException('Candidate or contest changed. Refresh and try again.');
      throw error;
    });
  }

  async activateAgent(dto: ActivateAgentDto) {
    // 1. Hash incoming raw token to compare against SHA-256 database index
    const tokenHash = crypto.createHash('sha256').update(dto.token).digest('hex');

    const invitation = await this.prisma.pollingAgentInvitation.findUnique({
      where: { invitationToken: tokenHash },
      include: {
        organization: true,
        pollingStation: true,
        contest: true,
      },
    });

    if (!invitation) {
      throw new NotFoundException('Invalid invitation token.');
    }

    if (invitation.usedAt) {
      throw new BadRequestException('This invitation token has already been used.');
    }

    if (new Date() > invitation.expiresAt) {
      throw new BadRequestException('This invitation token has expired.');
    }

    if (invitation.organization.status !== AccountStatus.ACTIVE) {
      throw new BadRequestException('Inviting party organization is currently inactive.');
    }

    // 2. Hash agent password
    const passwordHash = await argon2.hash(dto.password);

    // 3. Create or activate User within transaction
    return await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.pollingAgentInvitation.updateMany({
        where: { id: invitation.id, usedAt: null, expiresAt: { gt: new Date() }, organization: { status: AccountStatus.ACTIVE } },
        data: { usedAt: new Date() },
      });
      if (!claimed.count) throw new BadRequestException('Invitation is no longer available.');

      // Create user record with POLLING_AGENT role and ACTIVE status
      const user = await tx.user.create({
        data: {
          email: invitation.emailOrPhone.includes('@') ? invitation.emailOrPhone : `${invitation.id.slice(0, 8)}@agent.electioncommand.internal`,
          phone: invitation.emailOrPhone.includes('@') ? null : invitation.emailOrPhone,
          fullName: `Polling Agent (${invitation.pollingStation.stationNumber})`,
          passwordHash,
          role: UserRole.POLLING_AGENT,
          status: AccountStatus.ACTIVE,
          organizationId: invitation.organizationId,
        },
      });

      // Create contest-specific PollingAgentAssignment
      await tx.pollingAgentAssignment.create({
        data: {
          organizationId: invitation.organizationId,
          userId: user.id,
          pollingStationId: invitation.pollingStationId,
          contestId: invitation.contestId,
          assignedByUserId: invitation.createdByUserId,
          isPrimary: true,
          status: AccountStatus.ACTIVE,
        },
      });

      // Log activation in AuditLog
      await tx.auditLog.create({
        data: {
          userId: user.id,
          organizationId: invitation.organizationId,
          action: 'POLLING_AGENT_ACTIVATED',
          entityType: 'User',
          entityId: user.id,
          metadata: {
            invitationId: invitation.id,
            pollingStationId: invitation.pollingStationId,
            contestId: invitation.contestId,
          },
        },
      });

      return {
        message: 'Polling Agent account successfully activated. You can now log in.',
        userId: user.id,
        email: user.email,
        stationNumber: invitation.pollingStation.stationNumber,
      };
    });
  }

  private async generateTokens(userId: string, email: string, role: string, organizationId: string | null, sid: string) {
    const payload: JwtPayload = { sub: userId, email, role, organizationId, sid };

    const accessSecret =
      this.configService.getOrThrow<string>('JWT_ACCESS_SECRET');
    const refreshSecret =
      this.configService.getOrThrow<string>('JWT_REFRESH_SECRET');

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(payload, {
        secret: accessSecret,
        expiresIn: (this.configService.get<string>('JWT_ACCESS_EXPIRATION') || '15m') as any,
      }),
      this.jwtService.signAsync(payload, {
        secret: refreshSecret,
        jwtid: crypto.randomUUID(),
        expiresIn: (this.configService.get<string>('JWT_REFRESH_EXPIRATION') || '7d') as any,
      }),
    ]);

    return { accessToken, refreshToken };
  }

}
