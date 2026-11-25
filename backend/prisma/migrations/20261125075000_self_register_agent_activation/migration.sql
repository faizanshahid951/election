ALTER TABLE "CandidateRegistrationRequest" ALTER COLUMN "passwordHash" DROP NOT NULL;
ALTER TABLE "PartyAdminRegistrationRequest" ALTER COLUMN "phone" DROP NOT NULL;

CREATE TABLE "UserActivationInvitation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "invitationToken" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "UserActivationInvitation_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UserActivationInvitation_invitationToken_key" ON "UserActivationInvitation"("invitationToken");
CREATE INDEX "UserActivationInvitation_userId_idx" ON "UserActivationInvitation"("userId");
ALTER TABLE "UserActivationInvitation" ADD CONSTRAINT "UserActivationInvitation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "AgentRegistrationRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "contestId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "status" "RegistrationStatus" NOT NULL DEFAULT 'SUBMITTED',
    "rejectionReason" TEXT,
    "reviewedByUserId" TEXT,
    "createdUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AgentRegistrationRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AgentRegistrationRequest_createdUserId_key" ON "AgentRegistrationRequest"("createdUserId");
CREATE INDEX "AgentRegistrationRequest_organizationId_contestId_status_idx" ON "AgentRegistrationRequest"("organizationId", "contestId", "status");
ALTER TABLE "AgentRegistrationRequest" ADD CONSTRAINT "AgentRegistrationRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AgentRegistrationRequest" ADD CONSTRAINT "AgentRegistrationRequest_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "ElectionContest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AgentRegistrationRequest" ADD CONSTRAINT "AgentRegistrationRequest_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
