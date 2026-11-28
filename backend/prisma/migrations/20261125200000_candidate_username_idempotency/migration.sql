ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "username" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "User_username_key" ON "User"("username");

CREATE TABLE IF NOT EXISTS "PartyAdminCandidateIdempotency" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestFingerprint" TEXT NOT NULL,
    "responseJson" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartyAdminCandidateIdempotency_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PartyAdminCandidateIdempotency_organizationId_idempotencyKey_key"
  ON "PartyAdminCandidateIdempotency"("organizationId", "idempotencyKey");

CREATE INDEX IF NOT EXISTS "PartyAdminCandidateIdempotency_organizationId_idx"
  ON "PartyAdminCandidateIdempotency"("organizationId");
