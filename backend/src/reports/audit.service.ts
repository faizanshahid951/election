import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AuditQueryService {
  constructor(private prisma: PrismaService) {}

  async list(user: any, query: Record<string, string | undefined>) {
    const page = Math.max(1, Number(query.page) || 1);
    const take = Math.min(200, Math.max(1, Number(query.take) || 50));
    const where = this.scope(user, query);
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({
        where,
        include: { user: { select: { id: true, fullName: true, email: true, role: true } } },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * take,
        take,
      }),
    ]);
    return { total, page, take, rows };
  }

  async one(user: any, id: string) {
    const row = await this.prisma.auditLog.findUnique({
      where: { id },
      include: { user: { select: { id: true, fullName: true, email: true, role: true } } },
    });
    if (!row) throw new NotFoundException('Audit event not found.');
    const allowed = await this.list(user, {});
    const ok = await this.prisma.auditLog.findFirst({ where: { id, ...this.scope(user, {}) } });
    if (!ok) throw new NotFoundException('Audit event not found.');
    return row;
    void allowed;
  }

  private scope(user: any, query: Record<string, string | undefined>): Prisma.AuditLogWhereInput {
    const filters: Prisma.AuditLogWhereInput = {};
    if (query.action) filters.action = query.action;
    if (query.entityType) filters.entityType = query.entityType;
    if (query.actor) filters.userId = query.actor;
    if (query.q) {
      filters.OR = [
        { action: { contains: query.q, mode: 'insensitive' } },
        { entityType: { contains: query.q, mode: 'insensitive' } },
        { entityId: { contains: query.q, mode: 'insensitive' } },
      ];
    }
    if (query.from || query.to) {
      filters.createdAt = {
        ...(query.from ? { gte: new Date(query.from) } : {}),
        ...(query.to ? { lte: new Date(query.to) } : {}),
      };
    }
    if (user.role === UserRole.SUPER_ADMIN) {
      if (query.organizationId) filters.organizationId = query.organizationId;
      return filters;
    }
    if (user.role === UserRole.PARTY_ADMIN) {
      filters.organizationId = user.organizationId;
      return filters;
    }
    if (user.role === UserRole.CANDIDATE) {
      filters.AND = [
        { organizationId: user.organizationId },
        {
          OR: [
            { userId: user.id },
            user.candidateProfile?.assignedContestId
              ? { metadata: { path: ['contestId'], equals: user.candidateProfile.assignedContestId } }
              : { userId: user.id },
          ],
        },
      ];
      return filters;
    }
    if (user.role === UserRole.POLLING_AGENT) {
      filters.userId = user.id;
      return filters;
    }
    throw new ForbiddenException('You cannot read audit logs.');
  }
}
