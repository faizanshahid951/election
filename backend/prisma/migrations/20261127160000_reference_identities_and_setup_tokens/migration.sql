-- Additive reference identities and one-time account setup tokens.
-- Existing ContestCandidate and PollingStation ids are not rewritten.
-- Backfill creates one unverified identity per existing roster row.
-- Rows are not merged by name.

CREATE TABLE "AccountSetupToken" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AccountSetupToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AccountSetupToken_tokenHash_key" ON "AccountSetupToken"("tokenHash");
CREATE INDEX "AccountSetupToken_userId_usedAt_expiresAt_idx" ON "AccountSetupToken"("userId", "usedAt", "expiresAt");
ALTER TABLE "AccountSetupToken" ADD CONSTRAINT "AccountSetupToken_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "ContestantIdentity" (
  "id" TEXT NOT NULL,
  "contestId" TEXT NOT NULL,
  "displayName" TEXT NOT NULL,
  "affiliation" TEXT NOT NULL,
  "partyName" TEXT,
  "symbol" TEXT,
  "isIndependent" BOOLEAN NOT NULL DEFAULT false,
  "provenance" TEXT NOT NULL DEFAULT 'PARTY_ENTERED',
  "verificationStatus" TEXT NOT NULL DEFAULT 'UNVERIFIED',
  "sourceNote" TEXT,
  "createdByOrganizationId" TEXT,
  "sourceContestantId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ContestantIdentity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ContestantIdentity_sourceContestantId_key" ON "ContestantIdentity"("sourceContestantId");
CREATE INDEX "ContestantIdentity_contestId_verificationStatus_idx" ON "ContestantIdentity"("contestId", "verificationStatus");

ALTER TABLE "ContestCandidate" ADD COLUMN "identityId" TEXT;
CREATE INDEX "ContestCandidate_identityId_idx" ON "ContestCandidate"("identityId");
ALTER TABLE "ContestCandidate" ADD CONSTRAINT "ContestCandidate_identityId_fkey" FOREIGN KEY ("identityId") REFERENCES "ContestantIdentity"("id") ON DELETE SET NULL ON UPDATE CASCADE;

INSERT INTO "ContestantIdentity" (
  "id", "contestId", "displayName", "affiliation", "partyName", "symbol", "isIndependent",
  "provenance", "verificationStatus", "sourceNote", "createdByOrganizationId", "sourceContestantId"
)
SELECT
  gen_random_uuid(),
  "contestId",
  "candidateName",
  "affiliation"::text,
  "partyName",
  "partySymbol",
  "isIndependent",
  'LEGACY',
  'UNVERIFIED',
  'Backfilled one-to-one from an existing roster row. Names were not merged and the record was not marked verified.',
  "managedByOrganizationId",
  "id"
FROM "ContestCandidate";

UPDATE "ContestCandidate" AS candidate
SET "identityId" = identity."id"
FROM "ContestantIdentity" AS identity
WHERE identity."sourceContestantId" = candidate."id";

ALTER TABLE "PollingStation" ADD COLUMN "provenance" TEXT NOT NULL DEFAULT 'LEGACY';
ALTER TABLE "PollingStation" ADD COLUMN "verificationStatus" TEXT NOT NULL DEFAULT 'UNVERIFIED';
