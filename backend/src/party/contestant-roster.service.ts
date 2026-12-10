import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AccountStatus,
  ContestantAffiliation,
  ContestantImportStatus,
  ContestantRosterStatus,
  ElectionStatus,
  Prisma,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ContestantPublicationService } from './contestant-publication.service';
import { CreateContestantDto, UpdateContestantDto } from './dto/contestant.dto';
import { contestantTemplate, readContestantFile, type RawContestantRow } from './contestant-import-file';
import { createUnverifiedContestantIdentity } from './contestant-identity';

const AUTHORIZED_ELECTION_STATUSES: ElectionStatus[] = [ElectionStatus.SCHEDULED, ElectionStatus.POLLING_ACTIVE];

const contestantInclude = {
  contest: { include: { constituency: { include: { election: true } } } },
  managedByOrganization: { select: { id: true, name: true } },
} satisfies Prisma.ContestCandidateInclude;

type ContestantRow = Prisma.ContestCandidateGetPayload<{ include: typeof contestantInclude }>;

type ImportPreviewRow = {
  row: number;
  displayName: string;
  affiliation: ContestantAffiliation | null;
  partyName: string;
  symbol: string | null;
  ballotNumber: number | null;
  candidateProfileId: string | null;
  errors: string[];
  uncertain?: string[];
};

@Injectable()
export class ContestantRosterService {
  constructor(
    private prisma: PrismaService,
    private publication: ContestantPublicationService,
  ) {}

  async list(organizationId: string, contestId: string) {
    const contest = await this.authorizedContest(contestId);
    const rows = await this.prisma.contestCandidate.findMany({
      where: {
        contestId: contest.id,
        managedByOrganizationId: organizationId,
        rosterStatus: ContestantRosterStatus.ACTIVE,
      },
      include: contestantInclude,
      orderBy: [{ ballotNumber: 'asc' }, { candidateName: 'asc' }],
    });
    const locked = await this.lockedIds(rows.map((row) => row.id));
    return rows.map((row) => ({ ...this.present(row), locked: locked.has(row.id) }));
  }

  async one(organizationId: string, id: string) {
    const row = await this.owned(organizationId, id);
    const locked = await this.lockedIds([row.id]);
    return { ...this.present(row), locked: locked.has(row.id) };
  }

