CREATE TABLE "FinalCorrectionRequest" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "contestId" TEXT NOT NULL,
  "pollingStationId" TEXT NOT NULL,
  "contestantId" TEXT NOT NULL,
  "baseSubmissionId" TEXT NOT NULL,
  "baseVersion" INTEGER NOT NULL,
  "previousVotes" INTEGER NOT NULL,
  "correctedVotes" INTEGER NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "requestedByUserId" TEXT NOT NULL,
  "approvedByUserId" TEXT,
  "requestIdempotencyKey" TEXT NOT NULL,
  "applyIdempotencyKey" TEXT,
  "resultingSubmissionId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "appliedAt" TIMESTAMP(3),
  CONSTRAINT "FinalCorrectionRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FinalCorrectionRequest_requestIdempotencyKey_key" ON "FinalCorrectionRequest"("requestIdempotencyKey");
CREATE UNIQUE INDEX "FinalCorrectionRequest_applyIdempotencyKey_key" ON "FinalCorrectionRequest"("applyIdempotencyKey");
CREATE INDEX "FinalCorrectionRequest_organizationId_status_idx" ON "FinalCorrectionRequest"("organizationId", "status");
CREATE INDEX "FinalCorrectionRequest_contestId_pollingStationId_idx" ON "FinalCorrectionRequest"("contestId", "pollingStationId");
