-- One party candidate per constituency in an election.
-- Existing conflicting registrations are left unchanged and are not inserted here.
CREATE TABLE "PartyConstituencyReservation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "electionId" TEXT NOT NULL,
    "constituencyId" TEXT NOT NULL,
    "candidateProfileId" TEXT,
    "invitationId" TEXT,
    "importHoldId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PartyConstituencyReservation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PartyConstituencyReservation_organizationId_electionId_constituencyId_key"
ON "PartyConstituencyReservation"("organizationId", "electionId", "constituencyId");

CREATE UNIQUE INDEX "PartyConstituencyReservation_invitationId_key"
ON "PartyConstituencyReservation"("invitationId");

CREATE INDEX "PartyConstituencyReservation_candidateProfileId_idx"
ON "PartyConstituencyReservation"("candidateProfileId");

CREATE INDEX "PartyConstituencyReservation_importHoldId_idx"
ON "PartyConstituencyReservation"("importHoldId");

ALTER TABLE "PartyConstituencyReservation"
ADD CONSTRAINT "PartyConstituencyReservation_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PartyConstituencyReservation"
ADD CONSTRAINT "PartyConstituencyReservation_electionId_fkey"
FOREIGN KEY ("electionId") REFERENCES "Election"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PartyConstituencyReservation"
ADD CONSTRAINT "PartyConstituencyReservation_constituencyId_fkey"
FOREIGN KEY ("constituencyId") REFERENCES "Constituency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PartyConstituencyReservation"
ADD CONSTRAINT "PartyConstituencyReservation_candidateProfileId_fkey"
FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PartyConstituencyReservation"
ADD CONSTRAINT "PartyConstituencyReservation_invitationId_fkey"
FOREIGN KEY ("invitationId") REFERENCES "CandidateInvitation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PartyConstituencyReservation"
ADD CONSTRAINT "PartyConstituencyReservation_importHoldId_fkey"
FOREIGN KEY ("importHoldId") REFERENCES "CandidateImportHold"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "PartyConstituencyReservation" ("id", "organizationId", "electionId", "constituencyId", "candidateProfileId", "createdAt")
SELECT gen_random_uuid()::text, grouped.organization_id, grouped.election_id, grouped.constituency_id, grouped.profile_id, CURRENT_TIMESTAMP
FROM (
    SELECT occupants.organization_id, occupants.election_id, occupants.constituency_id, MIN(occupants.profile_id) AS profile_id
    FROM (
        SELECT profile."organizationId" AS organization_id, seat."electionId" AS election_id, seat.id AS constituency_id, profile.id AS profile_id
        FROM "CandidateContestRegistration" AS registration
        JOIN "CandidateProfile" AS profile ON profile.id = registration."candidateProfileId"
        JOIN "ElectionContest" AS contest ON contest.id = registration."contestId"
        JOIN "Constituency" AS seat ON seat.id = contest."constituencyId"
        UNION
        SELECT profile."organizationId", seat."electionId", seat.id, profile.id
        FROM "CandidateProfile" AS profile
        JOIN "ElectionContest" AS contest ON contest.id = profile."assignedContestId"
        JOIN "Constituency" AS seat ON seat.id = contest."constituencyId"
        WHERE profile."assignedContestId" IS NOT NULL
    ) AS occupants
    GROUP BY occupants.organization_id, occupants.election_id, occupants.constituency_id
    HAVING COUNT(DISTINCT occupants.profile_id) = 1
) AS grouped;

INSERT INTO "PartyConstituencyReservation" ("id", "organizationId", "electionId", "constituencyId", "invitationId", "createdAt")
SELECT gen_random_uuid()::text, invitation."organizationId", seat."electionId", seat.id, invitation.id, CURRENT_TIMESTAMP
FROM "CandidateInvitation" AS invitation
JOIN "ElectionContest" AS contest ON contest.id = invitation."contestId"
JOIN "Constituency" AS seat ON seat.id = contest."constituencyId"
WHERE invitation."usedAt" IS NULL
  AND invitation."expiresAt" > CURRENT_TIMESTAMP
  AND NOT EXISTS (
      SELECT 1 FROM "PartyConstituencyReservation" AS reserved
      WHERE reserved."organizationId" = invitation."organizationId" AND reserved."constituencyId" = seat.id
  )
  AND (
      SELECT COUNT(DISTINCT profile.id)
      FROM "CandidateContestRegistration" AS registration
      JOIN "CandidateProfile" AS profile ON profile.id = registration."candidateProfileId"
      JOIN "ElectionContest" AS other_contest ON other_contest.id = registration."contestId"
      WHERE profile."organizationId" = invitation."organizationId" AND other_contest."constituencyId" = seat.id
  ) = 0
  AND (
      SELECT COUNT(*)
      FROM "CandidateInvitation" AS other_invitation
      JOIN "ElectionContest" AS other_contest ON other_contest.id = other_invitation."contestId"
      WHERE other_invitation."organizationId" = invitation."organizationId"
        AND other_contest."constituencyId" = seat.id
        AND other_invitation."usedAt" IS NULL
        AND other_invitation."expiresAt" > CURRENT_TIMESTAMP
  ) = 1;

INSERT INTO "PartyConstituencyReservation" ("id", "organizationId", "electionId", "constituencyId", "importHoldId", "createdAt")
SELECT gen_random_uuid()::text, hold."organizationId", seat."electionId", seat.id, hold.id, CURRENT_TIMESTAMP
FROM "CandidateImportHold" AS hold
JOIN LATERAL unnest(hold."contestIds") AS contest_id ON TRUE
JOIN "ElectionContest" AS contest ON contest.id = contest_id
JOIN "Constituency" AS seat ON seat.id = contest."constituencyId"
WHERE hold.status = 'PENDING_EMAIL'
  AND NOT EXISTS (
      SELECT 1 FROM "PartyConstituencyReservation" AS reserved
      WHERE reserved."organizationId" = hold."organizationId" AND reserved."constituencyId" = seat.id
  )
  AND (
      SELECT COUNT(DISTINCT profile.id)
      FROM "CandidateContestRegistration" AS registration
      JOIN "CandidateProfile" AS profile ON profile.id = registration."candidateProfileId"
      JOIN "ElectionContest" AS other_contest ON other_contest.id = registration."contestId"
      WHERE profile."organizationId" = hold."organizationId" AND other_contest."constituencyId" = seat.id
  ) = 0
  AND (
      SELECT COUNT(DISTINCT other_hold.id)
      FROM "CandidateImportHold" AS other_hold
      WHERE other_hold."organizationId" = hold."organizationId"
        AND other_hold.status = 'PENDING_EMAIL'
        AND contest.id = ANY(other_hold."contestIds")
  ) = 1;
