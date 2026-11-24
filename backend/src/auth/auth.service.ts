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
import {
  LoginDto,
  RefreshTokenDto,
  RegisterCandidateDto,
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

    if (user.organizationId && user.organization?.status !== AccountStatus.ACTIVE) {
      throw new UnauthorizedException(
        `Party account is '${user.organization?.status}'. Contact Super Administrator.`,
      );
    }

    const tokens = await this.generateTokens(user.id, user.email, user.role, user.organizationId);
    await this.updateRefreshToken(user.id, tokens.refreshToken);

    // Update lastLoginAt
    await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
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
        this.configService.get<string>('JWT_REFRESH_SECRET') ||
        'dev_refresh_secret_election_command_super_long_random_key_456';

      const decoded = this.jwtService.verify(dto.refreshToken, { secret: refreshSecret });
      const user = await this.prisma.user.findUnique({
        where: { id: decoded.sub },
      });

      if (!user || !user.refreshTokenHash) {
        throw new UnauthorizedException('Invalid refresh session.');
      }

      const isRefreshMatch = await argon2.verify(user.refreshTokenHash, dto.refreshToken);
      if (!isRefreshMatch) {
        // Refresh token replay attack detected: Invalidate stored token immediately to lock out compromise
        await this.prisma.user.update({
          where: { id: user.id },
          data: { refreshTokenHash: null },
        });
        throw new UnauthorizedException('Security Alert: Refresh token replay detected. Session revoked.');
      }

      if (user.status !== AccountStatus.ACTIVE) {
        throw new UnauthorizedException('Account is not active.');
      }

      const tokens = await this.generateTokens(user.id, user.email, user.role, user.organizationId);
      await this.updateRefreshToken(user.id, tokens.refreshToken);

      return tokens;
    } catch (e) {
      throw new UnauthorizedException('Invalid or expired refresh token.');
    }
  }

  async logout(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { refreshTokenHash: null },
    });
    return { success: true, message: 'Logged out successfully.' };
  }

  async registerCandidate(dto: RegisterCandidateDto) {
    // 1. Verify organization exists and is active
    const org = await this.prisma.organization.findUnique({
      where: { id: dto.organizationId },
    });
    if (!org || org.status !== AccountStatus.ACTIVE) {
      throw new BadRequestException('Requested political party does not exist or is inactive.');
    }

    // 2. Check for existing email or phone
    const existingUser = await this.prisma.user.findFirst({
      where: { OR: [{ email: dto.email }, { phone: dto.phone }] },
    });
    if (existingUser) {
      throw new ConflictException('An account with this email or phone number already exists.');
    }

    const existingReq = await this.prisma.candidateRegistrationRequest.findFirst({
      where: {
        OR: [{ email: dto.email }, { phone: dto.phone }],
        status: RegistrationStatus.SUBMITTED,
      },
    });
    if (existingReq) {
      throw new ConflictException('A pending candidate registration request already exists.');
    }

    // 3. Hash password securely with Argon2
    const passwordHash = await argon2.hash(dto.password);

    // 4. Save registration request record with SUBMITTED status
    const request = await this.prisma.candidateRegistrationRequest.create({
      data: {
        organizationId: dto.organizationId,
        fullName: dto.fullName,
        email: dto.email,
        phone: dto.phone,
        passwordHash,
        requestedElectionId: dto.requestedElectionId,
        requestedConstituencyCode: dto.requestedConstituencyCode,
        electoralSymbol: dto.electoralSymbol || null,
        nationalIdNumber: dto.nationalIdNumber || null,
        status: RegistrationStatus.SUBMITTED,
      },
    });

    return {
      message: 'Candidate registration request submitted successfully. Pending Party Admin approval.',
      requestId: request.id,
      status: request.status,
    };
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

      // Mark invitation token as used
      await tx.pollingAgentInvitation.update({
        where: { id: invitation.id },
        data: { usedAt: new Date() },
      });

      // Log activation in AuditLog
      await tx.auditLog.create({
        data: {
          userId: user.id,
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

  private async generateTokens(userId: string, email: string, role: string, organizationId?: string | null) {
    const payload: JwtPayload = { sub: userId, email, role, organizationId };

    const accessSecret =
      this.configService.get<string>('JWT_ACCESS_SECRET') ||
      'dev_access_secret_election_command_super_long_random_key_123';
    const refreshSecret =
      this.configService.get<string>('JWT_REFRESH_SECRET') ||
      'dev_refresh_secret_election_command_super_long_random_key_456';

    const [accessToken, refreshToken] = await Promise.all([
      this.jwtService.signAsync(payload, {
        secret: accessSecret,
        expiresIn: (this.configService.get<string>('JWT_ACCESS_EXPIRATION') || '15m') as any,
      }),
      this.jwtService.signAsync(payload, {
        secret: refreshSecret,
        expiresIn: (this.configService.get<string>('JWT_REFRESH_EXPIRATION') || '7d') as any,
      }),
    ]);

    return { accessToken, refreshToken };
  }

  private async updateRefreshToken(userId: string, refreshToken: string) {
    const hash = await argon2.hash(refreshToken);
    await this.prisma.user.update({
      where: { id: userId },
      data: { refreshTokenHash: hash },
    });
  }
}
