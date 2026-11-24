-- Partial unique index ensuring strictly ONE active accepted result exists per organization, contest, and station
CREATE UNIQUE INDEX "uq_single_latest_accepted_result" 
ON "ResultSubmission" ("organizationId", "contestId", "pollingStationId") 
WHERE "isLatestAccepted" = true;
