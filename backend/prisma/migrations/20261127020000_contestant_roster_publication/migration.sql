-- Party-scoped roster review and publication.
-- Does not rewrite contestants, vote entries, or existing result submissions.

CREATE TYPE "RosterPublicationStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'LOCKED');
CREATE TYPE "RosterSourceKind" AS ENUM ('NONE', 'FORM_33', 'OTHER');

CREATE TABLE "ContestantRoster" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "contestId" TEXT NOT NULL,
    "status" "RosterPublicationStatus" NOT NULL DEFAULT 'DRAFT',
    "version" INTEGER NOT NULL DEFAULT 0,
    "reviewedAt" TIMESTAMP(3),
    "reviewedByUserId" TEXT,
    "publishedAt" TIMESTAMP(3),
    "publishedByUserId" TEXT,
    "lockedAt" TIMESTAMP(3),
    "sourceKind" "RosterSourceKind" NOT NULL DEFAULT 'NONE',
    "sourceReference" TEXT,
    "sourceNotedAt" TIMESTAMP(3),
    "completenessAcknowledged" BOOLEAN NOT NULL DEFAULT false,
    "officiallyVerified" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContestantRoster_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ContestantRoster_organizationId_contestId_key"
ON "ContestantRoster"("organizationId", "contestId");
CREATE INDEX "ContestantRoster_organizationId_status_idx"
ON "ContestantRoster"("organizationId", "status");

CREATE TABLE "ContestantRosterVersion" (
    "id" TEXT NOT NULL,
    "rosterId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "publishedByUserId" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "contestantCount" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    CONSTRAINT "ContestantRosterVersion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ContestantRosterVersion_rosterId_version_key"
ON "ContestantRosterVersion"("rosterId", "version");

CREATE TABLE "ContestantCorrectionRequest" (
    "id" TEXT NOT NULL,
    "rosterId" TEXT NOT NULL,
    "contestCandidateId" TEXT NOT NULL,
    "requestedByUserId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "requestedChanges" JSONB NOT NULL,
    "applied" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContestantCorrectionRequest_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ContestantCorrectionRequest_rosterId_createdAt_idx"
ON "ContestantCorrectionRequest"("rosterId", "createdAt");

ALTER TABLE "ResultSubmission" ADD COLUMN "contestantRosterVersionId" TEXT;

ALTER TABLE "ContestantRoster"
ADD CONSTRAINT "ContestantRoster_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ContestantRoster"
ADD CONSTRAINT "ContestantRoster_contestId_fkey"
FOREIGN KEY ("contestId") REFERENCES "ElectionContest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ContestantRoster"
ADD CONSTRAINT "ContestantRoster_reviewedByUserId_fkey"
FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ContestantRoster"
ADD CONSTRAINT "ContestantRoster_publishedByUserId_fkey"
FOREIGN KEY ("publishedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ContestantRosterVersion"
ADD CONSTRAINT "ContestantRosterVersion_rosterId_fkey"
FOREIGN KEY ("rosterId") REFERENCES "ContestantRoster"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ContestantRosterVersion"
ADD CONSTRAINT "ContestantRosterVersion_publishedByUserId_fkey"
FOREIGN KEY ("publishedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ContestantCorrectionRequest"
ADD CONSTRAINT "ContestantCorrectionRequest_rosterId_fkey"
FOREIGN KEY ("rosterId") REFERENCES "ContestantRoster"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ContestantCorrectionRequest"
ADD CONSTRAINT "ContestantCorrectionRequest_requestedByUserId_fkey"
FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ResultSubmission"
ADD CONSTRAINT "ResultSubmission_contestantRosterVersionId_fkey"
FOREIGN KEY ("contestantRosterVersionId") REFERENCES "ContestantRosterVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
