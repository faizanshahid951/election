ALTER TABLE "Constituency" ALTER COLUMN "registeredVoters" DROP DEFAULT;

ALTER TABLE "Constituency" ADD CONSTRAINT "Constituency_registeredVoters_min" CHECK ("registeredVoters" >= 1) NOT VALID;
ALTER TABLE "Constituency" ADD CONSTRAINT "Constituency_gender_voters_nonnegative" CHECK (
  ("maleRegisteredVoters" IS NULL OR "maleRegisteredVoters" >= 0)
  AND ("femaleRegisteredVoters" IS NULL OR "femaleRegisteredVoters" >= 0)
) NOT VALID;
ALTER TABLE "Constituency" ADD CONSTRAINT "Constituency_gender_voters_match_total" CHECK (
  "maleRegisteredVoters" IS NULL
  OR "femaleRegisteredVoters" IS NULL
  OR ("maleRegisteredVoters" + "femaleRegisteredVoters") = "registeredVoters"
) NOT VALID;
