ALTER TABLE "PartyAdminRegistrationRequest" ADD COLUMN IF NOT EXISTS "passwordHash" TEXT;
ALTER TABLE "AgentRegistrationRequest" ADD COLUMN IF NOT EXISTS "passwordHash" TEXT;
