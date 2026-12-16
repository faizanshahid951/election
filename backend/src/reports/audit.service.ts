import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, UserRole } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { assertRegisteredContest, registeredContestIds } from '../common/candidate-contest-access';
import { writeAuthAudit } from '../auth/auth-audit';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE_AT_EVENT = new Set(['SUPER_ADMIN', 'PARTY_ADMIN', 'CANDIDATE', 'POLLING_AGENT']);
const ELECTION_STATUS_RECORDED: Record<string, string> = {
  ELECTION_DRAFT: 'Draft',
  ELECTION_SCHEDULED: 'Scheduled',
  ELECTION_POLLING_ACTIVE: 'Polling active',
  ELECTION_POLLING_CONCLUDED: 'Polling concluded',
  ELECTION_ARCHIVED: 'Archived',
};

function asId(value: unknown) {
  return typeof value === 'string' && UUID_RE.test(value.trim()) ? value.trim() : null;
}

function asText(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || UUID_RE.test(text)) return null;
  return text;
}

function nestedId(value: unknown, key: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return asId((value as Record<string, unknown>)[key]);
}

function unique(values: Array<string | null | undefined>) {
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}

function stationText(station?: { stationNumber: string; name: string } | null, number?: string | null, name?: string | null) {
  if (number && name) return `${number} · ${name}`;
  if (name) return name;
  if (number) return `Station ${number}`;
  if (!station) return null;
  return `${station.stationNumber} · ${station.name}`;
}

function statusLabel(value: string | null) {
  if (!value) return null;
  const known: Record<string, string> = {
    DRAFT: 'Draft',
    SCHEDULED: 'Scheduled',
    POLLING_ACTIVE: 'Polling active',
    POLLING_CONCLUDED: 'Polling concluded',
    ARCHIVED: 'Archived',
  };
  return known[value] || value.replace(/_/g, ' ');
}

function placeText(code?: string | null, name?: string | null) {
  if (code && name) return `${code} · ${name}`;
  return name || code || null;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const PKT_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Karachi',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
});
const PKT_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' });

const ACTIVITY_SENTENCES: Record<string, string> = {
  CANDIDATE_ASSIGNED_TO_CONTEST: 'Candidate assigned to constituency.',
  CONTESTANT_ROSTER_PUBLISHED: 'Ballot list published.',
  PARTY_REPORTED_CANDIDATE_VOTES_ACCEPTED: 'Votes submitted.',
  PARTY_REPORTED_CANDIDATE_VOTES_INCREMENT: 'Votes submitted.',
  PARTY_REPORTED_CONTESTANT_ADDITIONS: 'Votes submitted.',
  STATION_COMPLETE_RESULT_ACCEPTED: 'Votes submitted.',
  COUNTING_COMPLETED: 'Counting completed.',
  ELECTION_DRAFT: 'Election status changed.',
  ELECTION_SCHEDULED: 'Election status changed.',
  ELECTION_POLLING_ACTIVE: 'Election status changed.',
  ELECTION_POLLING_CONCLUDED: 'Election status changed.',
  ELECTION_ARCHIVED: 'Election status changed.',
  ELECTION_REOPENED: 'Election status changed.',
  PARTY_ADMIN_REQUEST_APPROVED: 'Party Admin approved.',
  SIGNED_IN: 'Signed in.',
  SIGN_IN_FAILED: 'Sign-in failed.',
  SIGNED_OUT: 'Signed out.',
  AUDIT_LOG_EXPORTED: 'Audit log exported.',
};

function pktInstant(day: string, clock: string) {
  if (!DAY_RE.test(day)) return null;
  const date = new Date(`${day}T${clock}+05:00`);
  if (Number.isNaN(date.getTime()) || PKT_DAY.format(date) !== day) return null;
  return date;
}

function pktRange(from?: string, to?: string) {
  const start = from?.trim() ? pktInstant(from.trim(), '00:00:00.000') : undefined;
  const end = to?.trim() ? pktInstant(to.trim(), '23:59:59.999') : undefined;
  if ((from?.trim() && !start) || (to?.trim() && !end)) throw new BadRequestException('Enter a valid date.');
  if (start && end && end < start) throw new BadRequestException('The end date is earlier than the start date.');
  if (!start && !end) return undefined;
  return { ...(start ? { gte: start } : {}), ...(end ? { lte: end } : {}) };
}

