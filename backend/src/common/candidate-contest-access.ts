import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

type RegistrationDb = {
  candidateContestRegistration: {
    findMany: Prisma.TransactionClient['candidateContestRegistration']['findMany'];
    findFirst: Prisma.TransactionClient['candidateContestRegistration']['findFirst'];
  };
};

export type CandidateActor = {
  id: string;
  organizationId?: string | null;
};

function profileWhere(user: CandidateActor) {
  return {
    userId: user.id,
    organizationId: user.organizationId ?? undefined,
  };
}

export async function registeredContestIds(db: RegistrationDb, user: CandidateActor) {
  if (!user.organizationId) return [];
  const rows = await db.candidateContestRegistration.findMany({
    where: { candidateProfile: profileWhere(user) },
    select: { contestId: true },
  });
  return rows.map((row) => row.contestId);
}

export async function assertRegisteredContest(db: RegistrationDb, user: CandidateActor, contestId?: string | null) {
  if (!contestId || !user.organizationId) throw new NotFoundException('Contest not found.');
  const row = await db.candidateContestRegistration.findFirst({
    where: { contestId, candidateProfile: profileWhere(user) },
    select: { id: true },
  });
  if (!row) throw new NotFoundException('Contest not found.');
}
