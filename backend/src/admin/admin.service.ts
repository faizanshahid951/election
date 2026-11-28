import {
  Injectable,
  Logger,
  ConflictException,
  NotFoundException,
  BadRequestException,
  ForbiddenException,
  BadGatewayException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as argon2 from 'argon2';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SessionSockets } from '../common/session-sockets';
import { MailService } from '../mail/mail.service';
import { TEMP_PASSWORD_HOURS } from '../auth/temp-password';
import { hashSecret, newSetupSecret } from '../auth/token-hash';
import { allocateUsername } from '../auth/username';
import { CreatePartyDto, UpdatePartyStatusDto } from './dto/admin.dto';
import { AccountStatus, RegistrationStatus, UserRole } from '@prisma/client';

const partyAdminSelect = {
  id: true,
  fullName: true,
  username: true,
  email: true,
  phone: true,
  status: true,
  role: true,
  createdAt: true,
} as const;

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    private prisma: PrismaService,
    private sockets: SessionSockets,
    private mail: MailService,
    private config: ConfigService,
  ) {}

  private isSuperAdminCreatePartyEnabled() {
    return this.config.get<string>('SUPER_ADMIN_CREATE_PARTY') === 'true';
  }

  async createParty(dto: CreatePartyDto, currentSuperAdminId: string) {
    if (!this.isSuperAdminCreatePartyEnabled()) {
      throw new ForbiddenException('Super Admin party creation is not enabled.');
    }
    const existingOrg = await this.prisma.organization.findFirst({
      where: {
        OR: [{ code: dto.code.toUpperCase() }, { name: dto.name }],
      },
    });
    if (existingOrg) {
      throw new ConflictException(`Political party with code '${dto.code}' or name '${dto.name}' already exists.`);
    }

    const adminEmail = dto.adminEmail.trim().toLowerCase();
    const adminPhone = dto.adminPhone?.trim() || null;
    const existingUser = await this.prisma.user.findFirst({
      where: {
        OR: [{ email: adminEmail }, ...(adminPhone ? [{ phone: adminPhone }] : [])],
      },
    });
    if (existingUser) {
      throw new ConflictException(`User with email '${dto.adminEmail}' already exists.`);
    }

    const username = await allocateUsername(this.prisma, dto.adminFullName, 'party.admin');
    const setupSecret = newSetupSecret();
    const passwordHash = await argon2.hash(crypto.randomBytes(32).toString('base64url'));

    const created = await this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          code: dto.code.toUpperCase(),
          name: dto.name,
          officialSymbol: dto.officialSymbol || null,
          status: AccountStatus.ACTIVE,
          isSynthetic: false,
        },
      });

      const partyAdmin = await tx.user.create({
        data: {
          email: adminEmail,
          phone: adminPhone,
          fullName: dto.adminFullName.trim(),
          username,
          passwordHash,
          role: UserRole.PARTY_ADMIN,
          status: AccountStatus.INVITED,
          organizationId: organization.id,
        },
      });
      await tx.accountSetupToken.create({
        data: {
          userId: partyAdmin.id,
          tokenHash: hashSecret(setupSecret),
          expiresAt: new Date(Date.now() + TEMP_PASSWORD_HOURS * 60 * 60 * 1000),
        },
      });
      await tx.auditLog.create({
        data: {
          userId: currentSuperAdminId,
          organizationId: organization.id,
          action: 'ORGANIZATION_AND_PARTY_ADMIN_CREATED',
          entityType: 'Organization',
          entityId: organization.id,
          metadata: {
            organizationCode: organization.code,
            adminUserId: partyAdmin.id,
            username: partyAdmin.username,
            status: partyAdmin.status,
          },
        },
      });
      return { organization, partyAdmin, setupSecret };
    });

    try {
      await this.deliverPartyAdminWelcome(
        {
          userId: created.partyAdmin.id,
          email: created.partyAdmin.email,
          fullName: created.partyAdmin.fullName,
          username: created.partyAdmin.username!,
          setupSecret: created.setupSecret,
        },
        currentSuperAdminId,
        created.organization.id,
      );
    } catch (err) {
      await this.rollbackFailedPartyOnboarding(created.organization.id, created.partyAdmin.id);
      throw err;
    }

    return {
      message: 'Political party created. A one-time password setup link was emailed to the Party Admin.',
      organization: {
        id: created.organization.id,
        code: created.organization.code,
        name: created.organization.name,
        status: created.organization.status,
      },
      partyAdmin: {
        id: created.partyAdmin.id,
        email: created.partyAdmin.email,
        fullName: created.partyAdmin.fullName,
        username: created.partyAdmin.username,
        role: created.partyAdmin.role,
        status: created.partyAdmin.status,
      },
    };
  }

  async resendPartyAdminCredentials(organizationId: string, currentSuperAdminId: string) {
    if (!this.isSuperAdminCreatePartyEnabled()) {
      throw new ForbiddenException('Super Admin party creation is not enabled.');
    }
    const org = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!org) throw new NotFoundException('Political party not found.');
    const admin = await this.prisma.user.findFirst({
      where: { organizationId, role: UserRole.PARTY_ADMIN },
      orderBy: { createdAt: 'asc' },
    });
    if (!admin) throw new NotFoundException('Party Admin not found for this organization.');
    if (admin.status === AccountStatus.ACTIVE) {
      throw new BadRequestException('This Party Admin already completed password setup. Use password reset instead.');
    }
    const setupSecret = newSetupSecret();
    const username = admin.username || (await allocateUsername(this.prisma, admin.fullName, 'party.admin'));
    await this.prisma.$transaction(async (tx) => {
      await tx.temporaryCredential.updateMany({
        where: { userId: admin.id, replacedAt: null, invalidatedAt: null },
        data: { invalidatedAt: new Date(), challengeSid: null },
      });
      await tx.accountSetupToken.updateMany({
        where: { userId: admin.id, usedAt: null },
        data: { usedAt: new Date() },
      });
      await tx.accountSetupToken.create({
        data: {
          userId: admin.id,
          tokenHash: hashSecret(setupSecret),
          expiresAt: new Date(Date.now() + TEMP_PASSWORD_HOURS * 60 * 60 * 1000),
        },
      });
      await tx.user.update({
        where: { id: admin.id },
        data: {
          username,
          status: AccountStatus.INVITED,
          refreshTokenHash: null,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: currentSuperAdminId,
          organizationId,
          action: 'PARTY_ADMIN_CREDENTIALS_ROTATED',
          entityType: 'User',
          entityId: admin.id,
          metadata: {},
        },
      });
    });
    await this.deliverPartyAdminWelcome(
      {
        userId: admin.id,
        email: admin.email,
        fullName: admin.fullName,
        username,
        setupSecret,
      },
      currentSuperAdminId,
      organizationId,
    );
    return { message: 'A new one-time password setup link was emailed to the Party Admin.' };
  }

  private async deliverPartyAdminWelcome(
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
      role: 'party_admin',
    });
    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        organizationId,
        action: 'PARTY_ADMIN_WELCOME_EMAIL',
        entityType: 'User',
        entityId: welcome.userId,
        metadata: {
          provider: mailResult.provider,
          delivered: mailResult.delivered,
        },
      },
    });
    if (!mailResult.delivered) {
      this.logger.warn(`Party Admin welcome email not delivered for user ${welcome.userId}`);
      throw new BadGatewayException(
        'Could not deliver Party Admin credentials. The party was not onboarded. Try again after the mailbox is reachable.',
      );
    }
  }

  private async rollbackFailedPartyOnboarding(organizationId: string, adminUserId: string) {
    await this.prisma.temporaryCredential.updateMany({
      where: { userId: adminUserId, replacedAt: null, invalidatedAt: null },
      data: { invalidatedAt: new Date(), challengeSid: null },
    });
    await this.prisma.user.delete({ where: { id: adminUserId } }).catch(() => undefined);
    await this.prisma.organization.delete({ where: { id: organizationId } }).catch(() => undefined);
  }

  async getAllParties() {
    const orgs = await this.prisma.organization.findMany({
      include: {
        _count: {
          select: {
            users: true,
            candidates: true,
            resultSubmissions: true,
          },
        },
        users: {
          where: { role: UserRole.PARTY_ADMIN },
          select: partyAdminSelect,
          orderBy: { createdAt: 'asc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
    return orgs.map((org) => {
      const { users, ...rest } = org;
      return {
        ...rest,
        partyAdmins: users,
        partyAdmin: users[0] || null,
      };
    });
  }

  async listPartyAdmins() {
    return this.prisma.user.findMany({
      where: { role: UserRole.PARTY_ADMIN },
      select: {
        ...partyAdminSelect,
        organization: { select: { id: true, code: true, name: true, officialSymbol: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async updatePartyStatus(partyId: string, dto: UpdatePartyStatusDto, currentSuperAdminId: string) {
    const org = await this.prisma.organization.findUnique({
      where: { id: partyId },
    });

    if (!org) {
      throw new NotFoundException('Political party not found.');
    }

    const updated = await this.prisma.organization.update({
      where: { id: partyId },
      data: { status: dto.status as AccountStatus },
    });
    if (updated.status !== AccountStatus.ACTIVE) this.sockets.disconnectOrg(partyId);

    await this.prisma.auditLog.create({
      data: {
        userId: currentSuperAdminId,
        organizationId: partyId,
        action: 'ORGANIZATION_STATUS_UPDATED',
        entityType: 'Organization',
        entityId: partyId,
        metadata: {
          oldStatus: org.status,
          newStatus: dto.status,
        },
      },
    });

    return {
      message: `Organization '${updated.name}' status updated to ${updated.status}.`,
      organization: updated,
    };
  }

  async listPartyAdminRequests() {
    return this.prisma.partyAdminRegistrationRequest.findMany({
      where: { status: { in: [RegistrationStatus.SUBMITTED, RegistrationStatus.UNDER_REVIEW] } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async listPartyAdminRequestHistory() {
    return this.prisma.partyAdminRegistrationRequest.findMany({
      where: { status: { in: [RegistrationStatus.APPROVED, RegistrationStatus.REJECTED] } },
      include: { createdOrganization: { select: { id: true, code: true, status: true } } },
      orderBy: { updatedAt: 'desc' },
      take: 100,
    });
  }

  async approvePartyAdminRequest(requestId: string, superAdminId: string) {
    const request = await this.prisma.partyAdminRegistrationRequest.findUnique({ where: { id: requestId } });
    if (!request) throw new NotFoundException('Party Admin request not found.');
    if (request.status !== RegistrationStatus.SUBMITTED && request.status !== RegistrationStatus.UNDER_REVIEW) {
      throw new BadRequestException(`Request cannot be approved: current status is '${request.status}'.`);
    }
    const existingOrg = await this.prisma.organization.findFirst({
      where: { OR: [{ code: request.partyCode }, { name: request.partyName }] },
    });
    if (existingOrg) throw new ConflictException('A political party with this code or name already exists.');
    const existingUser = await this.prisma.user.findFirst({
      where: { OR: [{ email: request.email }, ...(request.phone ? [{ phone: request.phone }] : [])] },
    });
    if (existingUser) throw new ConflictException('An account with this email or phone number already exists.');
    const canLoginNow = Boolean(request.passwordHash);
    const placeholderHash = request.passwordHash || await argon2.hash(crypto.randomBytes(32).toString('hex'));
    const rawToken = canLoginNow ? null : crypto.randomBytes(32).toString('hex');
    const tokenHash = rawToken ? crypto.createHash('sha256').update(rawToken).digest('hex') : null;
    const created = await this.prisma.$transaction(async (tx) => {
      const organization = await tx.organization.create({
        data: {
          code: request.partyCode,
          name: request.partyName,
          officialSymbol: request.officialSymbol,
          status: AccountStatus.ACTIVE,
        },
      });
      const partyAdmin = await tx.user.create({
        data: {
          email: request.email,
          phone: request.phone,
          fullName: request.fullName,
          passwordHash: placeholderHash,
          role: UserRole.PARTY_ADMIN,
          status: canLoginNow ? AccountStatus.ACTIVE : AccountStatus.INVITED,
          organizationId: organization.id,
        },
      });
      let invitation = null;
      if (tokenHash) {
        invitation = await tx.partyAdminInvitation.create({
          data: {
            organizationId: organization.id,
            userId: partyAdmin.id,
            invitationToken: tokenHash,
            expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
          },
        });
        await tx.userActivationInvitation.create({
          data: {
            userId: partyAdmin.id,
            invitationToken: tokenHash,
            expiresAt: invitation.expiresAt,
          },
        });
      }
      await tx.partyAdminRegistrationRequest.update({
        where: { id: request.id },
        data: {
          status: RegistrationStatus.APPROVED,
          reviewedByUserId: superAdminId,
          createdOrganizationId: organization.id,
          createdUserId: partyAdmin.id,
          invitationId: invitation?.id,
        },
      });
      await tx.auditLog.create({
        data: {
          userId: superAdminId,
          organizationId: organization.id,
          action: 'PARTY_ADMIN_REQUEST_APPROVED',
          entityType: 'PartyAdminRegistrationRequest',
          entityId: request.id,
          metadata: { organizationId: organization.id, userId: partyAdmin.id },
        },
      });
      return { organization, partyAdmin, invitation };
    });
    return {
      message: canLoginNow
        ? 'Party Admin request approved. The applicant can now sign in with the password they registered.'
        : 'Party Admin request approved. Share the activation token for password setup.',
      organization: { id: created.organization.id, code: created.organization.code, name: created.organization.name },
      partyAdmin: { id: created.partyAdmin.id, email: created.partyAdmin.email, status: created.partyAdmin.status },
      invitationToken: rawToken,
      activationUrl: rawToken ? `/?activate=${rawToken}&role=party-admin` : null,
      expiresAt: created.invitation?.expiresAt || null,
    };
  }

  async rejectPartyAdminRequest(requestId: string, rejectionReason: string, superAdminId: string) {
    const request = await this.prisma.partyAdminRegistrationRequest.findUnique({ where: { id: requestId } });
    if (!request) throw new NotFoundException('Party Admin request not found.');
    if (request.status !== RegistrationStatus.SUBMITTED && request.status !== RegistrationStatus.UNDER_REVIEW) {
      throw new BadRequestException(`Request cannot be rejected: current status is '${request.status}'.`);
    }
    const updated = await this.prisma.partyAdminRegistrationRequest.update({
      where: { id: request.id },
      data: { status: RegistrationStatus.REJECTED, reviewedByUserId: superAdminId, rejectionReason },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: superAdminId,
        action: 'PARTY_ADMIN_REQUEST_REJECTED',
        entityType: 'PartyAdminRegistrationRequest',
        entityId: request.id,
        metadata: { rejectionReason },
      },
    });
    return { message: 'Party Admin request rejected.', request: updated };
  }

  async getAuditLogs() {
    return this.prisma.auditLog.findMany({
      take: 100,
      orderBy: { createdAt: 'desc' },
      include: {
        user: {
          select: { id: true, email: true, fullName: true, role: true },
        },
      },
    });
  }
}
