-- Election Type catalog and the selections on an election.
-- The existing Election.type enum stays until the application reads these relations.

CREATE TABLE "ElectionTypeCatalog" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ElectionTypeCatalog_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ElectionTypeCatalog_name_key" ON "ElectionTypeCatalog"("name");
CREATE INDEX "ElectionTypeCatalog_active_name_idx" ON "ElectionTypeCatalog"("active", "name");

CREATE TABLE "ElectionTypeSelection" (
    "electionId" TEXT NOT NULL,
    "electionTypeId" TEXT NOT NULL,
    CONSTRAINT "ElectionTypeSelection_pkey" PRIMARY KEY ("electionId", "electionTypeId")
);

CREATE INDEX "ElectionTypeSelection_electionTypeId_idx" ON "ElectionTypeSelection"("electionTypeId");

ALTER TABLE "ElectionTypeSelection"
    ADD CONSTRAINT "ElectionTypeSelection_electionId_fkey"
    FOREIGN KEY ("electionId") REFERENCES "Election"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ElectionTypeSelection"
    ADD CONSTRAINT "ElectionTypeSelection_electionTypeId_fkey"
    FOREIGN KEY ("electionTypeId") REFERENCES "ElectionTypeCatalog"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "Constituency" ADD COLUMN "electionTypeId" TEXT;

ALTER TABLE "Constituency"
    ADD CONSTRAINT "Constituency_electionTypeId_fkey"
    FOREIGN KEY ("electionTypeId") REFERENCES "ElectionTypeCatalog"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "Constituency_electionTypeId_idx" ON "Constituency"("electionTypeId");

INSERT INTO "ElectionTypeCatalog" ("id", "name", "active", "createdAt", "updatedAt")
VALUES
    (gen_random_uuid()::text, 'National Assembly', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid()::text, 'Provincial Assembly', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
    (gen_random_uuid()::text, 'Local Government', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;

INSERT INTO "ElectionTypeSelection" ("electionId", "electionTypeId")
SELECT e."id", t."id"
FROM "Election" e
JOIN "ElectionTypeCatalog" t
    ON t."name" = CASE e."type"::text
        WHEN 'NATIONAL_ASSEMBLY' THEN 'National Assembly'
        WHEN 'PROVINCIAL_ASSEMBLY' THEN 'Provincial Assembly'
        WHEN 'LOCAL_GOVERNMENT' THEN 'Local Government'
    END
ON CONFLICT DO NOTHING;

UPDATE "Constituency" c
SET "electionTypeId" = t."id"
FROM "Election" e
JOIN "ElectionTypeCatalog" t
    ON t."name" = CASE e."type"::text
        WHEN 'NATIONAL_ASSEMBLY' THEN 'National Assembly'
        WHEN 'PROVINCIAL_ASSEMBLY' THEN 'Provincial Assembly'
        WHEN 'LOCAL_GOVERNMENT' THEN 'Local Government'
    END
WHERE c."electionId" = e."id"
  AND c."electionTypeId" IS NULL;
