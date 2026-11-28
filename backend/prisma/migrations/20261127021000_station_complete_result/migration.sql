-- Final station result kind and agent drafts.
-- Does not update existing result submissions or vote entries.

ALTER TYPE "ResultReportKind" ADD VALUE 'STATION_COMPLETE_RESULT';

CREATE TABLE "StationResultDraft" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "contestId" TEXT NOT NULL,
    "pollingStationId" TEXT NOT NULL,
    "rosterVersionId" TEXT,
    "entries" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StationResultDraft_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StationResultDraft_userId_assignmentId_key"
ON "StationResultDraft"("userId", "assignmentId");
CREATE INDEX "StationResultDraft_organizationId_contestId_pollingStationId_idx"
ON "StationResultDraft"("organizationId", "contestId", "pollingStationId");

ALTER TABLE "StationResultDraft"
ADD CONSTRAINT "StationResultDraft_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StationResultDraft"
ADD CONSTRAINT "StationResultDraft_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
