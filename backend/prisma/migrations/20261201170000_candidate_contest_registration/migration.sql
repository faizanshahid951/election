-- Candidate membership in a contest. assignedContestId remains the selected contest.
CREATE TABLE "CandidateContestRegistration" (
    "id" TEXT NOT NULL,
    "candidateProfileId" TEXT NOT NULL,
    "contestId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CandidateContestRegistration_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CandidateContestRegistration_candidateProfileId_contestId_key"
ON "CandidateContestRegistration"("candidateProfileId", "contestId");

CREATE INDEX "CandidateContestRegistration_contestId_idx"
ON "CandidateContestRegistration"("contestId");

ALTER TABLE "CandidateContestRegistration"
ADD CONSTRAINT "CandidateContestRegistration_candidateProfileId_fkey"
FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CandidateContestRegistration"
ADD CONSTRAINT "CandidateContestRegistration_contestId_fkey"
FOREIGN KEY ("contestId") REFERENCES "ElectionContest"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "CandidateContestRegistration" ("id", "candidateProfileId", "contestId", "createdAt")
SELECT gen_random_uuid()::text, profile."id", profile."assignedContestId", profile."createdAt"
FROM "CandidateProfile" AS profile
WHERE profile."assignedContestId" IS NOT NULL
ON CONFLICT ("candidateProfileId", "contestId") DO NOTHING;
