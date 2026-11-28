-- Additive discriminator so party-reported candidate votes cannot occupy the
-- historical full Form-45 uniqueness slot. Existing rows stay FULL_FORM45.

CREATE TYPE "ResultReportKind" AS ENUM ('FULL_FORM45', 'PARTY_REPORTED_CANDIDATE_VOTES');

ALTER TABLE "ResultSubmission"
ADD COLUMN "reportKind" "ResultReportKind" NOT NULL DEFAULT 'FULL_FORM45';

DROP INDEX IF EXISTS "uq_single_latest_accepted_result";

CREATE UNIQUE INDEX "uq_single_latest_accepted_result"
ON "ResultSubmission" ("organizationId", "contestId", "pollingStationId", "reportKind")
WHERE "isLatestAccepted" = true;

CREATE INDEX "ResultSubmission_reportKind_isLatestAccepted_idx"
ON "ResultSubmission"("reportKind", "isLatestAccepted");
