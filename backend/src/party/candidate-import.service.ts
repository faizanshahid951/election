import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AccountStatus, CandidateImportStatus, Prisma, UserRole } from '@prisma/client';
import * as argon2 from 'argon2';
import * as crypto from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { hashSecret, newSetupSecret } from '../auth/token-hash';
import { allocateUsername } from '../auth/username';
import { TEMP_PASSWORD_HOURS } from '../auth/temp-password';
import { PartyService } from './party.service';
import { RawCandidateRow, candidateTemplate, readCandidateFile } from './candidate-import-file';
import { CONSTITUENCY_TAKEN, lockPartyConstituencies, partyConstituencyOccupant, releaseProfileConstituencies, reservePartyConstituency } from './constituency-seat';
import { agentPhoneError, normalizeAgentPhone } from '../common/phone-number';

const OPEN_ELECTION = ['SCHEDULED', 'POLLING_ACTIVE'] as const;

type ReviewedRow = {
  row: number;
  fullName: string;
  email: string;
  phone: string;
  partyName: string;
  symbol: string;
  electionCode: string;
  constituencyCode: string;
  contestId: string | null;
  decision: 'import' | 'skip' | 'error';
  detail: string;
  needsEmail: boolean;
  uncertain?: string[];
};

type StoredPreview = {
  electionId: string | null;
  constituencyId: string | null;
  raw: RawCandidateRow[];
  rows: ReviewedRow[];
};

type Welcome = { userId: string; email: string; fullName: string; username: string; setupSecret: string };

@Injectable()
export class CandidateImportService {
  constructor(
    private prisma: PrismaService,
    private config: ConfigService,
    private party: PartyService,
  ) {}

  template() {
    return candidateTemplate();
  }

