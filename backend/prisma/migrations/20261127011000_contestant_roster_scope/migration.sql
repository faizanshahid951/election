-- Additive contestant roster scope on ContestCandidate.
-- Does not drop tables, candidate accounts, or result/vote rows.
-- Replaces the contest-wide ballot unique with party-scoped partial uniques so
-- two party workspaces can keep separate copies of the same contest.
-- Generated Prisma diff also proposed renaming truncated indexes and a NOT NULL
-- updatedAt without a default. Those are omitted or corrected here.

CREATE TYPE "ContestantAffiliation" AS ENUM ('OWN_PARTY', 'OPPOSING_PARTY', 'INDEPENDENT');

CREATE TYPE "ContestantRosterStatus" AS ENUM ('ACTIVE', 'REMOVED');

ALTER TABLE "ContestCandidate"
ADD COLUMN "affiliation" "ContestantAffiliation" NOT NULL DEFAULT 'OWN_PARTY',
ADD COLUMN "isIndependent" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "managedByOrganizationId" TEXT,
ADD COLUMN "rosterStatus" "ContestantRosterStatus" NOT NULL DEFAULT 'ACTIVE',
ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Existing profile-linked ballot rows belong to that candidate's party workspace.
-- Vote rows are not updated.
UPDATE "ContestCandidate" AS contestant
SET "managedByOrganizationId" = profile."organizationId",
    "affiliation" = 'OWN_PARTY',
    "isIndependent" = false
FROM "CandidateProfile" AS profile
WHERE contestant."candidateProfileId" = profile."id"
  AND contestant."managedByOrganizationId" IS NULL;

UPDATE "ContestCandidate"
SET "updatedAt" = "createdAt"
WHERE "updatedAt" IS NOT NULL;

CREATE INDEX "ContestCandidate_managedByOrganizationId_contestId_rosterSt_idx"
ON "ContestCandidate"("managedByOrganizationId", "contestId", "rosterStatus");

ALTER TABLE "ContestCandidate"
ADD CONSTRAINT "ContestCandidate_managedByOrganizationId_fkey"
FOREIGN KEY ("managedByOrganizationId") REFERENCES "Organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

DROP INDEX "ContestCandidate_contestId_ballotNumber_key";

-- One ballot order per party roster. Legacy rows with no workspace keep the old contest-wide rule.
CREATE UNIQUE INDEX "ContestCandidate_roster_ballot_key"
ON "ContestCandidate"("contestId", "managedByOrganizationId", "ballotNumber")
WHERE "managedByOrganizationId" IS NOT NULL;

CREATE UNIQUE INDEX "ContestCandidate_legacy_ballot_key"
ON "ContestCandidate"("contestId", "ballotNumber")
WHERE "managedByOrganizationId" IS NULL;

-- Party name is not an identifier. Same label may repeat for different people.
-- The same person (name + affiliation + label) cannot be inserted twice on one roster.
CREATE UNIQUE INDEX "ContestCandidate_roster_identity_key"
ON "ContestCandidate"(
  "contestId",
  "managedByOrganizationId",
  "affiliation",
  lower("candidateName"),
  lower("partyName")
)
WHERE "managedByOrganizationId" IS NOT NULL
  AND "rosterStatus" = 'ACTIVE';

-- One roster row per own-party candidate account on a contest.
CREATE UNIQUE INDEX "ContestCandidate_one_profile_per_roster_key"
ON "ContestCandidate"("contestId", "managedByOrganizationId", "candidateProfileId")
WHERE "candidateProfileId" IS NOT NULL
  AND "managedByOrganizationId" IS NOT NULL;
