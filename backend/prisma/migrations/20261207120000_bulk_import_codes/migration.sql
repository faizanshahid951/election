ALTER TABLE "ElectionTypeCatalog" ADD COLUMN "code" TEXT;
ALTER TABLE "ElectionTypeCatalog" ADD COLUMN "description" TEXT;
CREATE UNIQUE INDEX "ElectionTypeCatalog_code_key" ON "ElectionTypeCatalog"("code");

ALTER TABLE "Organization" ADD COLUMN "shortName" TEXT;
ALTER TABLE "Organization" ADD COLUMN "partyHead" TEXT;

ALTER TABLE "Election" ADD COLUMN "code" TEXT;
CREATE UNIQUE INDEX "Election_code_key" ON "Election"("code");

ALTER TABLE "PollingStation" ADD COLUMN "genderType" TEXT;

CREATE TABLE "Form49Result" (
  "id" TEXT NOT NULL,
  "electionId" TEXT NOT NULL,
  "constituencyId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "candidateName" TEXT NOT NULL,
  "validVotes" INTEGER NOT NULL,
  "position" INTEGER,
  "status" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Form49Result_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Form49Result_electionId_constituencyId_candidateName_key" ON "Form49Result"("electionId", "constituencyId", "candidateName");
CREATE INDEX "Form49Result_organizationId_idx" ON "Form49Result"("organizationId");

ALTER TABLE "Form49Result" ADD CONSTRAINT "Form49Result_electionId_fkey" FOREIGN KEY ("electionId") REFERENCES "Election"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Form49Result" ADD CONSTRAINT "Form49Result_constituencyId_fkey" FOREIGN KEY ("constituencyId") REFERENCES "Constituency"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Form49Result" ADD CONSTRAINT "Form49Result_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
