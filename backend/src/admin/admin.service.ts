import { Injectable, ConflictException, NotFoundException, BadRequestException } from '@nestjs/common';
import * as argon2 from 'argon2';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { SessionSockets } from '../common/session-sockets';
import { CreatePartyDto, UpdatePartyStatusDto } from './dto/admin.dto';
import { AccountStatus, RegistrationStatus, UserRole } from '@prisma/client';

@Injectable()
export class AdminService {
  constructor(
    private prisma: PrismaService,
    private sockets: SessionSockets,
  ) {}

  async createParty(dto: CreatePartyDto, currentSuperAdminId: string) {
    // 1. Verify party code or name is not duplicate
    const existingOrg = await this.prisma.organization.findFirst({
      where: {
        OR: [{ code: dto.code.toUpperCase() }, { name: dto.name }],
      },
    });
    if (existingOrg) {
      throw new ConflictException(`Political party with code '${dto.code}' or name '${dto.name}' already exists.`);
    }

    // 2. Check if admin email or phone exists
    const existingUser = await this.prisma.user.findFirst({
      where: {
        OR: [
          { email: dto.adminEmail },
          ...(dto.adminPhone ? [{ phone: dto.adminPhone }] : []),
        ],
      },
    });
    if (existingUser) {
      throw new ConflictException(`User with email '${dto.adminEmail}' already exists.`);
    }

    // 3. Hash party admin password
    const adminPasswordHash = await argon2.hash(dto.adminPassword);

    // 4. Atomic transaction: create party and initial party admin
    return await this.prisma.$transaction(async (tx) => {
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
          email: dto.adminEmail,
          phone: dto.adminPhone || null,
          fullName: dto.adminFullName,
          passwordHash: adminPasswordHash,
          role: UserRole.PARTY_ADMIN,
          status: AccountStatus.ACTIVE,
          organizationId: organization.id,
        },
      });

      // Audit log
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
          },
        },
      });

      return {
        message: 'Political party and initial Party Admin account created successfully.',
        organization: {
          id: organization.id,
          code: organization.code,
          name: organization.name,
          status: organization.status,
        },
        partyAdmin: {
          id: partyAdmin.id,
          email: partyAdmin.email,
          fullName: partyAdmin.fullName,
          role: partyAdmin.role,
        },
      };
    });
  }

  async getAllParties() {
    return this.prisma.organization.findMany({
      include: {
        _count: {
          select: {
            users: true,
            candidates: true,
            resultSubmissions: true,
          },
        },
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
