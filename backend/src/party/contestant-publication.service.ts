import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ContestantAffiliation,
  NumericalStatus,
  Prisma,
  RosterPublicationStatus,
  RosterSourceKind,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PublishRosterDto } from './dto/contestant.dto';

const OPEN_STATUSES = ['ACTIVE', 'INVITED'] as const;

@Injectable()
export class ContestantPublicationService {
  private readonly rosterCache = new Map<string, { expires: number; value: { roster: { status: string; version: number }; version: { id: string }; snapshot: Array<Record<string, unknown>> } | null }>();
  private readonly rosterAssignmentCache = new Map<string, { expires: number }>();
  private readonly lockedRosterVersionCache = new Map<string, { expires: number; versionId: string }>();

  constructor(private prisma: PrismaService) {}

  async review(organizationId: string, contestId: string, actorId: string) {
    const contest = await this.contest(contestId);
    const roster = await this.ensure(organizationId, contest.id);
    const report = await this.inspect(organizationId, contest);
    if (report.issues.length === 0) {
      await this.prisma.contestantRoster.update({
        where: { id: roster.id },
        data: { reviewedAt: new Date(), reviewedByUserId: actorId },
      });
    }
    return { ...report, reviewed: report.issues.length === 0, officiallyVerified: false };
  }

  async publish(actorId: string, organizationId: string, dto: PublishRosterDto, meta: { ip?: string; ua?: string }) {
    if (!dto.confirmed) throw new BadRequestException('Confirm that you have reviewed this contestant list.');
    const contest = await this.contest(dto.contestId);
    const roster = await this.ensure(organizationId, contest.id);
    if (roster.status === RosterPublicationStatus.LOCKED) {
      throw new ConflictException('This roster is locked because accepted results reference it.');
    }
    if (dto.sourceKind === 'FORM_33' && !dto.completenessAcknowledged) {
      throw new BadRequestException('Acknowledge completeness before recording a Form-33 source. This does not mark the roster officially verified.');
    }
    if (dto.sourceKind === 'FORM_33' && !dto.sourceReference?.trim()) {
      throw new BadRequestException('Record the Form-33 reference. Official verification is not applied automatically.');
    }
    const report = await this.inspect(organizationId, contest);
    if (report.issues.length) {
      throw new BadRequestException(report.issues.join(' '));
    }
    const published = await this.prisma.$transaction(async (tx) => {
      const current = await tx.contestantRoster.findUniqueOrThrow({ where: { id: roster.id } });
      const version = current.version + 1;
      const rows = await this.rows(tx, organizationId, contest.id);
      const snapshot = rows.map((row) => ({
        id: row.id,
        displayName: row.candidateName,
        affiliation: row.affiliation,
        partyName: row.partyName,
        isIndependent: row.isIndependent,
        symbol: row.partySymbol,
        ballotNumber: row.ballotNumber,
        candidateProfileId: row.candidateProfileId,
      }));
      const versionRow = await tx.contestantRosterVersion.create({
        data: {
          rosterId: current.id,
          version,
          publishedByUserId: actorId,
          contestantCount: snapshot.length,
          snapshot,
        },
      });
      const referenced = await this.referenced(tx, organizationId, contest.id);
      const status = referenced ? RosterPublicationStatus.LOCKED : RosterPublicationStatus.PUBLISHED;
      const saved = await tx.contestantRoster.update({
        where: { id: current.id },
        data: {
          status,
          version,
          reviewedAt: new Date(),
          reviewedByUserId: actorId,
          publishedAt: new Date(),
          publishedByUserId: actorId,
          lockedAt: referenced ? new Date() : null,
          sourceKind: dto.sourceKind as RosterSourceKind,
          sourceReference: dto.sourceReference?.trim() || null,
          sourceNotedAt: dto.sourceKind === 'NONE' ? null : new Date(),
          completenessAcknowledged: dto.completenessAcknowledged,
          officiallyVerified: false,
        },
        include: { publishedByUser: { select: { fullName: true } } },
      });
      await tx.auditLog.create({
        data: {
          userId: actorId,
          organizationId,
          action: 'CONTESTANT_ROSTER_PUBLISHED',
          entityType: 'ContestantRoster',
          entityId: saved.id,
          ipAddress: meta.ip,
          userAgent: meta.ua,
          metadata: {
            contestId: contest.id,
            version,
            status,
            snapshotId: versionRow.id,
            contestantCount: snapshot.length,
            sourceKind: dto.sourceKind,
            officiallyVerified: false,
          },
        },
      });
      return { saved, version, snapshotId: versionRow.id, status };
    });
    this.rosterCache.delete(`${organizationId}:${contest.id}`);
    this.lockedRosterVersionCache.delete(`${organizationId}:${contest.id}`);
    const publishedReport = await this.inspect(organizationId, contest);
    return {
      ...publishedReport,
      status: published.status,
      version: published.version,
      snapshotId: published.snapshotId,
      officiallyVerified: false,
      publishedAt: published.saved.publishedAt,
      publisher: published.saved.publishedByUser?.fullName || null,
    };
  }

