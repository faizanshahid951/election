import {
  Injectable,
  Logger,
  UnauthorizedException,
  BadRequestException,
  ConflictException,
  NotFoundException,
  GoneException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { SessionSockets } from '../common/session-sockets';
import { PrincipalCache } from './principal-cache';
import {
  LoginDto,
  RegisterCandidateDto,
  RegisterPartyAdminDto,
  RegisterAgentDto,
  ActivateInvitationDto,
  ActivateAgentDto,
  ForgotPasswordDto,
  SetupAccountDto,
  ValidateResetTokenDto,
  ResetPasswordDto,
  ChangePasswordDto,
} from './dto/auth.dto';
import { isStrongPassword, PASSWORD_POLICY_MESSAGE } from './password-policy';
import { hashSecret } from './token-hash';
import { normalizeAgentPhone, readInvitationContact } from '../common/phone-number';
import { CONSTITUENCY_TAKEN, lockPartyConstituencies, partyConstituencyOccupant, reservePartyConstituency } from '../party/constituency-seat';
import { MailService } from '../mail/mail.service';
import { JwtPayload } from './jwt.strategy';
import { AccountStatus, RegistrationStatus, UserRole } from '@prisma/client';
import { writeAuthAudit } from './auth-audit';
import {
  ACTIVITY_WRITE_MS,
  endSessionIfLimited,
  sessionDeadlines,
  sessionLimit,
} from './session-policy';

const PASSWORD_RESET_GENERIC =
  'If an account exists for this email, password reset instructions will be sent.';

@Injectable()
export class AuthService {
  private readonly resetTtlMinutes = 20;
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private prisma: PrismaService,
    private jwtService: JwtService,
    private configService: ConfigService,
    private sockets: SessionSockets,
    private principals: PrincipalCache,
    private mail: MailService,
  ) {}

  async login(loginDto: LoginDto, request?: { ip?: string | null; userAgent?: string | null }) {
    const { emailOrPhone, password } = loginDto;
    const identifier = emailOrPhone.trim();
    const identifierLower = identifier.toLowerCase();

    const accountInclude = { organization: true, candidateProfile: true } as const;
    let user = await this.prisma.user.findFirst({
      where: { OR: [{ email: identifierLower }, { username: identifierLower }] },
      include: accountInclude,
    });
    if (!user && identifier) {
      const phoneMatches = await this.prisma.user.findMany({
        where: { phone: identifier },
        include: accountInclude,
        take: 2,
      });
      if (phoneMatches.length === 1) user = phoneMatches[0];
    }

    if (!user) {
      await this.noteAuth('SIGN_IN_FAILED', null, request, 'failed', identifier, this.attemptLabel(identifier));
      const pendingMessage = await this.pendingAccessMessage(identifierLower);
      if (pendingMessage) throw new UnauthorizedException(pendingMessage);
      throw new UnauthorizedException('Invalid credentials.');
    }

    const isPasswordValid = await argon2.verify(user.passwordHash, password);
    if (!isPasswordValid) {
      await this.noteAuth('SIGN_IN_FAILED', user, request, 'failed', identifier);
      throw new UnauthorizedException('Invalid credentials.');
    }

    if (user.role !== UserRole.SUPER_ADMIN && user.organization?.status !== AccountStatus.ACTIVE) {
      await this.noteAuth('SIGN_IN_FAILED', user, request, 'failed', identifier);
      throw new UnauthorizedException(
        `Party account is '${user.organization?.status}'. Contact Super Administrator.`,
      );
    }

    const temp = await this.prisma.temporaryCredential.findFirst({
      where: { userId: user.id, replacedAt: null, invalidatedAt: null },
      orderBy: { createdAt: 'desc' },
    });
    if (temp) {
      return this.beginPasswordSetup(user, temp, password);
    }

    if (user.status !== AccountStatus.ACTIVE) {
      await this.noteAuth('SIGN_IN_FAILED', user, request, 'failed', identifier);
      throw new UnauthorizedException(
        `Account cannot log in: current status is '${user.status}'. Requires activation or approval.`,
      );
    }

    const session = await this.issueOperationalSession(user);
    await this.noteAuth('SIGNED_IN', user, request, 'signed_in', identifier);
    return session;
  }

  async completeFirstPassword(user: { id: string; email: string; username?: string | null; setupOnly?: boolean }, dto: ChangePasswordDto) {
    if (!user.setupOnly) {
      throw new UnauthorizedException('This endpoint is only for replacing a temporary password.');
    }
    if (dto.password !== dto.confirmPassword) {
      throw new BadRequestException('Passwords do not match.');
    }
    this.requireNewPassword(dto.password);
    if (user.username && dto.password.toLowerCase() === user.username.toLowerCase()) {
      throw new BadRequestException('Password cannot match your username.');
    }
    if (dto.password.toLowerCase() === user.email.toLowerCase()) {
      throw new BadRequestException('Password cannot match your email.');
    }

    await this.prisma.$transaction(async (tx) => {
      const credential = await tx.temporaryCredential.findFirst({
        where: {
          userId: user.id,
          replacedAt: null,
          invalidatedAt: null,
          expiresAt: { gt: new Date() },
        },
        orderBy: { createdAt: 'desc' },
      });
      if (!credential) {
        throw new UnauthorizedException('Temporary credential is no longer valid.');
      }
      const reused = await argon2.verify(credential.passwordHash, dto.password);
      if (reused) {
        throw new BadRequestException('Choose a new password. The temporary password cannot be reused.');
      }
      const passwordHash = await argon2.hash(dto.password);
      const replaced = await tx.temporaryCredential.updateMany({
        where: { id: credential.id, replacedAt: null, invalidatedAt: null },
        data: { replacedAt: new Date(), challengeSid: null },
      });
      if (replaced.count !== 1) {
        throw new ConflictException('Temporary credential was already replaced.');
      }
      await tx.temporaryCredential.updateMany({
        where: { userId: user.id, id: { not: credential.id }, replacedAt: null, invalidatedAt: null },
        data: { invalidatedAt: new Date(), challengeSid: null },
      });
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          status: AccountStatus.ACTIVE,
          refreshTokenHash: null,
          previousRefreshTokenHash: null,
          refreshRotatedAt: null,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: user.id,
          action: 'TEMPORARY_PASSWORD_REPLACED',
          entityType: 'User',
          entityId: user.id,
          metadata: { sessionsRevoked: true },
        },
      });
    });

    this.sockets.disconnectUser(user.id);
    const fresh = await this.prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      include: { organization: true, candidateProfile: true },
    });
    return this.issueOperationalSession(fresh);
  }

  async refreshToken(presented: string) {
    const refreshSecret = this.configService.getOrThrow<string>('JWT_REFRESH_SECRET');
    let decoded: JwtPayload;
    try {
      decoded = this.jwtService.verify(presented, { secret: refreshSecret });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: decoded.sub },
      include: { organization: { select: { status: true } } },
    });
    if (!user?.refreshTokenHash) {
      throw new UnauthorizedException('Invalid or expired refresh token.');
    }
    if (await endSessionIfLimited(this.prisma, user)) {
      this.sockets.disconnectUser(user.id);
      throw new UnauthorizedException('Session has ended.');
    }

    const separator = user.refreshTokenHash.indexOf(':');
    const sessionId = separator < 0 ? '' : user.refreshTokenHash.slice(0, separator);
    const tokenHash = separator < 0 ? '' : user.refreshTokenHash.slice(separator + 1);
    if (!decoded.sid || decoded.sid !== sessionId || !tokenHash) {
      throw new UnauthorizedException('Invalid or expired refresh token.');
    }

    const isRefreshMatch = await argon2.verify(tokenHash, presented).catch(() => false);
    if (!isRefreshMatch) {
      await this.clearSession(user.id);
      throw new UnauthorizedException('Security Alert: Refresh token replay detected. Session revoked.');
    }

    if (user.status !== AccountStatus.ACTIVE ||
        (user.role !== UserRole.SUPER_ADMIN && user.organization?.status !== AccountStatus.ACTIVE)) {
      throw new UnauthorizedException('Account or organization is inactive.');
    }

    const tokens = await this.generateTokens(user.id, user.email, user.role, user.organizationId, sessionId);
    const rotated = await this.prisma.user.updateMany({
      where: { id: user.id, refreshTokenHash: user.refreshTokenHash },
      data: {
        refreshTokenHash: sessionId + ':' + await argon2.hash(tokens.refreshToken),
        previousRefreshTokenHash: tokenHash,
        refreshRotatedAt: new Date(),
      },
    });
    if (rotated.count !== 1) {
      throw new ConflictException('Refresh already completed.');
    }

    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      session: sessionDeadlines(user),
    };
  }

  async recordActivity(userId: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user?.refreshTokenHash) throw new UnauthorizedException('Session has ended.');
    if (await endSessionIfLimited(this.prisma, user)) {
      this.sockets.disconnectUser(user.id);
      throw new UnauthorizedException('Session has ended.');
    }
    const elapsed = Date.now() - (user.lastUserActivityAt?.getTime() || 0);
    if (elapsed >= ACTIVITY_WRITE_MS) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { lastUserActivityAt: new Date() },
      });
    }
    const fresh = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (sessionLimit(fresh) !== 'ok') throw new UnauthorizedException('Session has ended.');
    return { ok: true, session: sessionDeadlines(fresh) };
  }

  async logoutRequest(authorization?: string, refreshToken?: string, request?: { ip?: string | null; userAgent?: string | null }) {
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
    if (userId) {
      const account = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true, fullName: true, role: true, organizationId: true },
      });
      await this.clearSession(userId);
      if (account) await this.noteAuth('SIGNED_OUT', account, request, 'signed_out', account.id);
    }
    return { success: true, message: 'Logged out successfully.' };
  }

  private attemptLabel(identifier: string) {
    const text = identifier.trim().replace(/[\u0000-\u001f]/g, '');
    if (!text || text.length > 120) return null;
    return text;
  }

  private async noteAuth(
    action: 'SIGNED_IN' | 'SIGN_IN_FAILED' | 'SIGNED_OUT',
    account: { id: string; fullName: string; role: UserRole; organizationId: string | null } | null,
    request: { ip?: string | null; userAgent?: string | null } | undefined,
    outcome: string,
    rateKey: string,
    actorName?: string | null,
  ) {
    try {
      await writeAuthAudit(this.prisma, {
        action,
        userId: account?.id || null,
        organizationId: account?.organizationId || null,
        role: account?.role || null,
        actorName: account?.fullName || actorName || null,
        outcome,
        ip: request?.ip,
        userAgent: request?.userAgent,
        rateKey,
      });
    } catch {
      this.logger.error('Authentication audit could not be recorded.');
    }
  }

  private async clearSession(userId: string) {
    await this.prisma.user.updateMany({
      where: { id: userId },
      data: { refreshTokenHash: null, previousRefreshTokenHash: null, refreshRotatedAt: null },
    });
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

  async registerCandidate(_dto: RegisterCandidateDto) {
    throw new GoneException(
      'Public candidate registration is closed. Candidate accounts are created by an authorized Party Admin.',
    );
  }

  async registerAgent(_dto: RegisterAgentDto) {
    throw new GoneException(
      'Public polling agent registration is closed. Polling agent accounts are created by an authorized Candidate.',
    );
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
      this.requireNewPassword(dto.password);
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

  async registerPartyAdmin(_dto: RegisterPartyAdminDto) {
    throw new GoneException(
      'Public Party Admin registration is closed. Party organizations are created by a Super Admin.',
    );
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
    this.requireNewPassword(dto.password);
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
      where: { email: invitation.email },
    });
    if (existingUser) throw new ConflictException('An account with this email already exists.');
    this.requireNewPassword(dto.password);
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
      await reservePartyConstituency(tx, {
        organizationId: invitation.organizationId,
        electionId: invitation.contest.constituency.electionId,
        constituencyId: invitation.contest.constituencyId,
        candidateProfileId: profile.id,
        exceptProfileId: profile.id,
        exceptInvitationId: invitation.id,
      });
      await tx.candidateContestRegistration.create({
        data: { candidateProfileId: profile.id, contestId: invitation.contestId },
      });
      const nextBallotNumber =
        ((await tx.contestCandidate.aggregate({ where: { contestId: invitation.contestId, managedByOrganizationId: invitation.organizationId }, _max: { ballotNumber: true } }))._max.ballotNumber ?? 0) + 1;
      await tx.contestCandidate.create({
        data: {
          contestId: invitation.contestId,
          candidateProfileId: profile.id,
          candidateName: user.fullName,
          partyName: invitation.organization.name,
          partySymbol: invitation.electoralSymbol || invitation.organization.officialSymbol || 'Party Symbol',
          ballotNumber: nextBallotNumber,
          managedByOrganizationId: invitation.organizationId,
          affiliation: 'OWN_PARTY',
          isIndependent: false,
          rosterStatus: 'ACTIVE',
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

    this.requireNewPassword(dto.password);
    const passwordHash = await argon2.hash(dto.password);

    // 3. Create or activate User within transaction
    return await this.prisma.$transaction(async (tx) => {
      const claimed = await tx.pollingAgentInvitation.updateMany({
        where: { id: invitation.id, usedAt: null, expiresAt: { gt: new Date() }, organization: { status: AccountStatus.ACTIVE } },
        data: { usedAt: new Date() },
      });
      if (!claimed.count) throw new BadRequestException('Invitation is no longer available.');

      const contact = readInvitationContact(invitation.emailOrPhone);
      let phone: string;
      try {
        phone = normalizeAgentPhone(contact.phone);
      } catch {
        throw new BadRequestException('This invitation does not include a valid phone number.');
      }
      const user = await tx.user.create({
        data: {
          email: contact.email || `${invitation.id.slice(0, 8)}@agent.electioncommand.internal`,
          phone,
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

  async validateSetupToken(token: string) {
    const record = await this.findActiveSetupRecord(token);
    if (!record) throw new BadRequestException('This setup link is invalid or has expired.');
    return { valid: true };
  }

  async completeAccountSetup(dto: SetupAccountDto) {
    if (dto.password !== dto.confirmPassword) throw new BadRequestException('Passwords do not match.');
    this.requireNewPassword(dto.password);
    const tokenHash = hashSecret(dto.token);
    const passwordHash = await argon2.hash(dto.password);
    const userId = await this.prisma.$transaction(async (tx) => {
      const record = await tx.accountSetupToken.findFirst({
        where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } },
      });
      if (!record) throw new BadRequestException('This setup link is invalid or has expired.');
      const consumed = await tx.accountSetupToken.updateMany({
        where: { id: record.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      if (consumed.count !== 1) throw new BadRequestException('This setup link is invalid or has expired.');
      const profile = await tx.candidateProfile.findUnique({
        where: { userId: record.userId },
        include: {
          contestRegistrations: { include: { contest: { select: { constituencyId: true, constituency: { select: { electionId: true } } } } } },
          assignedContest: { select: { constituencyId: true, constituency: { select: { electionId: true } } } },
        },
      });
      if (profile) {
        const seats = new Map<string, { electionId: string; constituencyId: string }>();
        for (const row of profile.contestRegistrations) {
          seats.set(row.contest.constituencyId, {
            electionId: row.contest.constituency.electionId,
            constituencyId: row.contest.constituencyId,
          });
        }
        if (profile.assignedContest) {
          seats.set(profile.assignedContest.constituencyId, {
            electionId: profile.assignedContest.constituency.electionId,
            constituencyId: profile.assignedContest.constituencyId,
          });
        }
        await lockPartyConstituencies(tx, profile.organizationId, [...seats.keys()]);
        for (const seat of seats.values()) {
          const occupant = await partyConstituencyOccupant(tx, {
            organizationId: profile.organizationId,
            electionId: seat.electionId,
            constituencyId: seat.constituencyId,
            exceptProfileId: profile.id,
          });
          if (occupant) throw new ConflictException(CONSTITUENCY_TAKEN);
        }
      }
      await tx.accountSetupToken.updateMany({
        where: { userId: record.userId, usedAt: null },
        data: { usedAt: new Date() },
      });
      await tx.user.update({
        where: { id: record.userId },
        data: { passwordHash, status: 'ACTIVE' },
      });
      await tx.temporaryCredential.updateMany({
        where: { userId: record.userId, consumedAt: null, invalidatedAt: null },
        data: { invalidatedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          userId: record.userId,
          action: 'ACCOUNT_SETUP_COMPLETED',
          entityType: 'User',
          entityId: record.userId,
          metadata: { channel: 'setup-link' },
        },
      });
      return record.userId;
    });
    return { message: 'Password set. You can sign in.', userId };
  }

  private findActiveSetupRecord(rawToken: string) {
    return this.prisma.accountSetupToken.findFirst({
      where: { tokenHash: hashSecret(rawToken), usedAt: null, expiresAt: { gt: new Date() } },
    });
  }

  async forgotPassword(dto: ForgotPasswordDto) {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { organization: { select: { status: true } } },
    });

    if (user && this.isEligibleForPasswordReset(user)) {
      const rawToken = crypto.randomBytes(32).toString('base64url');
      const tokenHash = this.hashResetToken(rawToken);
      const expiresAt = new Date(Date.now() + this.resetTtlMinutes * 60 * 1000);

      await this.prisma.$transaction(async (tx) => {
        await tx.passwordResetToken.updateMany({
          where: { userId: user.id, usedAt: null },
          data: { usedAt: new Date() },
        });
        await tx.passwordResetToken.create({
          data: { userId: user.id, tokenHash, expiresAt },
        });
      });

      const resetUrl = `${this.mail.appPublicUrl()}/reset-password?token=${encodeURIComponent(rawToken)}`;
      const mailResult = await this.mail.sendPasswordReset({
        to: user.email,
        fullName: user.fullName,
        resetUrl,
        expiresMinutes: this.resetTtlMinutes,
      });

      if (!mailResult.delivered) {
        this.logger.warn(
          `Password reset email not delivered for user ${user.id} via ${mailResult.provider}${mailResult.error ? `: ${mailResult.error}` : ''}`,
        );
      }

      await this.prisma.auditLog.create({
        data: {
          userId: user.id,
          organizationId: user.organizationId,
          action: 'PASSWORD_RESET_REQUESTED',
          entityType: 'User',
          entityId: user.id,
          metadata: {
            channel: 'email',
            provider: mailResult.provider,
            delivered: mailResult.delivered,
          },
        },
      });
    }

    return { message: PASSWORD_RESET_GENERIC };
  }

  async validateResetToken(dto: ValidateResetTokenDto) {
    const record = await this.findActiveResetRecord(dto.token);
    if (!record || !this.isEligibleForPasswordReset(record.user)) {
      throw new BadRequestException('This reset link is invalid or has expired.');
    }
    return { valid: true };
  }

  async resetPassword(dto: ResetPasswordDto) {
    if (dto.password !== dto.confirmPassword) {
      throw new BadRequestException('Passwords do not match.');
    }
    this.requireNewPassword(dto.password);

    const tokenHash = this.hashResetToken(dto.token);
    let userIdToDisconnect: string | null = null;

    await this.prisma.$transaction(async (tx) => {
      const record = await tx.passwordResetToken.findFirst({
        where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } },
        include: { user: { include: { organization: { select: { status: true } } } } },
      });
      if (!record || !this.isEligibleForPasswordReset(record.user)) {
        throw new BadRequestException('This reset link is invalid or has expired.');
      }

      const consumed = await tx.passwordResetToken.updateMany({
        where: { id: record.id, usedAt: null, expiresAt: { gt: new Date() } },
        data: { usedAt: new Date() },
      });
      if (consumed.count !== 1) {
        throw new BadRequestException('This reset link has already been used.');
      }

      const passwordHash = await argon2.hash(dto.password);
      await tx.user.update({
        where: { id: record.userId },
        data: { passwordHash, refreshTokenHash: null, previousRefreshTokenHash: null, refreshRotatedAt: null },
      });
      await tx.auditLog.create({
        data: {
          userId: record.userId,
          organizationId: record.user.organizationId,
          action: 'PASSWORD_RESET_COMPLETED',
          entityType: 'User',
          entityId: record.userId,
          metadata: { sessionsRevoked: true },
        },
      });
      userIdToDisconnect = record.userId;
    });

    if (userIdToDisconnect) {
      this.sockets.disconnectUser(userIdToDisconnect);
    }

    return {
      message: 'Your password has been reset successfully. You can now sign in using your new password.',
    };
  }

  private requireNewPassword(password: string) {
    if (!isStrongPassword(password)) {
      throw new BadRequestException(PASSWORD_POLICY_MESSAGE);
    }
  }

  private hashResetToken(raw: string) {
    return crypto.createHash('sha256').update(raw).digest('hex');
  }

  private async findActiveResetRecord(rawToken: string) {
    const tokenHash = this.hashResetToken(rawToken);
    return this.prisma.passwordResetToken.findFirst({
      where: { tokenHash, usedAt: null, expiresAt: { gt: new Date() } },
      include: { user: { include: { organization: { select: { status: true } } } } },
    });
  }

  private isEligibleForPasswordReset(user: {
    status: AccountStatus;
    role: UserRole;
    organization?: { status: AccountStatus } | null;
  }) {
    if (user.status !== AccountStatus.ACTIVE) return false;
    if (user.role !== UserRole.SUPER_ADMIN && user.organization?.status !== AccountStatus.ACTIVE) return false;
    return true;
  }

  private async beginPasswordSetup(
    user: {
      id: string;
      email: string;
      username: string | null;
      fullName: string;
      role: UserRole;
      status: AccountStatus;
      organizationId: string | null;
      organization?: { name: string } | null;
      candidateProfile: { id: string; assignedContestId: string | null; electoralSymbol: string | null } | null;
    },
    temp: { id: string; expiresAt: Date; consumedAt: Date | null; passwordHash: string },
    password: string,
  ) {
    const matchesTemp = await argon2.verify(temp.passwordHash, password);
    if (!matchesTemp) {
      throw new UnauthorizedException('Invalid credentials.');
    }
    if (temp.expiresAt.getTime() <= Date.now()) {
      throw new UnauthorizedException('This temporary password has expired. Ask your Party Admin to resend credentials.');
    }
    if (temp.consumedAt) {
      throw new UnauthorizedException(
        'This temporary password has already been used. Ask your Party Admin to resend credentials.',
      );
    }
    const challengeSid = crypto.randomUUID();
    await this.prisma.$transaction(async (tx) => {
      const consumed = await tx.temporaryCredential.updateMany({
        where: { id: temp.id, consumedAt: null, replacedAt: null, invalidatedAt: null },
        data: { consumedAt: new Date(), challengeSid },
      });
      if (consumed.count !== 1) {
        throw new UnauthorizedException(
          'This temporary password has already been used. Ask your Party Admin to resend credentials.',
        );
      }
      await tx.user.update({
        where: { id: user.id },
        data: {
          lastLoginAt: new Date(),
          refreshTokenHash: null,
          previousRefreshTokenHash: null,
          refreshRotatedAt: null,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: user.id,
          organizationId: user.organizationId,
          action: 'TEMPORARY_PASSWORD_CHALLENGE_STARTED',
          entityType: 'User',
          entityId: user.id,
          metadata: {},
        },
      });
    });
    this.sockets.disconnectUser(user.id);
    const setupToken = await this.jwtService.signAsync(
      {
        sub: user.id,
        email: user.email,
        role: user.role,
        organizationId: user.organizationId,
        sid: challengeSid,
        purpose: 'PASSWORD_SETUP',
      } satisfies JwtPayload,
      {
        secret: this.configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
        expiresIn: '30m',
      },
    );
    return {
      mustChangePassword: true,
      setupToken,
      user: {
        ...this.publicUser(user),
        mustChangePassword: true,
      },
    };
  }

  private async issueOperationalSession(user: {
    id: string;
    email: string;
    username?: string | null;
    fullName: string;
    role: UserRole;
    status: AccountStatus;
    organizationId: string | null;
    organization?: { name: string } | null;
    candidateProfile: { id: string; assignedContestId: string | null; electoralSymbol: string | null } | null;
  }) {
    this.sockets.disconnectUser(user.id);
    const sessionId = crypto.randomUUID();
    const now = new Date();
    const tokens = await this.generateTokens(user.id, user.email, user.role, user.organizationId, sessionId);
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        lastLoginAt: now,
        sessionStartedAt: now,
        lastUserActivityAt: now,
        previousRefreshTokenHash: null,
        refreshRotatedAt: null,
        refreshTokenHash: sessionId + ':' + await argon2.hash(tokens.refreshToken),
      },
    });
    this.principals.invalidateUser(user.id);
    return {
      mustChangePassword: false,
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      session: sessionDeadlines({ sessionStartedAt: now, lastUserActivityAt: now }),
      user: this.publicUser({ ...user, lastLoginAt: now }),
    };
  }

  private publicUser(user: {
    id: string;
    email: string;
    username?: string | null;
    fullName: string;
    role: UserRole;
    status: AccountStatus;
    organizationId: string | null;
    organization?: { name: string; code?: string | null } | null;
    phone?: string | null;
    lastLoginAt?: Date | string | null;
    candidateProfile: { id: string; assignedContestId: string | null; electoralSymbol: string | null } | null;
  }) {
    return {
      id: user.id,
      email: user.email,
      username: user.username || null,
      fullName: user.fullName,
      role: user.role,
      status: user.status,
      mustChangePassword: false,
      organizationId: user.organizationId,
      organizationName: user.organization?.name || null,
      organizationCode: user.organization?.code || null,
      phone: user.phone || null,
      lastLoginAt: user.lastLoginAt ? new Date(user.lastLoginAt).toISOString() : null,
      candidateProfile: user.candidateProfile
        ? {
            id: user.candidateProfile.id,
            assignedContestId: user.candidateProfile.assignedContestId,
            electoralSymbol: user.candidateProfile.electoralSymbol,
          }
        : null,
    };
  }

  private async generateTokens(
    userId: string,
    email: string,
    role: string,
    organizationId: string | null,
    sid: string,
  ) {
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
