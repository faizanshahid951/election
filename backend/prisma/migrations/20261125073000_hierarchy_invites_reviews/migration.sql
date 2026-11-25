-- CreateTable
CREATE TABLE "PartyAdminRegistrationRequest" (
    "id" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "partyCode" TEXT NOT NULL,
    "partyName" TEXT NOT NULL,
    "officialSymbol" TEXT,
    "notes" TEXT,
    "status" "RegistrationStatus" NOT NULL DEFAULT 'SUBMITTED',
    "rejectionReason" TEXT,
    "reviewedByUserId" TEXT,
    "createdOrganizationId" TEXT,
    "createdUserId" TEXT,
    "invitationId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PartyAdminRegistrationRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PartyAdminRegistrationRequest_createdUserId_key" ON "PartyAdminRegistrationRequest"("createdUserId");
CREATE UNIQUE INDEX "PartyAdminRegistrationRequest_invitationId_key" ON "PartyAdminRegistrationRequest"("invitationId");
CREATE INDEX "PartyAdminRegistrationRequest_status_createdAt_idx" ON "PartyAdminRegistrationRequest"("status", "createdAt");

CREATE TABLE "PartyAdminInvitation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "invitationToken" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PartyAdminInvitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PartyAdminInvitation_invitationToken_key" ON "PartyAdminInvitation"("invitationToken");
CREATE INDEX "PartyAdminInvitation_organizationId_idx" ON "PartyAdminInvitation"("organizationId");

CREATE TABLE "CandidateInvitation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "contestId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "electoralSymbol" TEXT,
    "invitationToken" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CandidateInvitation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CandidateInvitation_invitationToken_key" ON "CandidateInvitation"("invitationToken");
CREATE INDEX "CandidateInvitation_organizationId_contestId_idx" ON "CandidateInvitation"("organizationId", "contestId");

CREATE TABLE "ResultReviewEvent" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "status" "VerificationStatus" NOT NULL,
    "reason" TEXT,
    "reviewedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResultReviewEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "ResultReviewEvent_submissionId_createdAt_idx" ON "ResultReviewEvent"("submissionId", "createdAt");

ALTER TABLE "PartyAdminRegistrationRequest" ADD CONSTRAINT "PartyAdminRegistrationRequest_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "PartyAdminRegistrationRequest" ADD CONSTRAINT "PartyAdminRegistrationRequest_createdOrganizationId_fkey" FOREIGN KEY ("createdOrganizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PartyAdminInvitation" ADD CONSTRAINT "PartyAdminInvitation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PartyAdminInvitation" ADD CONSTRAINT "PartyAdminInvitation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "CandidateInvitation" ADD CONSTRAINT "CandidateInvitation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CandidateInvitation" ADD CONSTRAINT "CandidateInvitation_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "ElectionContest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CandidateInvitation" ADD CONSTRAINT "CandidateInvitation_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ResultReviewEvent" ADD CONSTRAINT "ResultReviewEvent_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "ResultSubmission"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ResultReviewEvent" ADD CONSTRAINT "ResultReviewEvent_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