  async revise(actorId: string, organizationId: string, contestId: string, meta: { ip?: string; ua?: string }) {
    const contest = await this.contest(contestId);
    const roster = await this.prisma.contestantRoster.findUnique({
      where: { organizationId_contestId: { organizationId, contestId: contest.id } },
    });
    if (!roster) throw new NotFoundException('Roster not found.');
    if (roster.status === RosterPublicationStatus.LOCKED || (await this.referenced(this.prisma, organizationId, contest.id))) {
      throw new ConflictException('Accepted results reference this roster. Identity changes require an audited correction request.');
    }
    if (roster.status === RosterPublicationStatus.DRAFT) return { status: roster.status, version: roster.version };
    const saved = await this.prisma.contestantRoster.update({
      where: { id: roster.id },
      data: { status: RosterPublicationStatus.DRAFT },
    });
    this.rosterCache.delete(`${organizationId}:${contest.id}`);
    this.lockedRosterVersionCache.delete(`${organizationId}:${contest.id}`);
    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        organizationId,
        action: 'CONTESTANT_ROSTER_REOPENED',
        entityType: 'ContestantRoster',
        entityId: roster.id,
        ipAddress: meta.ip,
        userAgent: meta.ua,
        metadata: { contestId: contest.id, version: roster.version },
      },
    });
    return { status: saved.status, version: saved.version };
  }

  async requestCorrection(
    actorId: string,
    organizationId: string,
    contestantId: string,
    reason: string,
    changes: Record<string, unknown>,
    meta: { ip?: string; ua?: string },
  ) {
    const contestant = await this.prisma.contestCandidate.findUnique({ where: { id: contestantId } });
    if (!contestant || contestant.managedByOrganizationId !== organizationId) {
      throw new ForbiddenException('That contestant belongs to another party roster.');
    }
    const roster = await this.prisma.contestantRoster.findUnique({
      where: { organizationId_contestId: { organizationId, contestId: contestant.contestId } },
    });
    if (!roster || roster.status !== RosterPublicationStatus.LOCKED) {
      throw new ConflictException('Use the draft editor. Audited correction is for a locked roster.');
    }
    const before = {
      displayName: contestant.candidateName,
      partyName: contestant.partyName,
      symbol: contestant.partySymbol,
      ballotNumber: contestant.ballotNumber,
      affiliation: contestant.affiliation,
      candidateProfileId: contestant.candidateProfileId,
    };
    const request = await this.prisma.contestantCorrectionRequest.create({
      data: {
        rosterId: roster.id,
        contestCandidateId: contestant.id,
        requestedByUserId: actorId,
        reason: reason.trim(),
        requestedChanges: { before, requested: changes } as Prisma.InputJsonValue,
        applied: false,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        organizationId,
        action: 'CONTESTANT_CORRECTION_REQUESTED',
        entityType: 'ContestantCorrectionRequest',
        entityId: request.id,
        ipAddress: meta.ip,
        userAgent: meta.ua,
        metadata: { contestantId: contestant.id, contestId: contestant.contestId, applied: false },
      },
    });
    const after = await this.prisma.contestCandidate.findUnique({ where: { id: contestant.id } });
    return {
      id: request.id,
      applied: false,
      message: 'Correction recorded for audit. Contestant identity and existing vote attribution were not changed.',
      identity: {
        displayName: after?.candidateName,
        ballotNumber: after?.ballotNumber,
        candidateProfileId: after?.candidateProfileId,
      },
    };
  }

  async forAgent(user: { id: string; organizationId: string | null; role: string }, contestId: string) {
    const loaded = await this.loadAgentRoster(user, contestId);
    if (!loaded) throw new ForbiddenException('Your party has not published the contestant list for this contest.');
    return {
      contestId,
      organizationId: user.organizationId,
      status: loaded.roster.status,
      version: loaded.roster.version,
      versionId: loaded.version.id,
      officiallyVerified: false,
      contestants: loaded.snapshot,
    };
  }

  async contestantsForAgent(
    user: { id: string; organizationId: string | null },
    contestId: string,
    options?: { required?: boolean },
  ) {
    const loaded = await this.loadAgentRoster(user, contestId);
    if (!loaded) {
      if (options?.required) throw new ForbiddenException('Your party has not published the contestant list for this contest.');
      return [];
    }
    return this.portalContestants(loaded.snapshot);
  }

  private async loadAgentRoster(user: { id: string; organizationId: string | null }, contestId: string) {
    if (!user.organizationId) throw new ForbiddenException('You are not authorized for this roster.');
    const assignmentKey = `${user.id}:${user.organizationId}:${contestId}`;
    const assignmentCached = this.rosterAssignmentCache.get(assignmentKey);
    if (!assignmentCached || assignmentCached.expires <= Date.now()) {
      const assignment = await this.prisma.pollingAgentAssignment.findFirst({
        where: { userId: user.id, organizationId: user.organizationId, contestId, status: 'ACTIVE' },
      });
      if (!assignment) throw new ForbiddenException('You are not assigned to this contest.');
      this.rosterAssignmentCache.set(assignmentKey, { expires: Date.now() + 2000 });
    }
    const cacheKey = `${user.organizationId}:${contestId}`;
    const cached = this.rosterCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) return cached.value;
    const roster = await this.prisma.contestantRoster.findUnique({
      where: { organizationId_contestId: { organizationId: user.organizationId, contestId } },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    const version = roster?.versions[0];
    const value =
      !roster || roster.status === RosterPublicationStatus.DRAFT || !version
        ? null
        : { roster, version, snapshot: version.snapshot as Array<Record<string, unknown>> };
    this.rosterCache.set(cacheKey, { expires: Date.now() + 2000, value });
    return value;
  }

  private portalContestants(snapshot: Array<Record<string, unknown>>) {
    return [...snapshot]
      .map((row) => {
        const id = typeof row.id === 'string' ? row.id : '';
        if (!id) return null;
        const profileId = typeof row.candidateProfileId === 'string' ? row.candidateProfileId : null;
        const name = typeof row.displayName === 'string' ? row.displayName : typeof row.candidateName === 'string' ? row.candidateName : '';
        const symbol = typeof row.symbol === 'string' ? row.symbol : typeof row.partySymbol === 'string' ? row.partySymbol : null;
        return {
          id,
          candidateName: name,
          partyName: typeof row.partyName === 'string' ? row.partyName : null,
          affiliation: typeof row.affiliation === 'string' ? row.affiliation : null,
          ballotNumber: typeof row.ballotNumber === 'number' ? row.ballotNumber : null,
          partySymbol: symbol,
          isIndependent: row.isIndependent === true || row.affiliation === 'INDEPENDENT',
          candidateProfileId: profileId,
          candidateProfile: profileId ? { id: profileId } : null,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null)
      .sort((left, right) => (left.ballotNumber ?? Number.MAX_SAFE_INTEGER) - (right.ballotNumber ?? Number.MAX_SAFE_INTEGER));
  }

  async stampNewSubmission(tx: Prisma.TransactionClient, actorId: string, organizationId: string, contestId: string) {
    const cacheKey = `${organizationId}:${contestId}`;
    const cached = this.lockedRosterVersionCache.get(cacheKey);
    if (cached && cached.expires > Date.now()) return cached.versionId;
    const roster = await tx.contestantRoster.findUnique({
      where: { organizationId_contestId: { organizationId, contestId } },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!roster) return undefined;
    const version = roster.versions[0];
    if (roster.status === RosterPublicationStatus.DRAFT || !version) {
      throw new BadRequestException('Publish the contestant roster before recording candidate-wise results.');
    }
    if (roster.status === RosterPublicationStatus.PUBLISHED) {
      await tx.contestantRoster.update({
        where: { id: roster.id },
        data: { status: RosterPublicationStatus.LOCKED, lockedAt: new Date() },
      });
      await tx.auditLog.create({
        data: {
          userId: actorId,
          organizationId,
          action: 'CONTESTANT_ROSTER_LOCKED',
          entityType: 'ContestantRoster',
          entityId: roster.id,
          metadata: { contestId, versionId: version.id },
        },
      });
    }
    this.lockedRosterVersionCache.set(cacheKey, { expires: Date.now() + 5000, versionId: version.id });
    return version.id;
  }

  async assertDraft(organizationId: string, contestId: string) {
    const roster = await this.prisma.contestantRoster.findUnique({
      where: { organizationId_contestId: { organizationId, contestId } },
    });
    if (!roster || roster.status === RosterPublicationStatus.DRAFT) return;
    if (roster.status === RosterPublicationStatus.LOCKED) {
      throw new ConflictException('This roster is locked because accepted results reference it.');
    }
    throw new ConflictException('Return the published roster to draft before changing contestants.');
  }

  private async inspect(organizationId: string, contest: Awaited<ReturnType<ContestantPublicationService['contest']>>) {
    const party = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    const rows = await this.rows(this.prisma, organizationId, contest.id);
    const profiles = await this.prisma.candidateProfile.findMany({
      where: {
        organizationId,
        contestRegistrations: { some: { contestId: contest.id } },
        user: { status: { in: [...OPEN_STATUSES] } },
      },
      include: { user: { select: { fullName: true } } },
    });
    const issues: string[] = [];
    if (!rows.length) issues.push('Add at least one contestant before publishing.');
    const seen = new Set<string>();
    const ballots = new Set<number>();
    for (const row of rows) {
      if (!row.candidateName.trim()) issues.push('Every contestant needs a name.');
      const key = `${row.affiliation}|${row.candidateName.trim().toLocaleLowerCase()}|${row.partyName.trim().toLocaleLowerCase()}`;
      if (seen.has(key)) issues.push(`Duplicate roster identity: ${row.candidateName}.`);
      seen.add(key);
      if (ballots.has(row.ballotNumber)) issues.push(`Ballot order ${row.ballotNumber} is used more than once.`);
      ballots.add(row.ballotNumber);
      if (row.affiliation === ContestantAffiliation.INDEPENDENT) {
        if (!row.isIndependent || row.partyName !== 'Independent') {
          issues.push(`${row.candidateName} is not consistently marked Independent.`);
        }
      }
      if (row.affiliation === ContestantAffiliation.OPPOSING_PARTY) {
        if (!row.partyName.trim() || row.partyName.toLocaleLowerCase() === party?.name.toLocaleLowerCase()) {
          issues.push(`${row.candidateName} needs a distinct opposing affiliation.`);
        }
        if (row.candidateProfileId) issues.push(`${row.candidateName} must not be linked to a login account.`);
      }
      if (row.affiliation === ContestantAffiliation.OWN_PARTY) {
        if (!row.candidateProfileId) issues.push(`${row.candidateName} is not linked to a candidate account.`);
        if (party && row.partyName !== party.name) issues.push(`${row.candidateName} must use your party affiliation.`);
      }
      if (row.partySymbol != null && !row.partySymbol.trim()) issues.push(`${row.candidateName} has a blank election symbol.`);
    }
    const linked = new Set(rows.map((row) => row.candidateProfileId).filter((id): id is string => Boolean(id)));
    for (const profile of profiles) {
      if (!linked.has(profile.id)) issues.push(`Assigned candidate ${profile.user.fullName} is not on the roster.`);
    }
    if (!rows.some((row) => row.affiliation === ContestantAffiliation.OWN_PARTY && row.candidateProfileId)) {
      issues.push('Link the assigned own-party candidate before publishing.');
    }
    const own = rows.filter((row) => row.affiliation === ContestantAffiliation.OWN_PARTY);
    const opposing = rows.filter((row) => row.affiliation === ContestantAffiliation.OPPOSING_PARTY);
    const independents = rows.filter((row) => row.affiliation === ContestantAffiliation.INDEPENDENT);
    const roster = await this.prisma.contestantRoster.findUnique({
      where: { organizationId_contestId: { organizationId, contestId: contest.id } },
      include: { publishedByUser: { select: { fullName: true } } },
    });
    return {
      contestId: contest.id,
      electionId: contest.constituency.electionId,
      electionTitle: contest.constituency.election.title,
      constituencyId: contest.constituencyId,
      constituencyCode: contest.constituency.code,
      constituencyName: contest.constituency.name,
      status: roster?.status || RosterPublicationStatus.DRAFT,
      version: roster?.version || 0,
      publishedAt: roster?.publishedAt || null,
      publisher: roster?.publishedByUser?.fullName || null,
      lockedAt: roster?.lockedAt || null,
      sourceKind: roster?.sourceKind || RosterSourceKind.NONE,
      sourceReference: roster?.sourceReference || null,
      officiallyVerified: false,
      total: rows.length,
      ownCandidate: own[0] ? { id: own[0].id, displayName: own[0].candidateName, symbol: own[0].partySymbol } : null,
      opposing: opposing.map((row) => ({ id: row.id, displayName: row.candidateName, partyName: row.partyName })),
      independents: independents.map((row) => ({ id: row.id, displayName: row.candidateName, symbol: row.partySymbol })),
      issues,
    };
  }

  private async rows(db: Prisma.TransactionClient | PrismaService, organizationId: string, contestId: string) {
    return db.contestCandidate.findMany({
      where: { contestId, managedByOrganizationId: organizationId, rosterStatus: 'ACTIVE' },
      orderBy: { ballotNumber: 'asc' },
    });
  }

  private async referenced(db: Prisma.TransactionClient | PrismaService, organizationId: string, contestId: string) {
    const hit = await db.candidateVoteEntry.findFirst({
      where: {
        contestCandidate: { contestId, managedByOrganizationId: organizationId },
        submission: { organizationId, isLatestAccepted: true, numericalStatus: NumericalStatus.PROVISIONAL_ACCEPTED },
      },
      select: { id: true },
    });
    return Boolean(hit);
  }

  private async ensure(organizationId: string, contestId: string) {
    return this.prisma.contestantRoster.upsert({
      where: { organizationId_contestId: { organizationId, contestId } },
      update: {},
      create: { organizationId, contestId },
    });
  }

  private async contest(contestId: string) {
    const contest = await this.prisma.electionContest.findUnique({
      where: { id: contestId },
      include: { constituency: { include: { election: true } } },
    });
    if (!contest) throw new NotFoundException('Contest not found.');
    if (!['SCHEDULED', 'POLLING_ACTIVE'].includes(contest.constituency.election.status)) {
      throw new ForbiddenException('Your party is not authorized to manage contestants for this contest.');
    }
    return contest;
  }
}
