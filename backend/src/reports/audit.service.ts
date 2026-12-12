import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertRegisteredContest, registeredContestIds } from '../common/candidate-contest-access';

const ACTION_LABELS: Record<string, string> = {
  POLLING_AGENT_ACCOUNT_CREATED: 'Polling agent created',
  POLLING_AGENT_ASSIGNED: 'Agent assigned',
  AGENT_ASSIGNED: 'Agent assigned',
  AGENT_REASSIGNED: 'Agent moved',
  AGENT_UNASSIGNED: 'Agent unassigned',
  PARTY_REPORTED_CANDIDATE_VOTES_ACCEPTED: 'Vote addition accepted',
  PARTY_REPORTED_CANDIDATE_VOTES_INCREMENT: 'Vote addition accepted',
  EVIDENCE_ATTACHED: 'Form-45 evidence uploaded',
  STATION_UPDATED: 'Polling station updated',
  STATION_CREATED: 'Polling station created',
  IMPORT_COMMITTED: 'Station import committed',
  IMPORT_PREVIEW: 'Station import previewed',
  ELECTION_TYPE_CREATED: 'Election type created',
  ELECTION_TYPE_RENAMED: 'Election type renamed',
  ELECTION_TYPE_ACTIVATED: 'Election type activated',
  ELECTION_TYPE_DEACTIVATED: 'Election type deactivated',
  ELECTION_TYPE_DELETED: 'Election type deleted',
  PARTY_ADMIN_INVITED: 'Party Admin invited',
  CANDIDATE_IMPORT_PREVIEWED: 'Candidate import previewed',
  CANDIDATE_IMPORT_CONFIRMED: 'Candidate import confirmed',
  CANDIDATE_IMPORT_HELD: 'Candidate left pending email',
  CANDIDATE_ACCOUNT_CREATED: 'Candidate account created',
  CANDIDATE_ASSIGNED_TO_CONTEST: 'Candidate assigned to constituency',
  CONTESTANT_IMPORT_PREVIEWED: 'Contestant import previewed',
  CONTESTANT_IMPORT_CONFIRMED: 'Contestant import confirmed',
  CONTESTANT_ROSTER_PUBLISHED: 'Ballot list published',
  CONTESTANT_ROSTER_REOPENED: 'Ballot list returned to draft',
  CONTESTANT_ROSTER_LOCKED: 'Ballot list locked',
  ELECTION_UPDATED: 'Election updated',
  ORGANIZATION_UPDATED: 'Political party updated',
  ORGANIZATION_DELETED: 'Political party deleted',
  ELECTION_REOPENED: 'Election reopened',
};

@Injectable()
export class AuditQueryService {
  constructor(private prisma: PrismaService) {}

  async list(user: any, query: Record<string, string | undefined>) {
    const page = Math.max(1, Number(query.page) || 1);
    const take = Math.min(200, Math.max(1, Number(query.take) || 50));
    const where = await this.scope(user, query);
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
    return { total, page, take, rows: await this.present(rows) };
  }

  async one(user: any, id: string) {
    const row = await this.prisma.auditLog.findUnique({
      where: { id },
      include: { user: { select: { id: true, fullName: true, email: true, role: true } } },
    });
    if (!row) throw new NotFoundException('Audit event not found.');
    const ok = await this.prisma.auditLog.findFirst({ where: { id, ...(await this.scope(user, {})) } });
    if (!ok) throw new NotFoundException('Audit event not found.');
    return (await this.present([row]))[0];
  }

