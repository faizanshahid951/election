-- Import preview history for party-scoped contestant rosters.
-- Does not alter ContestCandidate vote links or existing result rows.

CREATE TYPE "ContestantImportStatus" AS ENUM ('PREVIEWED', 'CONFIRMED');

CREATE TABLE "ContestantImportBatch" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "contestId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "status" "ContestantImportStatus" NOT NULL DEFAULT 'PREVIEWED',
    "valid" BOOLEAN NOT NULL DEFAULT false,
    "rowCount" INTEGER NOT NULL,
    "errorCount" INTEGER NOT NULL,
    "previewJson" JSONB NOT NULL,
    "resultJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "ContestantImportBatch_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ContestantImportBatch_organizationId_idempotencyKey_key"
ON "ContestantImportBatch"("organizationId", "idempotencyKey");

CREATE INDEX "ContestantImportBatch_organizationId_contestId_createdAt_idx"
ON "ContestantImportBatch"("organizationId", "contestId", "createdAt");

ALTER TABLE "ContestantImportBatch"
ADD CONSTRAINT "ContestantImportBatch_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ContestantImportBatch"
ADD CONSTRAINT "ContestantImportBatch_contestId_fkey"
FOREIGN KEY ("contestId") REFERENCES "ElectionContest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ContestantImportBatch"
ADD CONSTRAINT "ContestantImportBatch_createdByUserId_fkey"
FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