  async holds(organizationId: string) {
    this.assertEnabled();
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    return this.prisma.candidateImportHold.findMany({
      where: { organizationId, status: 'PENDING_EMAIL' },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        fullName: true,
        phone: true,
        symbol: true,
        contestIds: true,
        constituencyCodes: true,
        status: true,
      },
    });
  }

  async preview(
    actorId: string,
    organizationId: string,
    file: { originalname: string; buffer: Buffer },
    selection: { electionId?: string; constituencyId?: string },
    meta: { ip?: string; ua?: string },
  ) {
    this.assertEnabled();
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const raw = await readCandidateFile(file);
    const reviewed = await this.prisma.$transaction((tx) =>
      this.review(tx, organizationId, raw, this.cleanSelection(selection), {}),
    );
    const errorCount = reviewed.filter((row) => row.decision === 'error').length;
    const skippedCount = reviewed.filter((row) => row.decision === 'skip').length;
    const importCount = reviewed.filter((row) => row.decision === 'import').length;
    const stored: StoredPreview = {
      electionId: selection.electionId?.trim() || null,
      constituencyId: selection.constituencyId?.trim() || null,
      raw,
      rows: reviewed,
    };
    const batch = await this.prisma.candidateImportBatch.create({
      data: {
        organizationId,
        createdByUserId: actorId,
        fileName: file.originalname.slice(0, 180),
        valid: errorCount === 0 && importCount > 0,
        rowCount: reviewed.length,
        skippedCount,
        errorCount,
        previewJson: stored as unknown as Prisma.InputJsonValue,
      },
    });
    await this.prisma.auditLog.create({
      data: {
        userId: actorId,
        organizationId,
        action: 'CANDIDATE_IMPORT_PREVIEWED',
        entityType: 'CandidateImportBatch',
        entityId: batch.id,
        ipAddress: meta.ip,
        userAgent: meta.ua,
        metadata: { fileName: batch.fileName, rowCount: reviewed.length, errorCount, skippedCount, importCount },
      },
    });
    return {
      id: batch.id,
      valid: batch.valid,
      rowCount: reviewed.length,
      errorCount,
      skippedCount,
      importCount,
      rows: reviewed,
    };
  }

  async confirm(
    actorId: string,
    organizationId: string,
    batchId: string,
    emails: { row: number; email: string }[] | undefined,
    idempotencyKey: string | undefined,
    meta: { ip?: string; ua?: string },
    corrections: { row: number; fullName?: string; partyName?: string; symbol?: string; constituencyCode?: string; remove?: boolean }[] = [],
  ) {
    this.assertEnabled();
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const key = idempotencyKey?.trim() || null;
    if (key) {
      const prior = await this.prisma.candidateImportBatch.findFirst({
        where: { organizationId, idempotencyKey: key, status: CandidateImportStatus.CONFIRMED },
      });
      if (prior?.resultJson) return { ...(prior.resultJson as object), replayed: true };
    }
    const batch = await this.prisma.candidateImportBatch.findUnique({ where: { id: batchId } });
    if (!batch) throw new NotFoundException('Import preview not found.');
    if (batch.organizationId !== organizationId) throw new ForbiddenException('That import belongs to another party.');
    if (batch.status === CandidateImportStatus.CONFIRMED) return { ...(batch.resultJson as object), replayed: true };
    const stored = batch.previewJson as StoredPreview;
    const corrected = this.applyCandidateCorrections(stored.raw, corrections);
    const overrides = new Map<number, string>();
    for (const item of emails || []) overrides.set(item.row, item.email.trim().toLowerCase());
    const prepared = await this.prisma.$transaction((tx) =>
      this.review(tx, organizationId, corrected, {
        electionId: stored.electionId || undefined,
        constituencyId: stored.constituencyId || undefined,
      }, Object.fromEntries(overrides)),
    );
    const errors = prepared.filter((row) => row.decision === 'error');
    if (errors.length) {
      throw new BadRequestException(errors.map((row) => `Row ${row.row}: ${row.detail}`).join(' '));
    }
    if (!prepared.some((row) => row.decision === 'import')) {
      throw new BadRequestException('No candidates from your party are ready to import.');
    }
    const outcome = await this.apply(actorId, organizationId, batch.id, prepared);
    try {
      for (const welcome of outcome.welcomes) {
        await this.party.deliverImportedWelcome(welcome, actorId, organizationId);
      }
    } catch (error) {
      await this.rollbackImport(outcome, batch.id, true);
      throw error;
    }
    const result = {
      created: outcome.createdUserIds.length,
      assigned: outcome.assigned,
      pendingEmail: outcome.holds,
      skipped: prepared.filter((row) => row.decision === 'skip').length,
      replayed: false,
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.candidateImportBatch.update({
        where: { id: batch.id },
        data: {
          status: CandidateImportStatus.CONFIRMED,
          confirmedAt: new Date(),
          idempotencyKey: key,
          resultJson: result as unknown as Prisma.InputJsonValue,
          valid: true,
          errorCount: 0,
          previewJson: { ...stored, rows: prepared } as unknown as Prisma.InputJsonValue,
        },
      });
      for (const welcome of outcome.welcomes) {
        await tx.auditLog.create({
          data: {
            userId: actorId,
            organizationId,
            action: 'CANDIDATE_ACCOUNT_CREATED',
            entityType: 'User',
            entityId: welcome.userId,
            metadata: { source: 'candidate-import', status: AccountStatus.INVITED },
          },
        });
      }
      await tx.auditLog.create({
        data: {
          userId: actorId,
          organizationId,
          action: 'CANDIDATE_IMPORT_CONFIRMED',
          entityType: 'CandidateImportBatch',
          entityId: batch.id,
          ipAddress: meta.ip,
          userAgent: meta.ua,
          metadata: result,
        },
      });
    });
    return result;
  }

  async inviteHold(actorId: string, organizationId: string, holdId: string, email: string) {
    this.assertEnabled();
    if (!organizationId) throw new ForbiddenException('Organization scope is required.');
    const hold = await this.prisma.candidateImportHold.findUnique({ where: { id: holdId } });
    if (!hold || hold.status !== 'PENDING_EMAIL') throw new NotFoundException('Pending candidate not found.');
    if (hold.organizationId !== organizationId) throw new ForbiddenException('That candidate belongs to another party.');
    const normalized = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) throw new BadRequestException('Enter an email address before sending the invitation.');
    const raw: RawCandidateRow[] = hold.contestIds.map((contestId, index) => ({
      number: index + 1,
      fullName: hold.fullName,
      email: normalized,
      phone: hold.phone || '',
      partyName: '',
      symbol: hold.symbol || '',
      electionCode: '',
      constituencyCode: hold.constituencyCodes[index] || '',
      format: 'template',
    }));
    const reviewed = await this.prisma.$transaction(async (tx) => {
      const contests = await tx.electionContest.findMany({
        where: { id: { in: hold.contestIds } },
        include: { constituency: { include: { election: true } } },
      });
      const byId = new Map(contests.map((contest) => [contest.id, contest]));
      return this.review(tx, organizationId, raw.map((row, index) => {
        const contest = byId.get(hold.contestIds[index]);
        return {
          ...row,
          electionCode: contest?.constituency.electionId || '',
          constituencyCode: contest?.constituencyId || row.constituencyCode,
        };
      }), {}, {}, hold.id);
    });
    if (reviewed.some((row) => row.decision === 'error')) {
      throw new BadRequestException(reviewed.filter((row) => row.decision === 'error').map((row) => row.detail).join(' '));
    }
    const outcome = await this.apply(actorId, organizationId, hold.batchId, reviewed, hold.id);
    try {
      for (const welcome of outcome.welcomes) await this.party.deliverImportedWelcome(welcome, actorId, organizationId);
    } catch (error) {
      await this.rollbackImport(outcome, hold.batchId, false);
      throw error;
    }
    const userId = outcome.createdUserIds[0] || outcome.linkedUserId;
    await this.prisma.candidateImportHold.update({
      where: { id: hold.id },
      data: { status: 'INVITED', createdUserId: userId },
    });
    return { invited: true, candidateUserId: userId };
  }

  private async rollbackImport(
    outcome: { createdUserIds: string[]; registrationIds: string[]; assignmentRestores: { profileId: string; previous: string | null }[] },
    batchId: string,
    dropHolds: boolean,
  ) {
    for (const userId of outcome.createdUserIds) await this.party.rollbackImportedAccount(userId);
    const linked = outcome.registrationIds.length
      ? await this.prisma.candidateContestRegistration.findMany({
          where: { id: { in: outcome.registrationIds } },
          select: { candidateProfileId: true },
        })
      : [];
    if (outcome.registrationIds.length) {
      await this.prisma.candidateContestRegistration.deleteMany({ where: { id: { in: outcome.registrationIds } } });
    }
    for (const change of outcome.assignmentRestores) {
      await this.prisma.candidateProfile.update({
        where: { id: change.profileId },
        data: { assignedContestId: change.previous },
      });
    }
    await this.prisma.$transaction((tx) => releaseProfileConstituencies(tx, [
      ...linked.map((row) => row.candidateProfileId),
      ...outcome.assignmentRestores.map((row) => row.profileId),
    ]));
    if (dropHolds) {
      await this.prisma.candidateImportHold.deleteMany({ where: { batchId, status: 'PENDING_EMAIL' } });
    }
  }

  private async apply(
    actorId: string,
    organizationId: string,
    batchId: string,
    rows: ReviewedRow[],
    exceptHoldId?: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "CandidateImportBatch" WHERE id = ${batchId} FOR UPDATE`;
      const org = await tx.organization.findUnique({ where: { id: organizationId } });
      if (!org || org.status !== AccountStatus.ACTIVE) throw new BadRequestException('The political party is not active.');
      const people = this.group(rows.filter((row) => row.decision === 'import'));
      const createdUserIds: string[] = [];
      const registrationIds: string[] = [];
      const assignmentRestores: { profileId: string; previous: string | null }[] = [];
      const welcomes: Welcome[] = [];
      let holds = 0;
      let assigned = 0;
      let linkedUserId: string | null = null;
      for (const person of people) {
        const existing = person.email
          ? await tx.user.findUnique({
              where: { email: person.email },
              include: { candidateProfile: { include: { contestRegistrations: true } } },
            })
          : (await tx.user.findMany({
              where: { organizationId, role: UserRole.CANDIDATE, fullName: { equals: person.fullName, mode: 'insensitive' } },
              include: { candidateProfile: { include: { contestRegistrations: true } } },
            })).length === 1
            ? (await tx.user.findFirst({
                where: { organizationId, role: UserRole.CANDIDATE, fullName: { equals: person.fullName, mode: 'insensitive' } },
                include: { candidateProfile: { include: { contestRegistrations: true } } },
              }))
            : null;
        const seatContests = await tx.electionContest.findMany({
          where: { id: { in: person.contestIds } },
          select: { id: true, constituencyId: true, constituency: { select: { electionId: true } } },
        });
        await lockPartyConstituencies(tx, organizationId, seatContests.map((contest) => contest.constituencyId));
        if (!person.email && !existing) {
          const hold = await tx.candidateImportHold.create({
            data: {
              organizationId,
              batchId,
              fullName: person.fullName,
              phone: person.phone || null,
              symbol: person.symbol || null,
              contestIds: person.contestIds,
              constituencyCodes: person.constituencyCodes,
            },
          });
          for (const contest of seatContests) {
            await reservePartyConstituency(tx, {
              organizationId,
              electionId: contest.constituency.electionId,
              constituencyId: contest.constituencyId,
              importHoldId: hold.id,
              exceptHoldId: hold.id,
              alreadyLocked: true,
            });
          }
          await tx.auditLog.create({
            data: {
              userId: actorId,
              organizationId,
              action: 'CANDIDATE_IMPORT_HELD',
              entityType: 'CandidateImportBatch',
              entityId: batchId,
              metadata: { fullName: person.fullName, contestIds: person.contestIds },
            },
          });
          holds += 1;
          continue;
        }
        let profileId = existing?.candidateProfile?.id || null;
        let userId = existing?.id || null;
        if (existing) {
          linkedUserId = existing.id;
          const held = new Set(existing.candidateProfile?.contestRegistrations.map((row) => row.contestId) || []);
          for (const contest of seatContests) {
            await reservePartyConstituency(tx, {
              organizationId,
              electionId: contest.constituency.electionId,
              constituencyId: contest.constituencyId,
              candidateProfileId: profileId,
              exceptProfileId: profileId,
              exceptHoldId,
              alreadyLocked: true,
            });
            if (held.has(contest.id)) continue;
            const registration = await tx.candidateContestRegistration.create({
              data: { candidateProfileId: profileId!, contestId: contest.id },
            });
            registrationIds.push(registration.id);
            assigned += 1;
            await tx.auditLog.create({
              data: {
                userId: actorId,
                organizationId,
                action: 'CANDIDATE_ASSIGNED_TO_CONTEST',
                entityType: 'CandidateProfile',
                entityId: profileId!,
                metadata: { candidateUserId: existing.id, contestId: contest.id, source: 'candidate-import', invitationSent: false },
              },
            });
          }
          if (profileId && !existing.candidateProfile?.assignedContestId && person.contestIds[0]) {
            assignmentRestores.push({ profileId, previous: null });
            await tx.candidateProfile.update({
              where: { id: profileId },
              data: { assignedContestId: person.contestIds[0] },
            });
          }
          continue;
        }
        const username = await allocateUsername(tx, person.fullName, 'candidate');
        const setupSecret = newSetupSecret();
        const user = await tx.user.create({
          data: {
            email: person.email,
            username,
            phone: person.phone || null,
            fullName: person.fullName,
            passwordHash: await argon2.hash(crypto.randomBytes(32).toString('base64url')),
            role: UserRole.CANDIDATE,
            status: AccountStatus.INVITED,
            organizationId,
          },
        });
        await tx.accountSetupToken.create({
          data: {
            userId: user.id,
            tokenHash: hashSecret(setupSecret),
            expiresAt: new Date(Date.now() + TEMP_PASSWORD_HOURS * 60 * 60 * 1000),
          },
        });
        const profile = await tx.candidateProfile.create({
          data: {
            userId: user.id,
            organizationId,
            assignedContestId: person.contestIds[0],
            electoralSymbol: person.symbol || org.officialSymbol,
          },
        });
        profileId = profile.id;
        userId = user.id;
        for (const contest of seatContests) {
          await reservePartyConstituency(tx, {
            organizationId,
            electionId: contest.constituency.electionId,
            constituencyId: contest.constituencyId,
            candidateProfileId: profile.id,
            exceptProfileId: profile.id,
            exceptHoldId,
            alreadyLocked: true,
          });
          await tx.candidateContestRegistration.create({
            data: { candidateProfileId: profile.id, contestId: contest.id },
          });
          await tx.auditLog.create({
            data: {
              userId: actorId,
              organizationId,
              action: 'CANDIDATE_ASSIGNED_TO_CONTEST',
              entityType: 'CandidateProfile',
              entityId: profile.id,
              metadata: { candidateUserId: user.id, contestId: contest.id, source: 'candidate-import' },
            },
          });
        }
        createdUserIds.push(user.id);
        welcomes.push({ userId: user.id, email: user.email, fullName: user.fullName, username: user.username!, setupSecret });
        linkedUserId = userId;
      }
      return { createdUserIds, registrationIds, assignmentRestores, welcomes, holds, assigned, linkedUserId };
    }, { isolationLevel: 'Serializable' });
  }

  private applyCandidateCorrections(
    rawRows: RawCandidateRow[],
    corrections: { row: number; fullName?: string; partyName?: string; symbol?: string; constituencyCode?: string; remove?: boolean }[],
  ) {
    const removed = new Set(corrections.filter((item) => item.remove).map((item) => item.row));
    const byRow = new Map(corrections.filter((item) => !item.remove).map((item) => [item.row, item]));
    const kept = rawRows.filter((row) => !removed.has(row.number)).map((row) => {
      const fix = byRow.get(row.number);
      if (!fix) return row;
      const uncertain = new Set(row.uncertain || []);
      const next = { ...row };
      if (fix.fullName != null) {
        next.fullName = fix.fullName.trim();
        uncertain.delete('fullName');
      }
      if (fix.partyName != null) {
        next.partyName = fix.partyName.trim();
        uncertain.delete('partyName');
      }
      if (fix.symbol != null) {
        next.symbol = fix.symbol.trim();
        uncertain.delete('symbol');
      }
      if (fix.constituencyCode != null) {
        next.constituencyCode = fix.constituencyCode.trim();
        uncertain.delete('constituencyCode');
      }
      next.uncertain = [...uncertain];
      return next;
    });
    const added = corrections.flatMap((item) => {
      if (item.remove || rawRows.some((row) => row.number === item.row) || !item.fullName?.trim()) return [];
      return [{
        number: item.row,
        fullName: item.fullName.trim(),
        email: "",
        phone: "",
        partyName: item.partyName?.trim() || "",
        symbol: item.symbol?.trim() || "",
        electionCode: "",
        constituencyCode: item.constituencyCode?.trim() || "",
        format: "template" as const,
      }];
    });
    return [...kept, ...added];
  }

  private async review(
    tx: Prisma.TransactionClient,
    organizationId: string,
    rawRows: RawCandidateRow[],
    selection: { electionId?: string; constituencyId?: string },
    emails: Record<string, string>,
    ignoreHoldId?: string,
  ): Promise<ReviewedRow[]> {
    const org = await tx.organization.findUnique({ where: { id: organizationId } });
    if (!org || org.status !== AccountStatus.ACTIVE) throw new BadRequestException('The political party is not active.');
    const multi = this.config.get<string>('CANDIDATE_MULTI_CONTEST') === 'true';
    const rows: ReviewedRow[] = [];
    for (const raw of rawRows) {
      const email = (raw.email || emails[String(raw.number)] || '').trim().toLowerCase();
      const base: ReviewedRow = {
        row: raw.number,
        fullName: raw.fullName.trim(),
        email,
        phone: raw.phone.trim(),
        partyName: raw.partyName.trim(),
        symbol: raw.symbol.trim(),
        electionCode: raw.electionCode.trim(),
        constituencyCode: raw.constituencyCode.trim(),
        contestId: null,
        decision: 'import',
        detail: '',
        needsEmail: false,
        uncertain: raw.uncertain || [],
      };
      if (!base.fullName) {
        base.decision = 'error';
        base.detail = 'Candidate name is required.';
        rows.push(base);
        continue;
      }
      if (base.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(base.email)) {
        base.decision = 'error';
        base.detail = 'Enter a valid email address.';
        rows.push(base);
        continue;
      }
      if (base.phone) {
        const phoneProblem = agentPhoneError(base.phone);
        if (phoneProblem) {
          base.decision = 'error';
          base.detail = phoneProblem;
          rows.push(base);
          continue;
        }
        base.phone = normalizeAgentPhone(base.phone);
      }
      const unclear = (raw.uncertain || []).flatMap((field) => {
        if (field === 'fullName') return ['The name is unclear. Correct it before confirming.'];
        if (field === 'partyName') return ['The party is unclear. Correct it before confirming.'];
        if (field === 'symbol') return ['The symbol is unclear. Correct it before confirming.'];
        if (field === 'constituencyCode') return ['The constituency is unclear. Correct it before confirming.'];
        return [];
      });
      if (unclear.length) {
        base.decision = 'error';
        base.detail = unclear.join(' ');
        rows.push(base);
        continue;
      }
      if (raw.format === 'form33') {
        if (this.independent(base.partyName)) {
          base.decision = 'skip';
          base.detail = 'Independent contestant skipped.';
          rows.push(base);
          continue;
        }
        if (!this.ownParty(base.partyName, org)) {
          base.decision = 'skip';
          base.detail = 'Opposing party contestant skipped.';
          rows.push(base);
          continue;
        }
        base.partyName = org.name;
      }
      const resolved = await this.resolveContest(tx, base, selection);
      if ('error' in resolved) {
        base.decision = 'error';
        base.detail = resolved.error;
        rows.push(base);
        continue;
      }
      base.contestId = resolved.contestId;
      base.electionCode = resolved.electionCode;
      base.constituencyCode = resolved.constituencyCode;
      rows.push(base);
    }
    const imports = rows.filter((row) => row.decision === 'import');
    const byEmail = new Map<string, ReviewedRow[]>();
    for (const row of imports.filter((item) => item.email)) {
      const list = byEmail.get(row.email) || [];
      list.push(row);
      byEmail.set(row.email, list);
    }
    const groups = new Map<string, ReviewedRow[]>();
    for (const row of imports) {
      const named = !row.email ? [...byEmail.values()].filter((list) => list[0].fullName.toLocaleLowerCase() === row.fullName.toLocaleLowerCase()) : [];
      const key = row.email ? `email:${row.email}` : named.length === 1 ? `email:${named[0][0].email}` : `name:${row.fullName.toLocaleLowerCase()}`;
      const list = groups.get(key) || [];
      list.push(row);
      groups.set(key, list);
    }
    const holds = await tx.candidateImportHold.findMany({
      where: { organizationId, status: 'PENDING_EMAIL' },
      select: { id: true, fullName: true, contestIds: true },
    });
    const claimedConstituencies = new Map<string, string>();
    for (const [groupKey, group] of groups) {
      const email = group.find((row) => row.email)?.email || '';
      const names = new Set(group.map((row) => row.fullName.toLocaleLowerCase()));
      if (email && names.size > 1) this.fail(group, 'The same email is used for different candidate names.');
      const seen = new Set<string>();
      for (const row of group) {
        if (!row.contestId) continue;
        if (seen.has(row.contestId)) this.fail(group, 'This constituency is repeated for the same candidate.');
        seen.add(row.contestId);
      }
      if (!multi && seen.size > 1) this.fail(group, 'Multi-constituency candidate registration is not available yet.');
      const existing = email
        ? await tx.user.findUnique({
            where: { email },
            include: { candidateProfile: { include: { contestRegistrations: true } } },
          })
        : null;
      const named = !email
        ? await tx.user.findMany({
            where: { organizationId, role: UserRole.CANDIDATE, fullName: { equals: group[0].fullName, mode: 'insensitive' } },
            include: { candidateProfile: { include: { contestRegistrations: true } } },
          })
        : [];
      const account = existing || (named.length === 1 ? named[0] : null);
      if (named.length > 1) this.fail(group, 'More than one candidate has this name. Add the account email.');
      if (account) {
        if (account.role !== UserRole.CANDIDATE || account.organizationId !== organizationId) {
          this.fail(group, 'This email already belongs to another account.');
        } else if (account.fullName.trim().toLocaleLowerCase() !== group[0].fullName.toLocaleLowerCase()) {
          this.fail(group, 'This email already belongs to a candidate with a different name.');
        } else if (account.status !== AccountStatus.ACTIVE && account.status !== AccountStatus.INVITED) {
          this.fail(group, 'This candidate account cannot be updated.');
        } else {
          const held = new Set(account.candidateProfile?.contestRegistrations.map((item) => item.contestId) || []);
          if ([...seen].every((id) => held.has(id))) this.fail(group, 'This candidate is already assigned to that constituency.');
        }
      }
      for (const contestId of seen) {
        const contest = await tx.electionContest.findUnique({
          where: { id: contestId },
          select: { constituencyId: true, constituency: { select: { electionId: true } } },
        });
        if (contest) {
          const claimedBy = claimedConstituencies.get(`${contest.constituency.electionId}:${contest.constituencyId}`);
          if (claimedBy && claimedBy !== groupKey) this.fail(group, CONSTITUENCY_TAKEN);
          claimedConstituencies.set(`${contest.constituency.electionId}:${contest.constituencyId}`, groupKey);
          const occupant = await partyConstituencyOccupant(tx, {
            organizationId,
            electionId: contest.constituency.electionId,
            constituencyId: contest.constituencyId,
            exceptProfileId: account?.candidateProfile?.id,
            exceptHoldId: ignoreHoldId,
            exceptHoldName: group[0].fullName,
          });
          if (occupant) this.fail(group, CONSTITUENCY_TAKEN);
        }
        const pending = holds.find((hold) => hold.id !== ignoreHoldId && hold.fullName.toLocaleLowerCase() === group[0].fullName.toLocaleLowerCase() && hold.contestIds.includes(contestId));
        if (pending && !account) this.fail(group, 'This candidate is already pending account setup for that constituency.');
      }
      if (!email && !account) {
        for (const row of group) if (row.decision === 'import') row.needsEmail = true;
      }
    }
    for (const row of rows) {
      if (row.decision === 'import' && !row.detail) row.detail = row.needsEmail ? 'Pending email' : 'Ready';
    }
    return rows;
  }

  private fail(rows: ReviewedRow[], detail: string) {
    for (const row of rows) {
      if (row.decision === 'import') {
        row.decision = 'error';
        row.detail = detail;
        row.needsEmail = false;
      }
    }
  }

  private group(rows: ReviewedRow[]) {
    const groups = new Map<string, ReviewedRow[]>();
    const byEmail = new Map<string, ReviewedRow[]>();
    for (const row of rows.filter((item) => item.email)) {
      const list = byEmail.get(row.email) || [];
      list.push(row);
      byEmail.set(row.email, list);
    }
    for (const row of rows) {
      const named = !row.email ? [...byEmail.values()].filter((list) => list[0].fullName.toLocaleLowerCase() === row.fullName.toLocaleLowerCase()) : [];
      const key = row.email ? `email:${row.email}` : named.length === 1 ? `email:${named[0][0].email}` : `name:${row.fullName.toLocaleLowerCase()}`;
      const list = groups.get(key) || [];
      list.push(row);
      groups.set(key, list);
    }
    return [...groups.values()].map((group) => ({
      fullName: group[0].fullName,
      email: group.find((row) => row.email)?.email || '',
      phone: group.find((row) => row.phone)?.phone || '',
      symbol: group.find((row) => row.symbol)?.symbol || '',
      contestIds: [...new Set(group.map((row) => row.contestId).filter((id): id is string => Boolean(id)))],
      constituencyCodes: [...new Set(group.map((row) => row.constituencyCode).filter(Boolean))],
    }));
  }

  private async resolveContest(
    tx: Prisma.TransactionClient,
    row: ReviewedRow,
    selection: { electionId?: string; constituencyId?: string },
  ): Promise<{ contestId: string; electionCode: string; constituencyCode: string } | { error: string }> {
    let electionId = selection.electionId;
    if (row.electionCode) {
      const election = await tx.election.findFirst({
        where: /^[0-9a-f-]{36}$/i.test(row.electionCode)
          ? { id: row.electionCode }
          : { code: { equals: row.electionCode, mode: 'insensitive' } },
      });
      if (!election) return { error: `Election ${row.electionCode} was not found.` };
      electionId = election.id;
    }
    if (!electionId) return { error: 'Choose an election, or include an election code.' };
    const election = await tx.election.findUnique({ where: { id: electionId } });
    if (!election || !OPEN_ELECTION.includes(election.status as (typeof OPEN_ELECTION)[number])) {
      return { error: 'Election is not open for candidate assignment.' };
    }
    let constituencyId = row.constituencyCode ? undefined : selection.constituencyId;
    if (row.constituencyCode) {
      const constituency = await tx.constituency.findFirst({
        where: /^[0-9a-f-]{36}$/i.test(row.constituencyCode)
          ? { id: row.constituencyCode, electionId }
          : { electionId, code: { equals: row.constituencyCode, mode: 'insensitive' } },
      });
      if (!constituency) return { error: `Constituency ${row.constituencyCode} was not found in this election.` };
      constituencyId = constituency.id;
    }
    if (!constituencyId) return { error: 'Choose a constituency, or include a constituency code.' };
    const contests = await tx.electionContest.findMany({
      where: { constituencyId },
      include: { constituency: true },
    });
    if (contests.length !== 1) return { error: 'Constituency must match a single contest.' };
    return {
      contestId: contests[0].id,
      electionCode: election.code || row.electionCode,
      constituencyCode: contests[0].constituency.code,
    };
  }

  private ownParty(value: string, org: { name: string; code: string; shortName: string | null }) {
    const key = value.trim().toLocaleLowerCase();
    return [org.name, org.code, org.shortName || ''].some((item) => item.trim().toLocaleLowerCase() === key);
  }

  private independent(value: string) {
    const key = value.trim().toLocaleLowerCase();
    return !key || ['independent', 'independent candidate', 'nil', 'none', '-', '—'].includes(key);
  }

  private cleanSelection(selection: { electionId?: string; constituencyId?: string }) {
    return {
      electionId: selection.electionId?.trim() || undefined,
      constituencyId: selection.constituencyId?.trim() || undefined,
    };
  }

  private assertEnabled() {
    if (this.config.get<string>('PARTY_ADMIN_CREATE_CANDIDATE') !== 'true') {
      throw new ForbiddenException('Party Admin candidate account creation is disabled until credential delivery and first-login are complete.');
    }
  }
}