  private async scope(user: any, query: Record<string, string | undefined>): Promise<Prisma.AuditLogWhereInput> {
    const filters: Prisma.AuditLogWhereInput = {};
    if (query.action) filters.action = query.action;
    if (query.entityType) filters.entityType = query.entityType;
    if (query.actor) filters.userId = query.actor;
    if (query.q) {
      filters.OR = [
        { action: { contains: query.q, mode: 'insensitive' } },
        { entityType: { contains: query.q, mode: 'insensitive' } },
        { entityId: { contains: query.q, mode: 'insensitive' } },
        { user: { fullName: { contains: query.q, mode: 'insensitive' } } },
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
      const requested = query.contestId as string | undefined;
      if (requested) await assertRegisteredContest(this.prisma, user, requested);
      const contestIds = requested ? [requested] : await registeredContestIds(this.prisma, user);
      if (!contestIds.length || !user.organizationId) {
        return { id: '__none__' };
      }
      const agentIds = [
        ...new Set(
          (
            await this.prisma.pollingAgentAssignment.findMany({
              where: { organizationId: user.organizationId, contestId: { in: contestIds } },
              select: { userId: true },
            })
          ).map((row) => row.userId),
        ),
      ];
      filters.AND = [
        { organizationId: user.organizationId },
        {
          OR: [
            { userId: user.id },
            ...(agentIds.length ? [{ userId: { in: agentIds } }] : []),
            ...contestIds.map((contestId) => ({ metadata: { path: ['contestId'], equals: contestId } })),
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

  private async present(
    rows: Array<{
      id: string;
      action: string;
      entityType: string;
      entityId: string;
      metadata: Prisma.JsonValue;
      createdAt: Date;
      user: { id: string; fullName: string; email: string; role: UserRole } | null;
    }>,
  ) {
    const meta = rows.map((row) => (row.metadata && typeof row.metadata === 'object' ? (row.metadata as Record<string, unknown>) : {}));
    const contestIds = [...new Set(meta.map((row) => String(row.contestId || '')).filter(Boolean))];
    const stationIds = [...new Set(meta.map((row) => String(row.pollingStationId || row.stationId || '')).filter(Boolean))];
    const [contests, stations] = await Promise.all([
      contestIds.length
        ? this.prisma.electionContest.findMany({
            where: { id: { in: contestIds } },
            include: { constituency: { select: { code: true, name: true } } },
          })
        : [],
      stationIds.length
        ? this.prisma.pollingStation.findMany({
            where: { id: { in: stationIds } },
            select: { id: true, stationNumber: true, name: true },
          })
        : [],
    ]);
    const contestById = new Map(contests.map((row) => [row.id, row] as const));
    const stationById = new Map(stations.map((row) => [row.id, row] as const));
    return rows.map((row, index) => {
      const data = meta[index];
      const contest = contestById.get(String(data.contestId || ''));
      const station = stationById.get(String(data.pollingStationId || data.stationId || ''));
      const stationLabel =
        (data.stationNumber && data.stationName ? `${data.stationNumber} · ${data.stationName}` : null) ||
        (station ? `${station.stationNumber} · ${station.name}` : null);
      const halqa = contest ? `${contest.constituency.code} · ${contest.constituency.name}` : null;
      const votesAdded = data.votesAdded ?? data.votesReceived ?? data.incrementAmount;
      const detail = this.detail(row.action, data, votesAdded);
      return {
        ...row,
        actorName: (typeof data.agentName === 'string' && data.agentName) || row.user?.fullName || 'System',
        actionLabel: ACTION_LABELS[row.action] || row.action.replace(/_/g, ' '),
        constituency: halqa,
        pollingStation: stationLabel,
        detail,
        status: this.status(row.action),
        timestamp: row.createdAt.toISOString(),
      };
    });
  }

  private detail(action: string, data: Record<string, unknown>, votesAdded: unknown) {
    if (action === 'PARTY_REPORTED_CANDIDATE_VOTES_INCREMENT' || action === 'PARTY_REPORTED_CANDIDATE_VOTES_ACCEPTED') {
      const previous = data.previousTotal ?? 0;
      const total = data.cumulativeTotal ?? data.votesReceived;
      return `+${votesAdded ?? 0} votes (previous ${previous}, station total ${total ?? '—'})`;
    }
    if (action === 'EVIDENCE_ATTACHED') return 'Form-45 photo attached. Vote counts were not changed.';
    if (action === 'AGENT_REASSIGNED') return 'Agent moved between authorized polling stations.';
    if (action === 'AGENT_UNASSIGNED') return 'Agent unassigned from a polling station.';
    if (action === 'AGENT_ASSIGNED' || action === 'POLLING_AGENT_ASSIGNED') return 'Agent assigned to an authorized polling station.';
    if (action === 'POLLING_AGENT_ACCOUNT_CREATED') return 'Polling agent account created and credentials emailed.';
    if (action === 'ELECTION_TYPE_RENAMED' && typeof data.previousName === 'string' && typeof data.name === 'string') {
      const updated = Number(data.constituencyLabelsUpdated || 0);
      return updated
        ? `Renamed from ${data.previousName} to ${data.name}. ${updated} constituency label${updated === 1 ? '' : 's'} updated.`
        : `Renamed from ${data.previousName} to ${data.name}.`;
    }
    if (typeof data.name === 'string' && action.startsWith('ELECTION_TYPE_')) return data.name;
    if (action === 'ORGANIZATION_DELETED') {
      const name = typeof data.name === 'string' ? data.name : 'Political party';
      const code = typeof data.code === 'string' ? data.code : '';
      return code ? `${name} (${code}) was permanently deleted.` : `${name} was permanently deleted.`;
    }
    if (action === 'ELECTION_REOPENED') {
      const previous = typeof data.previousStatus === 'string' ? data.previousStatus.replace(/_/g, ' ') : 'closed';
      const reason = typeof data.reason === 'string' ? data.reason : '';
      return `Reopened from ${previous} to Open. Reason: ${reason}`;
    }
    if (action === 'ORGANIZATION_UPDATED' && data.previous && data.updated && typeof data.previous === 'object' && typeof data.updated === 'object') {
      const previous = data.previous as { name?: string; code?: string; officialSymbol?: string | null };
      const updated = data.updated as { name?: string; code?: string; officialSymbol?: string | null };
      const symbol = updated.officialSymbol ? ` Symbol: ${updated.officialSymbol}.` : '';
      return `Updated from “${previous.name || 'party'}” (${previous.code || '—'}) to “${updated.name || 'party'}” (${updated.code || '—'}).${symbol}`;
    }
    if (action === 'ELECTION_UPDATED' && data.previous && data.updated && typeof data.previous === 'object' && typeof data.updated === 'object') {
      const previous = data.previous as { title?: string; category?: string | null; assemblies?: string[] };
      const updated = data.updated as { title?: string; category?: string | null; assemblies?: string[] };
      const assemblies = Array.isArray(updated.assemblies) && updated.assemblies.length ? ` Assemblies: ${updated.assemblies.join(', ')}.` : '';
      const category = updated.category ? ` Category: ${updated.category}.` : '';
      return `Updated from “${previous.title || 'election'}” to “${updated.title || 'election'}”.${category}${assemblies}`;
    }
    if ((action === 'ELECTION_CREATED' || action === 'ELECTION_UPDATED') && Array.isArray(data.types)) {
      return `Types: ${data.types.join(', ')}`;
    }
    return typeof data.username === 'string' ? `Username ${data.username}` : null;
  }

  private status(action: string) {
    if (action.includes('REJECT')) return 'Rejected';
    if (action.includes('UNASSIGN')) return 'Unassigned';
    if (action.includes('ACCEPTED') || action.includes('INCREMENT') || action.includes('ATTACHED')) return 'Accepted';
    return 'Recorded';
  }
}
