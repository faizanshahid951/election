import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { AccountStatus } from '@prisma/client';

export interface JwtPayload {
  sub: string;
  sid: string;
  email: string;
  role: string;
  organizationId?: string | null;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private prisma: PrismaService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_ACCESS_SECRET'),
    });
  }

  async validate(payload: JwtPayload) {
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

    if (!payload.sid || !user.refreshTokenHash?.startsWith(payload.sid + ':')) {
      throw new UnauthorizedException('Session has ended.');
    }
    if (user.role !== 'SUPER_ADMIN' && !user.organization) throw new UnauthorizedException();
    if (user.status !== AccountStatus.ACTIVE) {
      throw new UnauthorizedException(`Account is not active (Status: ${user.status}). Operational access blocked.`);
    }

    // Revalidate Organization status for non-Super-Admin accounts
    if (user.organizationId && user.organization) {
      if (user.organization.status !== AccountStatus.ACTIVE) {
        throw new UnauthorizedException(
          `Political Party '${user.organization.name}' is currently ${user.organization.status}. Access blocked.`,
        );
      }
    }

    return user;
  }
}
