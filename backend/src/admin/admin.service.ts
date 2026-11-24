import { Injectable, ConflictException, NotFoundException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePartyDto, UpdatePartyStatusDto } from './dto/admin.dto';
import { AccountStatus, UserRole } from '@prisma/client';

@Injectable()
export class AdminService {
  constructor(private prisma: PrismaService) {}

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

    await this.prisma.auditLog.create({
      data: {
        userId: currentSuperAdminId,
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
