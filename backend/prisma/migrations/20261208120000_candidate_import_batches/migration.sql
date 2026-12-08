-- Party Admin candidate account import. Does not alter ballot lists, votes, or Form-45 rows.

CREATE TYPE "CandidateImportStatus" AS ENUM ('PREVIEWED', 'CONFIRMED');

CREATE TABLE "CandidateImportBatch" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "createdByUserId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "idempotencyKey" TEXT,
    "status" "CandidateImportStatus" NOT NULL DEFAULT 'PREVIEWED',
    "valid" BOOLEAN NOT NULL DEFAULT false,
    "rowCount" INTEGER NOT NULL,
    "skippedCount" INTEGER NOT NULL,
    "errorCount" INTEGER NOT NULL,
    "previewJson" JSONB NOT NULL,
    "resultJson" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "CandidateImportBatch_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CandidateImportHold" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "phone" TEXT,
    "symbol" TEXT,
    "contestIds" TEXT[],
    "constituencyCodes" TEXT[],
    "status" TEXT NOT NULL DEFAULT 'PENDING_EMAIL',
    "createdUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CandidateImportHold_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CandidateImportBatch_organizationId_idempotencyKey_key"
ON "CandidateImportBatch"("organizationId", "idempotencyKey");

CREATE INDEX "CandidateImportBatch_organizationId_createdAt_idx"
ON "CandidateImportBatch"("organizationId", "createdAt");

CREATE UNIQUE INDEX "CandidateImportHold_createdUserId_key" ON "CandidateImportHold"("createdUserId");

CREATE INDEX "CandidateImportHold_organizationId_status_idx"
ON "CandidateImportHold"("organizationId", "status");

ALTER TABLE "CandidateImportBatch"
ADD CONSTRAINT "CandidateImportBatch_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CandidateImportBatch"
ADD CONSTRAINT "CandidateImportBatch_createdByUserId_fkey"
FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CandidateImportHold"
ADD CONSTRAINT "CandidateImportHold_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CandidateImportHold"
ADD CONSTRAINT "CandidateImportHold_batchId_fkey"
FOREIGN KEY ("batchId") REFERENCES "CandidateImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
