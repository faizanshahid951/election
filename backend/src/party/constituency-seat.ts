import { ConflictException } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

export const CONSTITUENCY_TAKEN = 'This constituency is already assigned to another candidate from your party.';

type SeatClient = Prisma.TransactionClient;

export async function lockPartyConstituencies(tx: SeatClient, organizationId: string, constituencyIds: string[]) {
  for (const constituencyId of [...new Set(constituencyIds)].sort()) {
    const key = `${organizationId}:${constituencyId}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}), 0)`;
  }
}

export async function partyConstituencyOccupant(
  tx: SeatClient,
  input: {
    organizationId: string;
    electionId: string;
    constituencyId: string;
    exceptProfileId?: string | null;
    exceptInvitationId?: string | null;
    exceptHoldId?: string | null;
    exceptHoldName?: string | null;
  },
) {
  const contests = await tx.electionContest.findMany({
    where: { constituencyId: input.constituencyId, constituency: { electionId: input.electionId } },
    select: { id: true },
  });
  const contestIds = contests.map((row) => row.id);
  const profileWhere = {
    organizationId: input.organizationId,
    ...(input.exceptProfileId ? { id: { not: input.exceptProfileId } } : {}),
  };
  if (contestIds.length) {
    const registered = await tx.candidateContestRegistration.findFirst({
      where: { contestId: { in: contestIds }, candidateProfile: profileWhere },
      select: { candidateProfile: { select: { user: { select: { fullName: true } } } } },
    });
    if (registered) return registered.candidateProfile.user.fullName;
    const assigned = await tx.candidateProfile.findFirst({
      where: { ...profileWhere, assignedContestId: { in: contestIds } },
      select: { user: { select: { fullName: true } } },
    });
    if (assigned) return assigned.user.fullName;
    const invitation = await tx.candidateInvitation.findFirst({
      where: {
        organizationId: input.organizationId,
        contestId: { in: contestIds },
        usedAt: null,
        expiresAt: { gt: new Date() },
        ...(input.exceptInvitationId ? { id: { not: input.exceptInvitationId } } : {}),
      },
      select: { fullName: true },
    });
    if (invitation) return invitation.fullName;
    const holds = await tx.candidateImportHold.findMany({
      where: {
        organizationId: input.organizationId,
        status: 'PENDING_EMAIL',
        ...(input.exceptHoldId ? { id: { not: input.exceptHoldId } } : {}),
        contestIds: { hasSome: contestIds },
      },
      select: { fullName: true },
    });
    const otherHold = holds.find(
      (row) => row.fullName.trim().toLocaleLowerCase() !== (input.exceptHoldName || '').trim().toLocaleLowerCase(),
    );
    if (otherHold) return otherHold.fullName;
  }
  const reserved = await tx.partyConstituencyReservation.findUnique({
    where: {
      organizationId_electionId_constituencyId: {
        organizationId: input.organizationId,
        electionId: input.electionId,
        constituencyId: input.constituencyId,
      },
    },
    include: {
      candidateProfile: { select: { user: { select: { fullName: true } } } },
      invitation: { select: { fullName: true, usedAt: true, expiresAt: true } },
      importHold: { select: { fullName: true, status: true } },
    },
  });
  if (!reserved) return null;
  if (reserved.candidateProfileId && reserved.candidateProfileId !== input.exceptProfileId) {
    return reserved.candidateProfile?.user.fullName || 'another candidate';
  }
  if (
    reserved.invitationId &&
    reserved.invitationId !== input.exceptInvitationId &&
    !reserved.candidateProfileId &&
    reserved.invitation &&
    !reserved.invitation.usedAt &&
    reserved.invitation.expiresAt > new Date()
  ) {
    return reserved.invitation.fullName;
  }
  if (
    reserved.importHoldId &&
    reserved.importHoldId !== input.exceptHoldId &&
    !reserved.candidateProfileId &&
    reserved.importHold?.status === 'PENDING_EMAIL' &&
    reserved.importHold.fullName.trim().toLocaleLowerCase() !== (input.exceptHoldName || '').trim().toLocaleLowerCase()
  ) {
    return reserved.importHold.fullName;
  }
  return null;
}