function pktLabel(date: Date) {
  const parts = PKT_CLOCK.formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value || '';
  const hour = read('hour').replace(/\D/g, '').padStart(2, '0');
  const minute = read('minute').replace(/\D/g, '').padStart(2, '0');
  const period = read('dayPeriod').replace(/\./g, '').toUpperCase();
  return `${read('day')} ${read('month')} ${read('year')}, ${hour}:${minute} ${period} PKT`;
}

function preservedActorName(value?: string) {
  if (!value?.startsWith('preserved:')) return null;
  try {
    const name = decodeURIComponent(value.slice('preserved:'.length)).trim();
    if (!name || name.length > 120 || /[\u0000-\u001f]/.test(name)) return '';
    return name;
  } catch {
    return '';
  }
}

function activitySentence(action: string, agentName: string | null, previousStation: string | null, nextStation: string | null, previous: string | null, next: string | null) {
  if (action === 'AGENT_REASSIGNED') {
    const from = previousStation || previous;
    const to = nextStation || next;
    if (agentName && from && to) return `${agentName} was reassigned from ${from} to ${to}.`;
    if (agentName && to) return `${agentName} was reassigned to ${to}.`;
    if (agentName && from) return `${agentName} was reassigned from ${from}.`;
    if (from && to) return `Polling agent reassigned from ${from} to ${to}.`;
    if (to) return `Polling agent reassigned to ${to}.`;
    if (from) return `Polling agent reassigned from ${from}.`;
    return 'Polling agent reassigned.';
  }
  const known = ACTIVITY_SENTENCES[action] || ACTION_LABELS[action];
  if (known) return known.endsWith('.') ? known : `${known}.`;
  const words = action.replace(/[_-]+/g, ' ').trim().toLowerCase();
  if (!words) return 'Activity recorded.';
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
}

