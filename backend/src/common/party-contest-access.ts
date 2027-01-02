import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

type ContestDb = {
  electionContest: {
    findFirst: Prisma.TransactionClient['electionContest']['findFirst'];
    findMany: Prisma.TransactionClient['electionContest']['findMany'];
  };
};

/** Same party contest rule used by FULL_FORM45 result reads. */
export function partyContestAccessWhere(organizationId: string): Prisma.ElectionContestWhereInput {
  return {
    OR: [
      { agentAssignments: { some: { organizationId } } },
      { submissions: { some: { organizationId } } },
      { candidates: { some: { candidateProfile: { organizationId } } } },
    ],
  };
}

export async function assertPartyContestAccess(db: ContestDb, organizationId: string, contestId: string) {
  const allowed = await db.electionContest.findFirst({
    where: { id: contestId, ...partyContestAccessWhere(organizationId) },
    select: { id: true },
  });
  if (!allowed) throw new NotFoundException('Contest not found.');
}

export async function partyAuthorizedContestIds(
  db: ContestDb,
  organizationId: string,
  filters: Prisma.ElectionContestWhereInput = {},
) {
  const rows = await db.electionContest.findMany({
    where: { AND: [partyContestAccessWhere(organizationId), filters] },
    select: { id: true },
  });
  return rows.map((row) => row.id);
}
