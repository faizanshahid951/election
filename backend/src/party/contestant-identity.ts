import { ContestantAffiliation, Prisma } from '@prisma/client';

export async function createUnverifiedContestantIdentity(
  tx: Prisma.TransactionClient,
  input: {
    contestId: string;
    organizationId: string | null;
    displayName: string;
    affiliation: ContestantAffiliation | string;
    partyName: string | null;
    symbol: string | null;
    isIndependent: boolean;
  },
) {
  return tx.contestantIdentity.create({
    data: {
      contestId: input.contestId,
      displayName: input.displayName,
      affiliation: String(input.affiliation),
      partyName: input.partyName,
      symbol: input.symbol,
      isIndependent: input.isIndependent,
      provenance: 'PARTY_ENTERED',
      verificationStatus: 'UNVERIFIED',
      sourceNote: 'Entered on a party working roster. This is not an officially verified reference record.',
      createdByOrganizationId: input.organizationId,
    },
  });
}
