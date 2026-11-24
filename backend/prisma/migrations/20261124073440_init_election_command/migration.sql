-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('SUPER_ADMIN', 'PARTY_ADMIN', 'CANDIDATE', 'POLLING_AGENT');

-- CreateEnum
CREATE TYPE "AccountStatus" AS ENUM ('PENDING_APPROVAL', 'INVITED', 'ACTIVE', 'SUSPENDED', 'DEACTIVATED');

-- CreateEnum
CREATE TYPE "RegistrationStatus" AS ENUM ('SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ElectionType" AS ENUM ('NATIONAL_ASSEMBLY', 'PROVINCIAL_ASSEMBLY', 'LOCAL_GOVERNMENT');

-- CreateEnum
CREATE TYPE "ElectionStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'POLLING_ACTIVE', 'POLLING_CONCLUDED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "NumericalStatus" AS ENUM ('PROVISIONAL_ACCEPTED', 'SUPERSEDED', 'REJECTED_VALIDATION_FAILED');

-- CreateEnum
CREATE TYPE "EvidenceStatus" AS ENUM ('EVIDENCE_PENDING', 'EVIDENCE_ATTACHED', 'EVIDENCE_REJECTED');

-- CreateEnum
CREATE TYPE "VerificationStatus" AS ENUM ('PENDING_REVIEW', 'VERIFIED', 'DISPUTED');

-- CreateTable
CREATE TABLE "Organization" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "officialSymbol" TEXT,
    "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "isSynthetic" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Organization_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "fullName" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "status" "AccountStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
    "organizationId" TEXT,
    "refreshTokenHash" TEXT,
    "lastLoginAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CandidateProfile" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "assignedContestId" TEXT,
    "electoralSymbol" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CandidateProfile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CandidateRegistrationRequest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "fullName" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "requestedElectionId" TEXT NOT NULL,
    "requestedConstituencyCode" TEXT NOT NULL,
    "electoralSymbol" TEXT,
    "nationalIdNumber" TEXT,
    "affiliationDocumentKey" TEXT,
    "status" "RegistrationStatus" NOT NULL DEFAULT 'SUBMITTED',
    "reviewedByUserId" TEXT,
    "rejectionReason" TEXT,
    "approvedContestId" TEXT,
    "createdUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CandidateRegistrationRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Election" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "type" "ElectionType" NOT NULL,
    "date" TIMESTAMP(3) NOT NULL,
    "status" "ElectionStatus" NOT NULL DEFAULT 'SCHEDULED',
    "isSynthetic" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Election_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Constituency" (
    "id" TEXT NOT NULL,
    "electionId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "assembly" TEXT NOT NULL,
    "province" TEXT NOT NULL,
    "district" TEXT NOT NULL,
    "registeredVoters" INTEGER NOT NULL DEFAULT 0,
    "isSynthetic" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Constituency_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ElectionContest" (
    "id" TEXT NOT NULL,
    "constituencyId" TEXT NOT NULL,
    "contestTitle" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ElectionContest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContestCandidate" (
    "id" TEXT NOT NULL,
    "contestId" TEXT NOT NULL,
    "candidateProfileId" TEXT,
    "candidateName" TEXT NOT NULL,
    "partyName" TEXT NOT NULL,
    "partySymbol" TEXT,
    "ballotNumber" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContestCandidate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PollingStation" (
    "id" TEXT NOT NULL,
    "constituencyId" TEXT NOT NULL,
    "stationNumber" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "province" TEXT NOT NULL,
    "division" TEXT,
    "district" TEXT NOT NULL,
    "tehsil" TEXT,
    "censusBlockCode" TEXT,
    "area" TEXT NOT NULL,
    "fullAddress" TEXT NOT NULL,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "registeredVoters" INTEGER NOT NULL DEFAULT 0,
    "maleVoters" INTEGER NOT NULL DEFAULT 0,
    "femaleVoters" INTEGER NOT NULL DEFAULT 0,
    "totalBooths" INTEGER NOT NULL DEFAULT 1,
    "isSynthetic" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PollingStation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StationContestLink" (
    "id" TEXT NOT NULL,
    "pollingStationId" TEXT NOT NULL,
    "contestId" TEXT NOT NULL,

    CONSTRAINT "StationContestLink_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PollingAgentAssignment" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "pollingStationId" TEXT NOT NULL,
    "contestId" TEXT NOT NULL,
    "assignedByUserId" TEXT NOT NULL,
    "isPrimary" BOOLEAN NOT NULL DEFAULT true,
    "status" "AccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PollingAgentAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PollingAgentInvitation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "pollingStationId" TEXT NOT NULL,
    "contestId" TEXT NOT NULL,
    "emailOrPhone" TEXT NOT NULL,
    "invitationToken" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PollingAgentInvitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResultSubmission" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "contestId" TEXT NOT NULL,
    "pollingStationId" TEXT NOT NULL,
    "submittingUserId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "isLatestAccepted" BOOLEAN NOT NULL DEFAULT true,
    "numericalStatus" "NumericalStatus" NOT NULL DEFAULT 'PROVISIONAL_ACCEPTED',
    "evidenceStatus" "EvidenceStatus" NOT NULL DEFAULT 'EVIDENCE_PENDING',
    "verificationStatus" "VerificationStatus" NOT NULL DEFAULT 'PENDING_REVIEW',
    "totalBallotsCast" INTEGER NOT NULL,
    "validBallots" INTEGER NOT NULL,
    "rejectedBallots" INTEGER NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "submissionTime" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "evidenceAttachedAt" TIMESTAMP(3),

    CONSTRAINT "ResultSubmission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CandidateVoteEntry" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "contestCandidateId" TEXT NOT NULL,
    "votesReceived" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CandidateVoteEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResultEvidence" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "fileKey" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "evidenceType" TEXT NOT NULL DEFAULT 'FORM_45',
    "uploadedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResultEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResultCorrectionLog" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "previousVersion" INTEGER NOT NULL,
    "revisedVersion" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "correctedByUserId" TEXT NOT NULL,
    "previousVoteSnapshot" JSONB NOT NULL,
    "revisedVoteSnapshot" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResultCorrectionLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "metadata" JSONB,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Organization_code_key" ON "Organization"("code");

-- CreateIndex
CREATE INDEX "Organization_status_idx" ON "Organization"("status");

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "User_phone_key" ON "User"("phone");

-- CreateIndex
CREATE INDEX "User_organizationId_role_status_idx" ON "User"("organizationId", "role", "status");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateProfile_userId_key" ON "CandidateProfile"("userId");

-- CreateIndex
CREATE INDEX "CandidateProfile_organizationId_assignedContestId_idx" ON "CandidateProfile"("organizationId", "assignedContestId");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateRegistrationRequest_createdUserId_key" ON "CandidateRegistrationRequest"("createdUserId");

-- CreateIndex
CREATE INDEX "CandidateRegistrationRequest_organizationId_status_idx" ON "CandidateRegistrationRequest"("organizationId", "status");

-- CreateIndex
CREATE INDEX "Election_status_date_idx" ON "Election"("status", "date");

-- CreateIndex
CREATE INDEX "Constituency_province_district_idx" ON "Constituency"("province", "district");

-- CreateIndex
CREATE UNIQUE INDEX "Constituency_electionId_code_key" ON "Constituency"("electionId", "code");

-- CreateIndex
CREATE INDEX "ElectionContest_constituencyId_idx" ON "ElectionContest"("constituencyId");

-- CreateIndex
CREATE INDEX "ContestCandidate_contestId_idx" ON "ContestCandidate"("contestId");

-- CreateIndex
CREATE UNIQUE INDEX "ContestCandidate_contestId_ballotNumber_key" ON "ContestCandidate"("contestId", "ballotNumber");

-- CreateIndex
CREATE INDEX "PollingStation_province_district_idx" ON "PollingStation"("province", "district");

-- CreateIndex
CREATE UNIQUE INDEX "PollingStation_constituencyId_stationNumber_key" ON "PollingStation"("constituencyId", "stationNumber");

-- CreateIndex
CREATE INDEX "StationContestLink_contestId_idx" ON "StationContestLink"("contestId");

-- CreateIndex
CREATE UNIQUE INDEX "StationContestLink_pollingStationId_contestId_key" ON "StationContestLink"("pollingStationId", "contestId");

-- CreateIndex
CREATE INDEX "PollingAgentAssignment_organizationId_contestId_pollingStat_idx" ON "PollingAgentAssignment"("organizationId", "contestId", "pollingStationId");

-- CreateIndex
CREATE UNIQUE INDEX "PollingAgentAssignment_userId_contestId_pollingStationId_key" ON "PollingAgentAssignment"("userId", "contestId", "pollingStationId");

-- CreateIndex
CREATE UNIQUE INDEX "PollingAgentInvitation_invitationToken_key" ON "PollingAgentInvitation"("invitationToken");

-- CreateIndex
CREATE INDEX "PollingAgentInvitation_invitationToken_idx" ON "PollingAgentInvitation"("invitationToken");

-- CreateIndex
CREATE INDEX "PollingAgentInvitation_organizationId_contestId_idx" ON "PollingAgentInvitation"("organizationId", "contestId");

-- CreateIndex
CREATE UNIQUE INDEX "ResultSubmission_idempotencyKey_key" ON "ResultSubmission"("idempotencyKey");

-- CreateIndex
CREATE INDEX "ResultSubmission_organizationId_contestId_pollingStationId_idx" ON "ResultSubmission"("organizationId", "contestId", "pollingStationId");

-- CreateIndex
CREATE INDEX "ResultSubmission_contestId_isLatestAccepted_idx" ON "ResultSubmission"("contestId", "isLatestAccepted");

-- CreateIndex
CREATE INDEX "CandidateVoteEntry_contestCandidateId_idx" ON "CandidateVoteEntry"("contestCandidateId");

-- CreateIndex
CREATE UNIQUE INDEX "CandidateVoteEntry_submissionId_contestCandidateId_key" ON "CandidateVoteEntry"("submissionId", "contestCandidateId");

-- CreateIndex
CREATE INDEX "ResultEvidence_submissionId_idx" ON "ResultEvidence"("submissionId");

-- CreateIndex
CREATE INDEX "ResultCorrectionLog_submissionId_idx" ON "ResultCorrectionLog"("submissionId");

-- CreateIndex
CREATE INDEX "AuditLog_action_createdAt_idx" ON "AuditLog"("action", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_entityType_entityId_idx" ON "AuditLog"("entityType", "entityId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CandidateProfile" ADD CONSTRAINT "CandidateProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CandidateProfile" ADD CONSTRAINT "CandidateProfile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CandidateProfile" ADD CONSTRAINT "CandidateProfile_assignedContestId_fkey" FOREIGN KEY ("assignedContestId") REFERENCES "ElectionContest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CandidateRegistrationRequest" ADD CONSTRAINT "CandidateRegistrationRequest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CandidateRegistrationRequest" ADD CONSTRAINT "CandidateRegistrationRequest_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Constituency" ADD CONSTRAINT "Constituency_electionId_fkey" FOREIGN KEY ("electionId") REFERENCES "Election"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ElectionContest" ADD CONSTRAINT "ElectionContest_constituencyId_fkey" FOREIGN KEY ("constituencyId") REFERENCES "Constituency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContestCandidate" ADD CONSTRAINT "ContestCandidate_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "ElectionContest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContestCandidate" ADD CONSTRAINT "ContestCandidate_candidateProfileId_fkey" FOREIGN KEY ("candidateProfileId") REFERENCES "CandidateProfile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollingStation" ADD CONSTRAINT "PollingStation_constituencyId_fkey" FOREIGN KEY ("constituencyId") REFERENCES "Constituency"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StationContestLink" ADD CONSTRAINT "StationContestLink_pollingStationId_fkey" FOREIGN KEY ("pollingStationId") REFERENCES "PollingStation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StationContestLink" ADD CONSTRAINT "StationContestLink_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "ElectionContest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollingAgentAssignment" ADD CONSTRAINT "PollingAgentAssignment_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollingAgentAssignment" ADD CONSTRAINT "PollingAgentAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollingAgentAssignment" ADD CONSTRAINT "PollingAgentAssignment_pollingStationId_fkey" FOREIGN KEY ("pollingStationId") REFERENCES "PollingStation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollingAgentAssignment" ADD CONSTRAINT "PollingAgentAssignment_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "ElectionContest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollingAgentAssignment" ADD CONSTRAINT "PollingAgentAssignment_assignedByUserId_fkey" FOREIGN KEY ("assignedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollingAgentInvitation" ADD CONSTRAINT "PollingAgentInvitation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollingAgentInvitation" ADD CONSTRAINT "PollingAgentInvitation_pollingStationId_fkey" FOREIGN KEY ("pollingStationId") REFERENCES "PollingStation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollingAgentInvitation" ADD CONSTRAINT "PollingAgentInvitation_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "ElectionContest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PollingAgentInvitation" ADD CONSTRAINT "PollingAgentInvitation_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultSubmission" ADD CONSTRAINT "ResultSubmission_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultSubmission" ADD CONSTRAINT "ResultSubmission_contestId_fkey" FOREIGN KEY ("contestId") REFERENCES "ElectionContest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultSubmission" ADD CONSTRAINT "ResultSubmission_pollingStationId_fkey" FOREIGN KEY ("pollingStationId") REFERENCES "PollingStation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultSubmission" ADD CONSTRAINT "ResultSubmission_submittingUserId_fkey" FOREIGN KEY ("submittingUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CandidateVoteEntry" ADD CONSTRAINT "CandidateVoteEntry_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "ResultSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CandidateVoteEntry" ADD CONSTRAINT "CandidateVoteEntry_contestCandidateId_fkey" FOREIGN KEY ("contestCandidateId") REFERENCES "ContestCandidate"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultEvidence" ADD CONSTRAINT "ResultEvidence_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "ResultSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultCorrectionLog" ADD CONSTRAINT "ResultCorrectionLog_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "ResultSubmission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResultCorrectionLog" ADD CONSTRAINT "ResultCorrectionLog_correctedByUserId_fkey" FOREIGN KEY ("correctedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AuditLog" ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