function csvCell(value: unknown) {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function roleLabel(role?: string | null) {
  const labels: Record<string, string> = { SUPER_ADMIN: 'Super Admin', PARTY_ADMIN: 'Party Admin', CANDIDATE: 'Candidate', POLLING_AGENT: 'Polling Agent' };
  return (role && labels[role]) || '';
}

const ACTION_LABELS: Record<string, string> = {
  POLLING_AGENT_ACCOUNT_CREATED: 'Polling agent created',
  POLLING_AGENT_CONTACT_UPDATED: 'Polling agent phone number updated',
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
    const preserved = preservedActorName(query.actor);
    if (preserved === '') filters.id = '__none__';
    else if (preserved) {
      filters.userId = null;
      filters.metadata = { path: ['actorName'], equals: preserved };
    } else if (query.actor && asId(query.actor)) filters.userId = query.actor;
    else if (query.actor) filters.id = '__none__';
    const term = query.q?.trim().slice(0, 80);
    if (term) filters.OR = await this.searchOr(term);
    const createdAt = pktRange(query.from, query.to);
    if (createdAt) filters.createdAt = createdAt;
    if (user.role === UserRole.SUPER_ADMIN) {
      if (query.party === 'none') filters.organizationId = null;
      else if (asId(query.party)) filters.organizationId = asId(query.party)!;
      else if (asId(query.organizationId)) filters.organizationId = asId(query.organizationId)!;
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
      const [submissions, assignments] = await Promise.all([
        this.prisma.resultSubmission.findMany({
          where: { organizationId: user.organizationId, contestId: { in: contestIds } },
          select: { id: true },
        }),
        this.prisma.pollingAgentAssignment.findMany({
          where: { organizationId: user.organizationId, contestId: { in: contestIds } },
          select: { id: true },
        }),
      ]);
      const submissionIds = submissions.map((row) => row.id);
      const assignmentIds = assignments.map((row) => row.id);
      const contestEvents: Prisma.AuditLogWhereInput[] = [
        ...contestIds.map((contestId) => ({ metadata: { path: ['contestId'], equals: contestId } })),
        { entityType: 'ElectionContest', entityId: { in: contestIds } },
        ...(submissionIds.length ? [{ entityType: 'ResultSubmission', entityId: { in: submissionIds } }] : []),
        ...(assignmentIds.length ? [{ entityType: 'PollingAgentAssignment', entityId: { in: assignmentIds } }] : []),
      ];
      filters.AND = [
        { organizationId: user.organizationId },
        {
          OR: [
            ...contestEvents,
            {
              userId: user.id,
              NOT: { entityType: { in: ['ResultSubmission', 'PollingAgentAssignment', 'ElectionContest'] } },
              OR: [
                { metadata: { path: ['contestId'], equals: Prisma.AnyNull } },
                ...contestIds.map((contestId) => ({ metadata: { path: ['contestId'], equals: contestId } })),
              ],
            },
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

  async actors(user: any, query: Record<string, string | undefined>) {
    const q = query.q?.trim().slice(0, 80) || '';
    const where = await this.scope(user, { party: query.party });
    const people = await this.prisma.user.findMany({
      where: {
        ...(q ? { fullName: { contains: q, mode: 'insensitive' } } : {}),
        auditLogs: { some: where },
      },
      select: { id: true, fullName: true },
      orderBy: { fullName: 'asc' },
      take: 30,
    });
    const preservedRows =
      q.length >= 2
        ? await this.prisma.auditLog.findMany({
            where: { AND: [where, { userId: null }, { metadata: { path: ['actorName'], string_contains: q } }] },
            select: { metadata: true },
            take: 30,
          })
        : [];
    const actors = people.map((person) => ({ id: person.id, name: person.fullName, preserved: false }));
    const seen = new Set(actors.map((person) => person.name.toLowerCase()));
    for (const row of preservedRows) {
      const data = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata) ? (row.metadata as Record<string, unknown>) : {};
      const name = asText(data.actorName);
      if (!name || seen.has(name.toLowerCase())) continue;
      seen.add(name.toLowerCase());
      actors.push({ id: `preserved:${encodeURIComponent(name)}`, name, preserved: true });
    }
    return { actors: actors.slice(0, 30) };
  }

  async parties(user: any, query: Record<string, string | undefined>) {
    if (user.role !== UserRole.SUPER_ADMIN) return { parties: [] as Array<{ id: string; name: string }> };
    const q = query.q?.trim().slice(0, 80) || '';
    const parties = await this.prisma.organization.findMany({
      where: q ? { name: { contains: q, mode: 'insensitive' } } : {},
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
      take: 200,
    });
    return { parties };
  }

  async exportCsv(
    user: any,
    query: Record<string, string | undefined>,
    sink: { start: () => void; write: (chunk: string) => void },
    request?: { ip?: string | null; userAgent?: string | null },
  ) {
    const where = await this.scope(user, query);
    sink.start();
    const header = ['Performed by', 'Current role', 'Role at the time', 'Political party', 'Activity', 'Affected record', 'Election', 'Constituency', 'Polling station', 'Previous value', 'New value', 'Date and time']
      .map(csvCell)
      .join(',');
    sink.write(`\uFEFF${header}\n`);
    let count = 0;
    let cursor: { createdAt: Date; id: string } | null = null;
    for (;;) {
      const rows = await this.prisma.auditLog.findMany({
        where: cursor
          ? { AND: [where, { OR: [{ createdAt: { lt: cursor.createdAt } }, { AND: [{ createdAt: cursor.createdAt }, { id: { lt: cursor.id } }] }] }] }
          : where,
        include: { user: { select: { id: true, fullName: true, email: true, role: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 200,
      });
      if (!rows.length) break;
      const presented = await this.present(rows);
      for (const row of presented) {
        const cells = [
          row.actorName,
          roleLabel(row.user?.role) || 'Not recorded',
          row.roleAtEvent ? roleLabel(row.roleAtEvent) || row.roleAtEvent : 'Not recorded',
          row.partyName || 'Not recorded',
          row.activity,
          row.affectedName || 'Not recorded',
          row.electionTitle || '',
          row.constituency || '',
          row.pollingStation || '',
          row.previousValue || '',
          row.newValue || '',
          pktLabel(row.createdAt),
        ];
        sink.write(`${cells.map(csvCell).join(',')}\n`);
        count += 1;
      }
      const last = rows[rows.length - 1];
      cursor = { createdAt: last.createdAt, id: last.id };
      if (rows.length < 200) break;
    }
    try {
      await writeAuthAudit(this.prisma, {
        action: 'AUDIT_LOG_EXPORTED',
        userId: user.id,
        organizationId: user.organizationId || null,
        role: user.role,
        actorName: user.fullName || null,
        outcome: 'exported',
        ip: request?.ip,
        userAgent: request?.userAgent,
        extra: {
          count,
          filters: {
            q: query.q || '',
            action: query.action || '',
            actor: query.actor || '',
            party: query.party || '',
            from: query.from || '',
            to: query.to || '',
          },
        },
      });
    } catch {
      return count;
    }
    return count;
  }

  private async searchOr(term: string): Promise<Prisma.AuditLogWhereInput[]> {
    const needle = term.toLowerCase();
    const actionCodes = [
      ...new Set(
        [...Object.entries(ACTION_LABELS), ...Object.entries(ACTIVITY_SENTENCES)]
          .filter(([code, label]) => code.toLowerCase().includes(needle) || label.toLowerCase().includes(needle))
          .map(([code]) => code),
      ),
    ];
    const [elections, constituencies, stations, contests, organizations, people] = await Promise.all([
      this.prisma.election.findMany({ where: { title: { contains: term, mode: 'insensitive' } }, select: { id: true }, take: 50 }),
      this.prisma.constituency.findMany({
        where: { OR: [{ code: { contains: term, mode: 'insensitive' } }, { name: { contains: term, mode: 'insensitive' } }] },
        select: { id: true },
        take: 50,
      }),
      this.prisma.pollingStation.findMany({
        where: { OR: [{ name: { contains: term, mode: 'insensitive' } }, { stationNumber: { contains: term, mode: 'insensitive' } }] },
        select: { id: true },
        take: 50,
      }),
      this.prisma.electionContest.findMany({
        where: {
          OR: [
            { constituency: { code: { contains: term, mode: 'insensitive' } } },
            { constituency: { name: { contains: term, mode: 'insensitive' } } },
            { constituency: { election: { title: { contains: term, mode: 'insensitive' } } } },
          ],
        },
        select: { id: true },
        take: 50,
      }),
      this.prisma.organization.findMany({ where: { name: { contains: term, mode: 'insensitive' } }, select: { id: true }, take: 50 }),
      this.prisma.user.findMany({ where: { fullName: { contains: term, mode: 'insensitive' } }, select: { id: true }, take: 50 }),
    ]);
    const clauses: Prisma.AuditLogWhereInput[] = [
      { action: { contains: term, mode: 'insensitive' } },
      { entityType: { contains: term, mode: 'insensitive' } },
      { entityId: { contains: term, mode: 'insensitive' } },
      { user: { fullName: { contains: term, mode: 'insensitive' } } },
      { organization: { name: { contains: term, mode: 'insensitive' } } },
      { metadata: { path: ['actorName'], string_contains: term } },
      { metadata: { path: ['stationName'], string_contains: term } },
      { metadata: { path: ['constituencyName'], string_contains: term } },
      { metadata: { path: ['constituencyCode'], string_contains: term } },
      { metadata: { path: ['agentName'], string_contains: term } },
    ];
    if (actionCodes.length) clauses.push({ action: { in: actionCodes } });
    const electionIds = elections.map((row) => row.id);
    const constituencyIds = constituencies.map((row) => row.id);
    const stationIds = stations.map((row) => row.id);
    const contestIds = contests.map((row) => row.id);
    const organizationIds = organizations.map((row) => row.id);
    const userIds = people.map((row) => row.id);
    if (electionIds.length) {
      clauses.push({ entityType: 'Election', entityId: { in: electionIds } });
      clauses.push({ OR: electionIds.map((id) => ({ metadata: { path: ['electionId'], equals: id } })) });
    }
    if (constituencyIds.length) {
      clauses.push({ entityType: 'Constituency', entityId: { in: constituencyIds } });
      clauses.push({ OR: constituencyIds.map((id) => ({ metadata: { path: ['constituencyId'], equals: id } })) });
    }
    if (stationIds.length) {
      clauses.push({ entityType: 'PollingStation', entityId: { in: stationIds } });
      clauses.push({ OR: stationIds.map((id) => ({ metadata: { path: ['pollingStationId'], equals: id } })) });
      clauses.push({ OR: stationIds.map((id) => ({ metadata: { path: ['stationId'], equals: id } })) });
    }
    if (contestIds.length) clauses.push({ OR: contestIds.map((id) => ({ metadata: { path: ['contestId'], equals: id } })) });
    if (organizationIds.length) clauses.push({ entityType: 'Organization', entityId: { in: organizationIds } });
    if (userIds.length) clauses.push({ entityType: 'User', entityId: { in: userIds } });
    return clauses;
  }

  private async present(
    rows: Array<{
      id: string;
      action: string;
      entityType: string;
      entityId: string;
      organizationId?: string | null;
      metadata: Prisma.JsonValue;
      createdAt: Date;
      user: { id: string; fullName: string; email: string; role: UserRole } | null;
    }>,
  ) {
    const meta = rows.map((row) => (row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata) ? (row.metadata as Record<string, unknown>) : {}));
    const contestIds = unique([
      ...meta.map((row) => asId(row.contestId)),
      ...rows.filter((row) => row.entityType === 'ElectionContest').map((row) => row.entityId),
    ]);
    const stationIds = unique(
      meta.flatMap((row) => [asId(row.pollingStationId), asId(row.stationId), nestedId(row.previous, 'stationId'), nestedId(row.current, 'stationId')]),
    );
    const electionIds = unique([
      ...rows.filter((row) => row.entityType === 'Election').map((row) => row.entityId),
      ...meta.map((row) => asId(row.electionId)),
    ]);
    const constituencyIds = unique([
      ...rows.filter((row) => row.entityType === 'Constituency').map((row) => row.entityId),
      ...meta.map((row) => asId(row.constituencyId)),
    ]);
    const organizationIds = unique([
      ...rows.map((row) => row.organizationId),
      ...rows.filter((row) => row.entityType === 'Organization').map((row) => row.entityId),
      ...meta.map((row) => asId(row.organizationId)),
    ]);
    const personIds = unique([
      ...rows.filter((row) => row.entityType === 'User').map((row) => row.entityId),
      ...meta.flatMap((row) => [asId(row.agentUserId), asId(row.candidateUserId), nestedId(row.previous, 'userId'), nestedId(row.current, 'userId')]),
    ]);
    const [contests, stations, elections, constituencies, organizations, people] = await Promise.all([
      contestIds.length
        ? this.prisma.electionContest.findMany({
            where: { id: { in: contestIds } },
            include: {
              constituency: {
                select: {
                  code: true,
                  name: true,
                  election: { select: { id: true, title: true, isSynthetic: true } },
                },
              },
            },
          })
        : [],
      stationIds.length
        ? this.prisma.pollingStation.findMany({
            where: { id: { in: stationIds } },
            select: { id: true, stationNumber: true, name: true },
          })
        : [],
      electionIds.length
        ? this.prisma.election.findMany({
            where: { id: { in: electionIds } },
            select: { id: true, title: true, isSynthetic: true },
          })
        : [],
      constituencyIds.length
        ? this.prisma.constituency.findMany({
            where: { id: { in: constituencyIds } },
            select: { id: true, code: true, name: true, election: { select: { title: true, isSynthetic: true } } },
          })
        : [],
      organizationIds.length
        ? this.prisma.organization.findMany({
            where: { id: { in: organizationIds } },
            select: { id: true, name: true },
          })
        : [],
      personIds.length
        ? this.prisma.user.findMany({
            where: { id: { in: personIds } },
            select: { id: true, fullName: true },
          })
        : [],
    ]);
    const contestById = new Map(contests.map((row) => [row.id, row] as const));
    const stationById = new Map(stations.map((row) => [row.id, row] as const));
    const electionById = new Map(elections.map((row) => [row.id, row] as const));
    const constituencyById = new Map(constituencies.map((row) => [row.id, row] as const));
    const organizationById = new Map(organizations.map((row) => [row.id, row.name] as const));
    const personById = new Map(people.map((row) => [row.id, row.fullName] as const));
    return rows.map((row, index) => {
      const data = meta[index];
      const contest = contestById.get(asId(data.contestId) || (row.entityType === 'ElectionContest' ? row.entityId : ''));
      const constituency = constituencyById.get(asId(data.constituencyId) || (row.entityType === 'Constituency' ? row.entityId : ''));
      const election =
        contest?.constituency.election ||
        electionById.get(asId(data.electionId) || (row.entityType === 'Election' ? row.entityId : '')) ||
        (constituency ? { title: constituency.election.title, isSynthetic: constituency.election.isSynthetic } : null);
      const currentStationId = asId(data.pollingStationId) || asId(data.stationId) || nestedId(data.current, 'stationId');
      const previousStationId = nestedId(data.previous, 'stationId');
      const pollingStation = stationText(
        currentStationId ? stationById.get(currentStationId) : null,
        asText(data.stationNumber),
        asText(data.stationName),
      );
      const previousStation = previousStationId ? stationText(stationById.get(previousStationId)) : null;
      const nextStation = nestedId(data.current, 'stationId') ? stationText(stationById.get(nestedId(data.current, 'stationId') || '')) : pollingStation;
      const halqa =
        (contest ? placeText(contest.constituency.code, contest.constituency.name) : null) ||
        (constituency ? placeText(constituency.code, constituency.name) : null) ||
        placeText(asText(data.constituencyCode), asText(data.constituencyName));
      const agentName =
        asText(data.agentName) ||
        personById.get(asId(data.agentUserId) || nestedId(data.previous, 'userId') || nestedId(data.current, 'userId') || '') ||
        null;
      const partyName =
        organizationById.get(row.organizationId || asId(data.organizationId) || '') ||
        (!row.organizationId && asText(data.code) ? asText(data.name) : null);
      const affectedName = this.affectedName(row.entityType, row.entityId, {
        election: election?.title || null,
        constituency: halqa,
        station: pollingStation,
        agent: agentName,
        organization: row.entityType === 'Organization' ? organizationById.get(row.entityId) || asText(data.name) : null,
        user: row.entityType === 'User' ? personById.get(row.entityId) || asText(data.candidateName) || asText(data.username) : null,
      });
      const recordedRole = asText(data.actorRole) || asText(data.roleAtEvent);
      const changes = this.recordedChange(row.action, data, previousStation, nextStation);
      const votesAdded = data.votesAdded ?? data.votesReceived ?? data.incrementAmount;
      const detail = this.detail(row.action, data, votesAdded);
      const simulated = Boolean(election?.isSynthetic);
      return {
        ...row,
        actorName: row.user?.fullName || asText(data.actorName) || 'System',
        actionLabel: ACTION_LABELS[row.action] || row.action.replace(/_/g, ' '),
        activity: activitySentence(row.action, agentName, previousStation, nextStation, changes.previous, changes.next),
        partyName,
        electionTitle: election?.title || null,
        constituency: halqa,
        pollingStation,
        previousStation,
        nextStation,
        agentName,
        affectedName,
        previousValue: changes.previous,
        newValue: changes.next,
        roleAtEvent: recordedRole && ROLE_AT_EVENT.has(recordedRole) ? recordedRole : null,
        simulated,
        detail,
        status: this.status(row.action),
        timestamp: row.createdAt.toISOString(),
      };
    });
  }

  private affectedName(
    entityType: string,
    entityId: string,
    names: { election: string | null; constituency: string | null; station: string | null; agent: string | null; organization: string | null; user: string | null },
  ) {
    if (entityType === 'Election') return names.election;
    if (entityType === 'Constituency') return names.constituency;
    if (entityType === 'Organization') return names.organization;
    if (entityType === 'User') return names.user;
    if (entityType === 'PollingStation') return names.station;
    if (entityType === 'PollingAgentAssignment') return names.agent || names.station;
    if (entityType === 'ElectionContest') return names.constituency || names.election;
    if (entityType === 'ResultSubmission') return names.station || names.constituency;
    return names.station || names.constituency || names.election || names.agent || names.organization || names.user || (UUID_RE.test(entityId) ? null : entityId);
  }

  private recordedChange(action: string, data: Record<string, unknown>, previousStation: string | null, nextStation: string | null) {
    if (action === 'AGENT_REASSIGNED' || action === 'AGENT_ASSIGNED' || action === 'AGENT_UNASSIGNED' || action === 'POLLING_AGENT_ASSIGNED') {
      return { previous: previousStation, next: action === 'AGENT_UNASSIGNED' ? null : nextStation };
    }
    const previousObject = data.previous && typeof data.previous === 'object' && !Array.isArray(data.previous) ? (data.previous as Record<string, unknown>) : null;
    const nextObject = data.updated && typeof data.updated === 'object' && !Array.isArray(data.updated) ? (data.updated as Record<string, unknown>) : null;
    if (action.endsWith('_RENAMED')) {
      return { previous: asText(data.previousName) || asText(previousObject?.name), next: asText(data.name) || asText(nextObject?.name) };
    }
    if (action === 'ELECTION_REOPENED' || ELECTION_STATUS_RECORDED[action]) {
      return {
        previous: statusLabel(asText(data.previousStatus) || asText(previousObject?.status)),
        next: ELECTION_STATUS_RECORDED[action] || statusLabel(asText(data.newStatus) || asText(data.status) || asText(nextObject?.status)),
      };
    }
    return {
      previous:
        asText(data.previousStatus) ||
        asText(previousObject?.title) ||
        asText(previousObject?.name) ||
        this.recordedCount(data.previousTotal),
      next:
        asText(data.newStatus) ||
        asText(nextObject?.title) ||
        asText(nextObject?.name) ||
        this.recordedCount(data.cumulativeTotal ?? data.votesReceived),
    };
  }

  private recordedCount(value: unknown) {
    if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) return value.trim();
    return null;
  }

  private detail(action: string, data: Record<string, unknown>, votesAdded: unknown) {
    if (action === 'PARTY_REPORTED_CANDIDATE_VOTES_INCREMENT' || action === 'PARTY_REPORTED_CANDIDATE_VOTES_ACCEPTED') {
      const previous = data.previousTotal;
      const total = data.cumulativeTotal ?? data.votesReceived;
      const added = votesAdded == null || votesAdded === '' ? null : votesAdded;
      const parts = [
        added == null ? null : `+${added} votes`,
        previous == null || previous === '' ? null : `previous ${previous}`,
        total == null || total === '' ? null : `station total ${total}`,
      ].filter(Boolean);
      return parts.length ? parts.join(', ') : 'Votes submitted.';
    }
    if (action === 'EVIDENCE_ATTACHED') return 'Form-45 photo attached. Vote counts were not changed.';
    if (action === 'AGENT_REASSIGNED') return 'Agent moved between authorized polling stations.';
    if (action === 'AGENT_UNASSIGNED') return 'Agent unassigned from a polling station.';
    if (action === 'AGENT_ASSIGNED' || action === 'POLLING_AGENT_ASSIGNED') return 'Agent assigned to an authorized polling station.';
    if (action === 'POLLING_AGENT_ACCOUNT_CREATED') return 'Polling agent account created and credentials emailed.';
    if (action === 'POLLING_AGENT_CONTACT_UPDATED') return 'Polling agent phone number updated.';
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
      const previous = typeof data.previousStatus === 'string' ? data.previousStatus.replace(/_/g, ' ') : '';
      const reason = typeof data.reason === 'string' && data.reason.trim() ? data.reason.trim() : '';
      const from = previous ? `Reopened from ${previous}.` : 'Reopened. Previous status was not recorded.';
      return reason ? `${from} Reason: ${reason}` : from;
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
