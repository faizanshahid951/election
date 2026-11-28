-- Additive vote-event discriminator and increment audit columns.
-- Existing rows remain INITIAL. Unique latest-accepted index is unchanged.

CREATE TYPE "VoteEventKind" AS ENUM ('INITIAL', 'INCREMENT', 'CORRECTION');

ALTER TABLE "ResultSubmission"
ADD COLUMN "voteEventKind" "VoteEventKind" NOT NULL DEFAULT 'INITIAL',
ADD COLUMN "incrementAmount" INTEGER,
ADD COLUMN "previousTotal" INTEGER;
