-- Optional Form-45 declared totals for a final station snapshot.
-- Nullable columns only. Existing submissions and vote entries are not updated.

ALTER TABLE "ResultSubmission"
ADD COLUMN "form45ValidVotes" INTEGER,
ADD COLUMN "form45ExcludedVotes" INTEGER,
ADD COLUMN "form45VotesPolled" INTEGER,
ADD COLUMN "stationDiscrepancy" BOOLEAN,
ADD COLUMN "stationDiscrepancyDetail" TEXT;
