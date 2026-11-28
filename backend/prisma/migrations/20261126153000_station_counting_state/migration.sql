-- Additive counting workflow, distinct from numerical/verification statuses.
-- Existing submissions are unchanged. Absent rows mean NOT_STARTED.

CREATE TYPE "CountingStatus" AS ENUM ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED');

CREATE TABLE "StationCountingState" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "contestId" TEXT NOT NULL,
    "pollingStationId" TEXT NOT NULL,
    "status" "CountingStatus" NOT NULL DEFAULT 'NOT_STARTED',
    "completedAt" TIMESTAMP(3),
    "completedByUserId" TEXT,
    "completedSubmissionId" TEXT,
    "completedVersion" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "StationCountingState_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StationCountingState_organizationId_contestId_pollingStationId_key"
ON "StationCountingState"("organizationId", "contestId", "pollingStationId");

CREATE INDEX "StationCountingState_organizationId_status_idx"
ON "StationCountingState"("organizationId", "status");

ALTER TABLE "StationCountingState"
ADD CONSTRAINT "StationCountingState_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StationCountingState"
ADD CONSTRAINT "StationCountingState_contestId_fkey"
FOREIGN KEY ("contestId") REFERENCES "ElectionContest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StationCountingState"
ADD CONSTRAINT "StationCountingState_pollingStationId_fkey"
FOREIGN KEY ("pollingStationId") REFERENCES "PollingStation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "StationCountingState"
ADD CONSTRAINT "StationCountingState_completedByUserId_fkey"
FOREIGN KEY ("completedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "StationCountingState"
ADD CONSTRAINT "StationCountingState_completedSubmissionId_fkey"
FOREIGN KEY ("completedSubmissionId") REFERENCES "ResultSubmission"("id") ON DELETE SET NULL ON UPDATE CASCADE;
