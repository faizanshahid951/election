import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { AccountStatus } from '@prisma/client';
import { endSessionIfLimited } from './session-policy';
import { PrincipalCache } from './principal-cache';
import { SessionSockets } from '../common/session-sockets';

export interface JwtPayload {
  sub: string;
  sid: string;
  email: string;
  role: string;
  organizationId?: string | null;
  purpose?: 'PASSWORD_SETUP';
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private prisma: PrismaService,
    private sockets: SessionSockets,
    private principals: PrincipalCache,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
    });
  }

  async validate(payload: JwtPayload) {
    const sid = payload.sid || '';
    const purpose = payload.purpose || '';
    const cached = this.principals.get(payload.sub, sid, purpose);
    if (cached) return cached;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const stamp = this.principals.stamp(payload.sub, payload.organizationId);
      const value = await this.loadPrincipal(payload);
      const organizationId = (value as { organizationId?: string | null }).organizationId ?? payload.organizationId ?? null;
      if (this.principals.set(payload.sub, sid, purpose, value, stamp, organizationId)) return value;
    }
    return this.loadPrincipal(payload);
  }

  private async loadPrincipal(payload: JwtPayload) {
    // Authoritative Server-side Revalidation:
    // Re-query PostgreSQL to ensure the user still exists and status is ACTIVE
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: {
        organization: true,
        candidateProfile: true,
      },
    });

    if (!user) {
      throw new UnauthorizedException('Authentication failed: User record no longer exists.');
    }

    if (user.role !== 'SUPER_ADMIN' && !user.organization) throw new UnauthorizedException();

    if (user.organizationId && user.organization) {
      if (user.organization.status !== AccountStatus.ACTIVE) {
        throw new UnauthorizedException(
          `Political Party '${user.organization.name}' is currently ${user.organization.status}. Access blocked.`,
        );
      }
    }

    if (payload.purpose === 'PASSWORD_SETUP') {
      const challenge = await this.prisma.temporaryCredential.findFirst({
        where: {
          userId: user.id,
          challengeSid: payload.sid,
          replacedAt: null,
          invalidatedAt: null,
          expiresAt: { gt: new Date() },
        },
      });
      if (!challenge) {
        throw new UnauthorizedException('Password setup session has ended.');
      }
      return { ...user, mustChangePassword: true, setupOnly: true };
    }

    if (!payload.sid || !user.refreshTokenHash?.startsWith(payload.sid + ':')) {
      throw new UnauthorizedException('Session has ended.');
    }
    if (await endSessionIfLimited(this.prisma, user)) {
      this.sockets.disconnectUser(user.id);
      throw new UnauthorizedException('Session has ended.');
    }
    if (user.status !== AccountStatus.ACTIVE) {
      this.sockets.disconnectUser(user.id);
      throw new UnauthorizedException(`Account is not active (Status: ${user.status}). Operational access blocked.`);
    }
    const pendingTemp = await this.prisma.temporaryCredential.findFirst({
      where: { userId: user.id, replacedAt: null, invalidatedAt: null },
    });
    if (pendingTemp) {
      throw new UnauthorizedException('Temporary password must be replaced before operational access.');
    }

    return { ...user, mustChangePassword: false, setupOnly: false };
  }
}