export async function reservePartyConstituency(
  tx: SeatClient,
  input: {
    organizationId: string;
    electionId: string;
    constituencyId: string;
    candidateProfileId?: string | null;
    invitationId?: string | null;
    importHoldId?: string | null;
    exceptProfileId?: string | null;
    exceptInvitationId?: string | null;
    exceptHoldId?: string | null;
    exceptHoldName?: string | null;
    alreadyLocked?: boolean;
  },
) {
  if (!input.alreadyLocked) await lockPartyConstituencies(tx, input.organizationId, [input.constituencyId]);
  const occupant = await partyConstituencyOccupant(tx, input);
  if (occupant) throw new ConflictException(CONSTITUENCY_TAKEN);
  try {
    await tx.partyConstituencyReservation.upsert({
      where: {
        organizationId_electionId_constituencyId: {
          organizationId: input.organizationId,
          electionId: input.electionId,
          constituencyId: input.constituencyId,
        },
      },
      create: {
        organizationId: input.organizationId,
        electionId: input.electionId,
        constituencyId: input.constituencyId,
        candidateProfileId: input.candidateProfileId || null,
        invitationId: input.invitationId || null,
        importHoldId: input.importHoldId || null,
      },
      update: {
        candidateProfileId: input.candidateProfileId || null,
        invitationId: input.invitationId || null,
        importHoldId: input.importHoldId || null,
      },
    });
  } catch (error: any) {
    if (error?.code === 'P2002') throw new ConflictException(CONSTITUENCY_TAKEN);
    throw error;
  }
}

export async function releaseProfileConstituencies(tx: SeatClient, profileIds: string[]) {
  const ids = [...new Set(profileIds.filter(Boolean))];
  if (!ids.length) return;
  const profiles = await tx.candidateProfile.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      assignedContest: { select: { constituencyId: true } },
      contestRegistrations: { select: { contest: { select: { constituencyId: true } } } },
    },
  });
  for (const profile of profiles) {
    const keep = new Set(profile.contestRegistrations.map((row) => row.contest.constituencyId));
    if (profile.assignedContest?.constituencyId) keep.add(profile.assignedContest.constituencyId);
    await tx.partyConstituencyReservation.deleteMany({
      where: {
        candidateProfileId: profile.id,
        invitationId: null,
        importHoldId: null,
        ...(keep.size ? { constituencyId: { notIn: [...keep] } } : {}),
      },
    });
  }
}

export async function listOccupiedConstituencies(tx: SeatClient | PrismaClient, organizationId: string, electionId: string) {
  const contests = await tx.electionContest.findMany({
    where: { constituency: { electionId } },
    select: { id: true, constituencyId: true },
  });
  const contestIds = contests.map((row) => row.id);
  const byContest = new Map(contests.map((row) => [row.id, row.constituencyId]));
  const rows: { constituencyId: string; candidateUserId: string | null; candidateName: string }[] = [];
  if (contestIds.length) {
    const registrations = await tx.candidateContestRegistration.findMany({
      where: { contestId: { in: contestIds }, candidateProfile: { organizationId } },
      select: {
        contestId: true,
        candidateProfile: { select: { userId: true, user: { select: { fullName: true } } } },
      },
    });
    for (const row of registrations) {
      const constituencyId = byContest.get(row.contestId);
      if (!constituencyId) continue;
      rows.push({
        constituencyId,
        candidateUserId: row.candidateProfile.userId,
        candidateName: row.candidateProfile.user.fullName,
      });
    }
    const assigned = await tx.candidateProfile.findMany({
      where: { organizationId, assignedContestId: { in: contestIds } },
      select: { userId: true, assignedContestId: true, user: { select: { fullName: true } } },
    });
    for (const row of assigned) {
      const constituencyId = row.assignedContestId ? byContest.get(row.assignedContestId) : undefined;
      if (!constituencyId) continue;
      rows.push({ constituencyId, candidateUserId: row.userId, candidateName: row.user.fullName });
    }
    const invitations = await tx.candidateInvitation.findMany({
      where: { organizationId, contestId: { in: contestIds }, usedAt: null, expiresAt: { gt: new Date() } },
      select: { contestId: true, fullName: true },
    });
    for (const row of invitations) {
      const constituencyId = byContest.get(row.contestId);
      if (!constituencyId) continue;
      rows.push({ constituencyId, candidateUserId: null, candidateName: row.fullName });
    }
    const holds = await tx.candidateImportHold.findMany({
      where: { organizationId, status: 'PENDING_EMAIL', contestIds: { hasSome: contestIds } },
      select: { fullName: true, contestIds: true },
    });
    for (const hold of holds) {
      for (const contestId of hold.contestIds) {
        const constituencyId = byContest.get(contestId);
        if (!constituencyId) continue;
        rows.push({ constituencyId, candidateUserId: null, candidateName: hold.fullName });
      }
    }
  }
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = `${row.constituencyId}:${row.candidateUserId || row.candidateName.toLocaleLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