  async create(actorId: string, organizationId: string, dto: CreateContestantDto, meta: { ip?: string; ua?: string }) {
    const contest = await this.authorizedContest(dto.contestId);
    await this.publication.assertDraft(organizationId, contest.id);
    const party = await this.activeParty(organizationId);
    const displayName = dto.displayName.trim();
    let created: ContestantRow;
    try {
      created = await this.prisma.$transaction(async (tx) => {
      const draft = await this.draftForCreate(tx, {
        actorOrganizationId: organizationId,
        partyName: party.name,
        partySymbol: party.officialSymbol,
        contestId: contest.id,
        displayName,
        dto,
      });
      await this.assertIdentityAvailable(tx, {
        contestId: contest.id,
        organizationId,
        affiliation: draft.affiliation,
        displayName: draft.candidateName,
        partyName: draft.partyName,
      });
      const ballotNumber = await this.ballotNumber(tx, contest.id, organizationId, dto.ballotNumber);
      const identity = await createUnverifiedContestantIdentity(tx, {
        contestId: contest.id,
        organizationId,
        displayName: draft.candidateName,
        affiliation: draft.affiliation,
        partyName: draft.partyName,
        symbol: draft.partySymbol,
        isIndependent: draft.isIndependent,
      });
      const row = await tx.contestCandidate.create({
        data: {
          contestId: contest.id,
          identityId: identity.id,
          candidateProfileId: draft.candidateProfileId,
          candidateName: draft.candidateName,
          partyName: draft.partyName,
          partySymbol: draft.partySymbol,
          ballotNumber,
          managedByOrganizationId: organizationId,
          affiliation: draft.affiliation,
          isIndependent: draft.isIndependent,
          rosterStatus: ContestantRosterStatus.ACTIVE,
        },
        include: contestantInclude,
      });
      await tx.auditLog.create({
        data: {
          userId: actorId,
          organizationId,
          action: 'CONTESTANT_CREATED',
          entityType: 'ContestCandidate',
          entityId: row.id,
          ipAddress: meta.ip,
          userAgent: meta.ua,
          metadata: {
            contestId: contest.id,
            constituencyId: contest.constituencyId,
            electionId: contest.constituency.electionId,
            affiliation: row.affiliation,
            isIndependent: row.isIndependent,
            candidateProfileId: row.candidateProfileId,
            ballotNumber: row.ballotNumber,
          },
        },
      });
      return row;
    });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('That contestant conflicts with an existing roster entry.');
      }
      throw error;
    }
    return this.present(created);
  }

  async update(
    actorId: string,
    organizationId: string,
    id: string,
    dto: UpdateContestantDto,
    meta: { ip?: string; ua?: string },
  ) {
    const existing = await this.owned(organizationId, id);
    await this.authorizedContest(existing.contestId);
    await this.publication.assertDraft(organizationId, existing.contestId);
    await this.assertUnreferenced(existing.id, 'Contestant is referenced by result records and cannot be changed.');
    const party = await this.activeParty(organizationId);
    const updated = await this.prisma.$transaction(async (tx) => {
      const nextName = dto.displayName?.trim() || existing.candidateName;
      let nextPartyName = existing.partyName;
      if (existing.affiliation === ContestantAffiliation.OPPOSING_PARTY && dto.partyName) {
        nextPartyName = this.opposingLabel(dto.partyName, party.name);
      }
      if (existing.affiliation === ContestantAffiliation.INDEPENDENT) {
        nextPartyName = 'Independent';
      }
      if (existing.affiliation === ContestantAffiliation.OWN_PARTY) {
        nextPartyName = party.name;
      }
      await this.assertIdentityAvailable(tx, {
        contestId: existing.contestId,
        organizationId,
        affiliation: existing.affiliation,
        displayName: nextName,
        partyName: nextPartyName,
        exceptId: existing.id,
      });
      const ballotNumber =
        dto.ballotNumber && dto.ballotNumber !== existing.ballotNumber
          ? await this.ballotNumber(tx, existing.contestId, organizationId, dto.ballotNumber, existing.id)
          : existing.ballotNumber;
      const row = await tx.contestCandidate.update({
        where: { id: existing.id },
        data: {
          candidateName: nextName,
          partyName: nextPartyName,
          partySymbol: dto.symbol !== undefined ? dto.symbol.trim() || null : existing.partySymbol,
          ballotNumber,
        },
        include: contestantInclude,
      });
      await tx.auditLog.create({
        data: {
          userId: actorId,
          organizationId,
          action: 'CONTESTANT_UPDATED',
          entityType: 'ContestCandidate',
          entityId: row.id,
          ipAddress: meta.ip,
          userAgent: meta.ua,
          metadata: {
            contestId: row.contestId,
            previousName: existing.candidateName,
            displayName: row.candidateName,
            ballotNumber: row.ballotNumber,
          },
        },
      });
      return row;
    });
    return this.present(updated);
  }

  async remove(actorId: string, organizationId: string, id: string, meta: { ip?: string; ua?: string }) {
    const existing = await this.owned(organizationId, id);
    await this.authorizedContest(existing.contestId);
    await this.publication.assertDraft(organizationId, existing.contestId);
    await this.assertUnreferenced(existing.id, 'Contestant is referenced by result records and cannot be removed.');
    await this.prisma.$transaction(async (tx) => {
      await tx.auditLog.create({
        data: {
          userId: actorId,
          organizationId,
          action: 'CONTESTANT_REMOVED',
          entityType: 'ContestCandidate',
          entityId: existing.id,
          ipAddress: meta.ip,
          userAgent: meta.ua,
          metadata: {
            contestId: existing.contestId,
            displayName: existing.candidateName,
            affiliation: existing.affiliation,
            candidateProfileId: existing.candidateProfileId,
          },
        },
      });
      await tx.contestCandidate.delete({ where: { id: existing.id } });
    });
    return { id: existing.id, removed: true };
  }

  private async draftForCreate(
    tx: Prisma.TransactionClient,
    input: {
      actorOrganizationId: string;
      partyName: string;
      partySymbol: string | null;
      contestId: string;
      displayName: string;
      dto: CreateContestantDto;
    },
  ) {
    if (input.dto.candidateProfileId && input.dto.affiliation !== 'OWN_PARTY') {
      throw new BadRequestException('Only an own-party contestant can reference a candidate account.');
    }
    if (input.dto.affiliation === 'OWN_PARTY') {
      const profile = await tx.candidateProfile.findUnique({
        where: { id: input.dto.candidateProfileId },
        include: { user: true },
      });
      if (!profile || profile.organizationId !== input.actorOrganizationId) {
        throw new ForbiddenException('That candidate does not belong to your party.');
      }
      const registered = await tx.candidateContestRegistration.findFirst({
        where: { candidateProfileId: profile.id, contestId: input.contestId },
        select: { id: true },
      });
      if (!registered) {
        throw new ForbiddenException('That candidate is not assigned to this contest.');
      }
      if (profile.user.fullName.trim().toLocaleLowerCase() !== input.displayName.toLocaleLowerCase()) {
        throw new BadRequestException('Own-party contestant name must match the existing candidate account.');
      }
      const already = await tx.contestCandidate.findFirst({
        where: { contestId: input.contestId, candidateProfileId: profile.id },
      });
      if (already) {
        throw new ConflictException('This candidate is already on the contestant roster.');
      }
      return {
        affiliation: ContestantAffiliation.OWN_PARTY,
        isIndependent: false,
        candidateProfileId: profile.id,
        candidateName: profile.user.fullName.trim(),
        partyName: input.partyName,
        partySymbol: input.dto.symbol?.trim() || profile.electoralSymbol || input.partySymbol,
      };
    }
    if (input.dto.affiliation === 'INDEPENDENT') {
      return {
        affiliation: ContestantAffiliation.INDEPENDENT,
        isIndependent: true,
        candidateProfileId: null,
        candidateName: input.displayName,
        partyName: 'Independent',
        partySymbol: input.dto.symbol?.trim() || null,
      };
    }
    return {
      affiliation: ContestantAffiliation.OPPOSING_PARTY,
      isIndependent: false,
      candidateProfileId: null,
      candidateName: input.displayName,
      partyName: this.opposingLabel(input.dto.partyName || '', input.partyName),
      partySymbol: input.dto.symbol?.trim() || null,
    };
  }

  private opposingLabel(label: string, ownPartyName: string) {
    const partyName = label.trim();
    if (!partyName) throw new BadRequestException('Opposing contestant requires a political affiliation label.');
    if (partyName.toLocaleLowerCase() === ownPartyName.trim().toLocaleLowerCase()) {
      throw new BadRequestException('Opposing contestant cannot use your own party label.');
    }
    return partyName;
  }

  private async assertIdentityAvailable(
    tx: Prisma.TransactionClient,
    input: {
      contestId: string;
      organizationId: string;
      affiliation: ContestantAffiliation;
      displayName: string;
      partyName: string;
      exceptId?: string;
    },
  ) {
    const rows = await tx.contestCandidate.findMany({
      where: {
        contestId: input.contestId,
        managedByOrganizationId: input.organizationId,
        affiliation: input.affiliation,
        rosterStatus: ContestantRosterStatus.ACTIVE,
        ...(input.exceptId ? { id: { not: input.exceptId } } : {}),
      },
      select: { id: true, candidateName: true, partyName: true },
    });
    const name = input.displayName.toLocaleLowerCase();
    const party = input.partyName.toLocaleLowerCase();
    if (rows.some((row) => row.candidateName.toLocaleLowerCase() === name && row.partyName.toLocaleLowerCase() === party)) {
      throw new ConflictException('A contestant with this name and affiliation is already on your roster.');
    }
  }

  private async ballotNumber(
    tx: Prisma.TransactionClient,
    contestId: string,
    organizationId: string,
    requested: number | undefined,
    exceptId?: string,
  ) {
    if (requested) {
      const taken = await tx.contestCandidate.findFirst({
        where: {
          contestId,
          managedByOrganizationId: organizationId,
          ballotNumber: requested,
          ...(exceptId ? { id: { not: exceptId } } : {}),
        },
      });
      if (taken) throw new ConflictException('That ballot order is already used on your roster.');
      return requested;
    }
    const max = await tx.contestCandidate.aggregate({
      where: { contestId, managedByOrganizationId: organizationId },
      _max: { ballotNumber: true },
    });
    return (max._max.ballotNumber ?? 0) + 1;
  }

  private async assertUnreferenced(contestCandidateId: string, message: string) {
    const votes = await this.prisma.candidateVoteEntry.count({ where: { contestCandidateId } });
    if (votes > 0) throw new ConflictException(message);
  }

  private async owned(organizationId: string, id: string) {
    const row = await this.prisma.contestCandidate.findUnique({
      where: { id },
      include: contestantInclude,
    });
    if (!row) throw new NotFoundException('Contestant not found.');
    if (row.managedByOrganizationId !== organizationId) {
      throw new ForbiddenException('That contestant belongs to another party roster.');
    }
    return row;
  }

  private async activeParty(organizationId: string) {
    const party = await this.prisma.organization.findUnique({ where: { id: organizationId } });
    if (!party || party.status !== AccountStatus.ACTIVE) {
      throw new ForbiddenException('Your party is not authorized to manage contestants.');
    }
    return party;
  }

  private async authorizedContest(contestId: string) {
    const contest = await this.prisma.electionContest.findUnique({
      where: { id: contestId },
      include: { constituency: { include: { election: true } } },
    });
    if (!contest) throw new NotFoundException('Contest not found.');
    if (!AUTHORIZED_ELECTION_STATUSES.includes(contest.constituency.election.status)) {
      throw new ForbiddenException('Your party is not authorized to manage contestants for this contest.');
    }
    return contest;
  }

  template() {
    return contestantTemplate();
  }

  async listImports(organizationId: string, contestId: string) {
    const contest = await this.authorizedContest(contestId);
    const rows = await this.prisma.contestantImportBatch.findMany({
      where: { organizationId, contestId: contest.id },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        id: true,
        fileName: true,
        status: true,
        valid: true,
        rowCount: true,
        errorCount: true,
        createdAt: true,
        confirmedAt: true,
      },
    });
    return rows;
  }

  async previewImport(
    actorId: string,
    organizationId: string,
    contestId: string,
    file: { originalname: string; buffer: Buffer },
    meta: { ip?: string; ua?: string },
  ) {
    const contest = await this.authorizedContest(contestId);
    const party = await this.activeParty(organizationId);
    const rawRows = await readContestantFile(file);
    if (!rawRows.length) throw new BadRequestException('The file has no contestant rows.');
    const preview = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.contestCandidate.findMany({
        where: { contestId: contest.id, managedByOrganizationId: organizationId, rosterStatus: ContestantRosterStatus.ACTIVE },
        select: { candidateName: true, partyName: true, affiliation: true, ballotNumber: true, candidateProfileId: true },
      });
      const parties = await tx.organization.findMany({ select: { id: true, name: true, code: true, officialSymbol: true } });
      return this.reviewRows(tx, organizationId, party.name, contest.id, rawRows, existing, parties, contest.constituency.code);
    });
    const errorCount = preview.filter((row) => row.errors.length).length;
    const batch = await this.prisma.contestantImportBatch.create({
      data: {
        organizationId,
        contestId: contest.id,
        createdByUserId: actorId,
        fileName: file.originalname.slice(0, 180),
        valid: errorCount === 0,
        rowCount: preview.length,
        errorCount,
        previewJson: { raw: rawRows, rows: preview } as unknown as Prisma.InputJsonValue,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        organizationId,
        action: 'CONTESTANT_IMPORT_PREVIEWED',
        entityType: 'ContestantImportBatch',
        entityId: batch.id,
        ipAddress: meta.ip,
        userAgent: meta.ua,
        metadata: { contestId: contest.id, fileName: batch.fileName, rowCount: preview.length, errorCount },
      },
    });
    return {
      id: batch.id,
      contestId: contest.id,
      valid: errorCount === 0,
      rowCount: preview.length,
      errorCount,
      rows: preview,
    };
  }

  async confirmImport(
    actorId: string,
    organizationId: string,
    batchId: string,
    idempotencyKey: string | undefined,
    meta: { ip?: string; ua?: string },
    corrections: { row: number; displayName?: string; partyName?: string; symbol?: string; ballotNumber?: string; constituencyCode?: string; remove?: boolean }[] = [],
  ) {
    const key = idempotencyKey?.trim() || null;
    if (key) {
      const prior = await this.prisma.contestantImportBatch.findFirst({
        where: { organizationId, idempotencyKey: key, status: ContestantImportStatus.CONFIRMED },
      });
      if (prior?.resultJson) return { ...(prior.resultJson as object), replayed: true };
    }
    const batch = await this.prisma.contestantImportBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw new NotFoundException('Import preview not found.');
    if (batch.organizationId !== organizationId) {
      throw new ForbiddenException('That import belongs to another party roster.');
    }
    if (batch.status === ContestantImportStatus.CONFIRMED) return { ...(batch.resultJson as object), replayed: true };
    await this.publication.assertDraft(organizationId, batch.contestId);
    const contest = await this.authorizedContest(batch.contestId);
    const party = await this.activeParty(organizationId);
    const stored = batch.previewJson as { raw?: RawContestantRow[]; rows?: ImportPreviewRow[] } | ImportPreviewRow[];
    const rawRows = Array.isArray(stored) ? null : stored.raw || null;
    const corrected = rawRows ? this.applyContestantCorrections(rawRows, corrections) : null;
    const preview = corrected
      ? await this.prisma.$transaction(async (tx) => {
          const existing = await tx.contestCandidate.findMany({
            where: { contestId: contest.id, managedByOrganizationId: organizationId, rosterStatus: ContestantRosterStatus.ACTIVE },
            select: { candidateName: true, partyName: true, affiliation: true, ballotNumber: true, candidateProfileId: true },
          });
          const parties = await tx.organization.findMany({ select: { id: true, name: true, code: true, officialSymbol: true } });
          return this.reviewRows(tx, organizationId, party.name, contest.id, corrected, existing, parties, contest.constituency.code);
        })
      : (Array.isArray(stored) ? stored : stored.rows || []);
    if (preview.some((row) => row.errors.length || !row.affiliation)) {
      throw new BadRequestException(preview.flatMap((row) => row.errors.map((error) => `Row ${row.row}: ${error}`)).join(' ') || 'Fix the preview errors before confirming this import.');
    }
    const rows = preview;
    try {
      return await this.prisma.$transaction(async (tx) => {
        const fresh = await tx.contestantImportBatch.findUnique({ where: { id: batch.id } });
        if (!fresh) throw new NotFoundException('Import preview not found.');
        if (fresh.status === ContestantImportStatus.CONFIRMED) return { ...(fresh.resultJson as object), replayed: true };
        const createdIds: string[] = [];
        for (const row of rows) {
          if (row.errors.length || !row.affiliation) {
            throw new BadRequestException('This preview is no longer valid.');
          }
          await this.assertIdentityAvailable(tx, {
            contestId: contest.id,
            organizationId,
            affiliation: row.affiliation,
            displayName: row.displayName,
            partyName: row.partyName,
          });
          if (row.candidateProfileId) {
            const profile = await tx.candidateProfile.findUnique({ where: { id: row.candidateProfileId } });
            const registered = profile
              ? await tx.candidateContestRegistration.findFirst({
                  where: { candidateProfileId: profile.id, contestId: contest.id },
                  select: { id: true },
                })
              : null;
            if (!profile || profile.organizationId !== organizationId || !registered) {
              throw new ForbiddenException('An own-party row does not match a candidate assigned to this contest.');
            }
            const already = await tx.contestCandidate.findFirst({
              where: { contestId: contest.id, candidateProfileId: profile.id },
            });
            if (already) throw new ConflictException('This candidate is already on the contestant roster.');
          }
          const ballotNumber = await this.ballotNumber(tx, contest.id, organizationId, row.ballotNumber ?? undefined);
          const identity = await createUnverifiedContestantIdentity(tx, {
            contestId: contest.id,
            organizationId,
            displayName: row.displayName,
            affiliation: row.affiliation,
            partyName: row.affiliation === ContestantAffiliation.OWN_PARTY ? party.name : row.partyName,
            symbol: row.symbol,
            isIndependent: row.affiliation === ContestantAffiliation.INDEPENDENT,
          });
          const made = await tx.contestCandidate.create({
            data: {
              contestId: contest.id,
              identityId: identity.id,
              candidateProfileId: row.candidateProfileId,
              candidateName: row.displayName,
              partyName: row.affiliation === ContestantAffiliation.OWN_PARTY ? party.name : row.partyName,
              partySymbol: row.symbol,
              ballotNumber,
              managedByOrganizationId: organizationId,
              affiliation: row.affiliation,
              isIndependent: row.affiliation === ContestantAffiliation.INDEPENDENT,
              rosterStatus: ContestantRosterStatus.ACTIVE,
            },
          });
          createdIds.push(made.id);
        }
        const result = {
          batchId: batch.id,
          contestId: contest.id,
          created: createdIds.length,
          contestantIds: createdIds,
          replayed: false,
        };
        await tx.contestantImportBatch.update({
          where: { id: batch.id },
          data: {
            status: ContestantImportStatus.CONFIRMED,
            confirmedAt: new Date(),
            idempotencyKey: key,
            resultJson: result,
          },
        });
        await tx.auditLog.create({
          data: {
            userId: actorId,
            organizationId,
            action: 'CONTESTANT_IMPORT_CONFIRMED',
            entityType: 'ContestantImportBatch',
            entityId: batch.id,
            ipAddress: meta.ip,
            userAgent: meta.ua,
            metadata: { contestId: contest.id, created: createdIds.length },
          },
        });
        return result;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        if (key) {
          const prior = await this.prisma.contestantImportBatch.findFirst({
            where: { organizationId, idempotencyKey: key, status: ContestantImportStatus.CONFIRMED },
          });
          if (prior?.resultJson) return { ...(prior.resultJson as object), replayed: true };
        }
        throw new ConflictException('That import conflicts with an existing roster entry.');
      }
      throw error;
    }
  }

  private applyContestantCorrections(
    rawRows: RawContestantRow[],
    corrections: { row: number; displayName?: string; partyName?: string; symbol?: string; ballotNumber?: string; constituencyCode?: string; remove?: boolean }[],
  ) {
    const removed = new Set(corrections.filter((item) => item.remove).map((item) => item.row));
    const byRow = new Map(corrections.filter((item) => !item.remove).map((item) => [item.row, item]));
    const kept = rawRows.filter((row) => !removed.has(row.number)).map((row) => {
      const fix = byRow.get(row.number);
      if (!fix) return row;
      const uncertain = new Set(row.uncertain || []);
      const next = { ...row };
      if (fix.displayName != null) {
        next.displayName = fix.displayName.trim();
        uncertain.delete('displayName');
      }
      if (fix.partyName != null) {
        next.partyName = fix.partyName.trim();
        next.affiliation = '';
        uncertain.delete('partyName');
      }
      if (fix.symbol != null) {
        next.symbol = fix.symbol.trim();
        uncertain.delete('symbol');
      }
      if (fix.ballotNumber != null) {
        next.ballotNumber = fix.ballotNumber.trim();
        uncertain.delete('ballotNumber');
      }
      if (fix.constituencyCode != null) {
        next.constituencyCode = fix.constituencyCode.trim();
        uncertain.delete('constituencyCode');
      }
      next.uncertain = [...uncertain];
      return next;
    });
    const added = corrections.flatMap((item) => {
      if (item.remove || rawRows.some((row) => row.number === item.row) || !item.displayName?.trim()) return [];
      return [{
        number: item.row,
        displayName: item.displayName.trim(),
        affiliation: "",
        partyName: item.partyName?.trim() || "",
        symbol: item.symbol?.trim() || "",
        ballotNumber: item.ballotNumber?.trim() || "",
        candidateProfileId: "",
        candidateEmail: "",
        constituencyCode: item.constituencyCode?.trim() || "",
      }];
    });
    return [...kept, ...added];
  }

  private async reviewRows(
    tx: Prisma.TransactionClient,
    organizationId: string,
    ownPartyName: string,
    contestId: string,
    rawRows: RawContestantRow[],
    existing: {
      candidateName: string;
      partyName: string;
      affiliation: ContestantAffiliation;
      ballotNumber: number;
      candidateProfileId: string | null;
    }[],
    parties: { id: string; name: string; code: string | null; officialSymbol: string | null }[],
    selectedConstituencyCode = '',
  ) {
    const seenIdentity = new Set(existing.map((row) => this.identityKey(row.affiliation, row.candidateName, row.partyName)));
    const seenBallot = new Set(existing.map((row) => row.ballotNumber));
    const seenProfiles = new Set(existing.map((row) => row.candidateProfileId).filter((id): id is string => Boolean(id)));
    let nextBallot = Math.max(0, ...existing.map((row) => row.ballotNumber));
    const preview: ImportPreviewRow[] = [];
    for (const raw of rawRows) {
      const errors: string[] = [];
      for (const field of raw.uncertain || []) {
        if (field === 'displayName') errors.push('The name is unclear. Correct it before confirming.');
        if (field === 'partyName') errors.push('The party is unclear. Correct it before confirming.');
        if (field === 'symbol') errors.push('The symbol is unclear. Correct it before confirming.');
        if (field === 'ballotNumber') errors.push('The serial number is unclear. Correct it before confirming.');
        if (field === 'constituencyCode') errors.push('The constituency is unclear. Correct it before confirming.');
      }
      if (raw.constituencyCode && selectedConstituencyCode && raw.constituencyCode.replace(/\s+/g, '').toUpperCase() !== selectedConstituencyCode.replace(/\s+/g, '').toUpperCase()) {
        errors.push(`This row is for ${raw.constituencyCode}, not the selected constituency.`);
      }
      let affiliation = this.parseAffiliation(raw.affiliation);
      let partyName = raw.partyName;
      const matched = partyName ? this.matchParty(partyName, parties) : null;
      if (!raw.affiliation.trim()) {
        if (this.independentParty(partyName)) {
          affiliation = ContestantAffiliation.INDEPENDENT;
          partyName = 'Independent';
        } else if (matched?.id === organizationId) {
          affiliation = ContestantAffiliation.OWN_PARTY;
          partyName = matched.name;
        } else if (partyName.trim()) {
          affiliation = ContestantAffiliation.OPPOSING_PARTY;
          if (matched) partyName = matched.name;
        }
      } else if (affiliation === ContestantAffiliation.OPPOSING_PARTY && matched && matched.id !== organizationId) {
        partyName = matched.name;
      }
      if (!raw.displayName) errors.push('Full name is required.');
      if (!affiliation) errors.push('Affiliation must be Own Party Candidate, Opposing Party Candidate, or Independent.');
      let profileId: string | null = null;
      if (affiliation === ContestantAffiliation.INDEPENDENT) partyName = 'Independent';
      if (affiliation === ContestantAffiliation.OPPOSING_PARTY) {
        if (!partyName) errors.push('Political party name is required for an opposing contestant.');
        else if (partyName.toLocaleLowerCase() === ownPartyName.toLocaleLowerCase()) {
          errors.push('Opposing contestant cannot use your own party label.');
        }
      }
      if (affiliation === ContestantAffiliation.OWN_PARTY) {
        partyName = ownPartyName;
        const profile = await this.resolveOwnProfile(tx, organizationId, contestId, raw)
          || await this.resolveOwnProfileByName(tx, organizationId, contestId, raw.displayName);
        if (!profile) errors.push('Own-party rows must match an existing candidate assigned to this contest.');
        else {
          profileId = profile.id;
          if (profile.user.fullName.trim().toLocaleLowerCase() !== raw.displayName.toLocaleLowerCase()) {
            errors.push('Own-party name must match the existing candidate account.');
          }
          if (seenProfiles.has(profile.id)) errors.push('This candidate is already on the roster or repeated in the file.');
          seenProfiles.add(profile.id);
        }
      } else if (raw.candidateProfileId || raw.candidateEmail) {
        errors.push('Only an own-party contestant can reference a candidate account.');
      }
      let ballotNumber: number | null = null;
      if (raw.ballotNumber) {
        const parsed = Number(raw.ballotNumber);
        if (!Number.isInteger(parsed) || parsed < 1) errors.push('Ballot order must be a positive integer.');
        else ballotNumber = parsed;
      } else {
        nextBallot += 1;
        ballotNumber = nextBallot;
      }
      if (ballotNumber != null) {
        if (seenBallot.has(ballotNumber)) errors.push('Ballot order conflicts with another contestant on this roster.');
        else seenBallot.add(ballotNumber);
      }
      if (affiliation && raw.displayName && partyName) {
        const key = this.identityKey(affiliation, raw.displayName, partyName);
        if (seenIdentity.has(key)) errors.push('A contestant with this name and affiliation is already on your roster.');
        else seenIdentity.add(key);
      }
      preview.push({
        row: raw.number,
        displayName: raw.displayName,
        affiliation,
        partyName,
        symbol: raw.symbol || (matched && matched.id !== organizationId ? matched.officialSymbol : null) || null,
        ballotNumber,
        candidateProfileId: profileId,
        errors,
        uncertain: raw.uncertain || [],
      });
    }
    return preview;
  }

  private async resolveOwnProfile(
    tx: Prisma.TransactionClient,
    organizationId: string,
    contestId: string,
    raw: RawContestantRow,
  ) {
    if (raw.candidateProfileId) {
      const profile = await tx.candidateProfile.findUnique({
        where: { id: raw.candidateProfileId },
        include: { user: true },
      });
      const registered = profile
        ? await tx.candidateContestRegistration.findFirst({
            where: { candidateProfileId: profile.id, contestId },
            select: { id: true },
          })
        : null;
      if (!profile || profile.organizationId !== organizationId || !registered) return null;
      return profile;
    }
    if (!raw.candidateEmail) return null;
    const user = await tx.user.findFirst({
      where: { email: { equals: raw.candidateEmail, mode: 'insensitive' }, organizationId, role: 'CANDIDATE' },
      include: { candidateProfile: { include: { user: true } } },
    });
    const profile = user?.candidateProfile;
    const registeredByEmail = profile
      ? await tx.candidateContestRegistration.findFirst({
          where: { candidateProfileId: profile.id, contestId },
          select: { id: true },
        })
      : null;
    if (!profile || !registeredByEmail) return null;
    return profile;
  }

  private matchParty(
    value: string,
    parties: { id: string; name: string; code: string | null; officialSymbol: string | null }[],
  ) {
    const key = value.trim().toLocaleLowerCase();
    if (!key) return null;
    return parties.find((party) => party.name.trim().toLocaleLowerCase() === key || party.code?.trim().toLocaleLowerCase() === key) || null;
  }

  private independentParty(value: string) {
    const key = value.trim().toLocaleLowerCase();
    return !key || ['independent', 'independent candidate', 'nil', 'none', '-', '—'].includes(key);
  }

  private async resolveOwnProfileByName(
    tx: Prisma.TransactionClient,
    organizationId: string,
    contestId: string,
    displayName: string,
  ) {
    if (!displayName.trim()) return null;
    const user = await tx.user.findFirst({
      where: { organizationId, role: 'CANDIDATE', fullName: { equals: displayName.trim(), mode: 'insensitive' } },
      include: { candidateProfile: { include: { user: true } } },
    });
    const profile = user?.candidateProfile;
    const registered = profile
      ? await tx.candidateContestRegistration.findFirst({
          where: { candidateProfileId: profile.id, contestId },
          select: { id: true },
        })
      : null;
    if (!profile || !registered) return null;
    return profile;
  }

  private parseAffiliation(value: string): ContestantAffiliation | null {
    const normalized = value.trim().toLowerCase().replace(/[_-]+/g, ' ');
    if (['own party', 'own party candidate', 'own'].includes(normalized)) return ContestantAffiliation.OWN_PARTY;
    if (['opposing party', 'opposing party candidate', 'opposing', 'opponent'].includes(normalized)) {
      return ContestantAffiliation.OPPOSING_PARTY;
    }
    if (['independent', 'independent candidate'].includes(normalized)) return ContestantAffiliation.INDEPENDENT;
    return null;
  }

  private identityKey(affiliation: ContestantAffiliation, name: string, partyName: string) {
    return `${affiliation}|${name.trim().toLocaleLowerCase()}|${partyName.trim().toLocaleLowerCase()}`;
  }

  private async lockedIds(ids: string[]) {
    if (!ids.length) return new Set<string>();
    const rows = await this.prisma.candidateVoteEntry.findMany({
      where: { contestCandidateId: { in: ids } },
      select: { contestCandidateId: true },
      distinct: ['contestCandidateId'],
    });
    return new Set(rows.map((row) => row.contestCandidateId));
  }

  private present(row: ContestantRow) {
    return {
      id: row.id,
      contestId: row.contestId,
      electionId: row.contest.constituency.electionId,
      constituencyId: row.contest.constituencyId,
      displayName: row.candidateName,
      affiliation: row.affiliation,
      partyName: row.partyName,
      isIndependent: row.isIndependent,
      symbol: row.partySymbol,
      ballotNumber: row.ballotNumber,
      candidateProfileId: row.candidateProfileId,
      managedByOrganizationId: row.managedByOrganizationId,
      status: row.rosterStatus,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
