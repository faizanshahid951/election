-- Separate election category from assembly/body type.
-- Legacy ElectionTypeCatalog, ElectionTypeSelection, and Constituency.electionTypeId stay in place.

CREATE TABLE "ElectionCategory" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ElectionCategory_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "ElectionCategory_code_key" ON "ElectionCategory"("code");
CREATE UNIQUE INDEX "ElectionCategory_name_key" ON "ElectionCategory"("name");

CREATE TABLE "AssemblyBody" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AssemblyBody_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AssemblyBody_code_key" ON "AssemblyBody"("code");
CREATE UNIQUE INDEX "AssemblyBody_name_key" ON "AssemblyBody"("name");

CREATE TABLE "ElectionAssemblySelection" (
    "electionId" TEXT NOT NULL,
    "assemblyBodyId" TEXT NOT NULL,
    CONSTRAINT "ElectionAssemblySelection_pkey" PRIMARY KEY ("electionId", "assemblyBodyId")
);
CREATE INDEX "ElectionAssemblySelection_assemblyBodyId_idx" ON "ElectionAssemblySelection"("assemblyBodyId");

ALTER TABLE "Election" ADD COLUMN "categoryId" TEXT;
CREATE INDEX "Election_categoryId_idx" ON "Election"("categoryId");
ALTER TABLE "Constituency" ADD COLUMN "assemblyBodyId" TEXT;
CREATE INDEX "Constituency_assemblyBodyId_idx" ON "Constituency"("assemblyBodyId");

ALTER TABLE "Election"
    ADD CONSTRAINT "Election_categoryId_fkey"
    FOREIGN KEY ("categoryId") REFERENCES "ElectionCategory"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ElectionAssemblySelection"
    ADD CONSTRAINT "ElectionAssemblySelection_electionId_fkey"
    FOREIGN KEY ("electionId") REFERENCES "Election"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ElectionAssemblySelection"
    ADD CONSTRAINT "ElectionAssemblySelection_assemblyBodyId_fkey"
    FOREIGN KEY ("assemblyBodyId") REFERENCES "AssemblyBody"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Constituency"
    ADD CONSTRAINT "Constituency_assemblyBodyId_fkey"
    FOREIGN KEY ("assemblyBodyId") REFERENCES "AssemblyBody"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "ElectionCategory" ("id", "code", "name", "description", "updatedAt") VALUES
    ('c1000001-0000-4000-8000-000000000001', 'GE', 'General Election', 'Nationwide general elections for National and Provincial Assemblies', CURRENT_TIMESTAMP),
    ('c1000001-0000-4000-8000-000000000002', 'BE', 'By-Election', 'Special elections held to fill vacant seats between general elections', CURRENT_TIMESTAMP),
    ('c1000001-0000-4000-8000-000000000003', 'LGE', 'Local Government Election', 'Municipal, union council, and local body elections', CURRENT_TIMESTAMP);

INSERT INTO "AssemblyBody" ("id", "code", "name", "updatedAt") VALUES
    ('a1000001-0000-4000-8000-000000000001', 'NA', 'National Assembly', CURRENT_TIMESTAMP),
    ('a1000001-0000-4000-8000-000000000002', 'PA', 'Provincial Assembly', CURRENT_TIMESTAMP),
    ('a1000001-0000-4000-8000-000000000003', 'LG', 'Local Government', CURRENT_TIMESTAMP),
    ('a1000001-0000-4000-8000-000000000004', 'GB', 'Gilgit-Baltistan Assembly', CURRENT_TIMESTAMP),
    ('a1000001-0000-4000-8000-000000000005', 'AJK', 'AJK Legislative Assembly', CURRENT_TIMESTAMP);

-- Give the existing assembly catalog rows stable codes. Names are matched exactly.
UPDATE "ElectionTypeCatalog" SET "code" = 'NA' WHERE "name" = 'National Assembly' AND "code" IS NULL;
UPDATE "ElectionTypeCatalog" SET "code" = 'PA' WHERE "name" = 'Provincial Assembly' AND "code" IS NULL;
UPDATE "ElectionTypeCatalog" SET "code" = 'LG' WHERE "name" = 'Local Government' AND "code" IS NULL;

INSERT INTO "ElectionTypeCatalog" ("id", "code", "name", "active", "createdAt", "updatedAt")
SELECT 'b1000001-0000-4000-8000-000000000004', 'GB', 'Gilgit-Baltistan Assembly', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "ElectionTypeCatalog" WHERE "code" = 'GB' OR "name" = 'Gilgit-Baltistan Assembly');
INSERT INTO "ElectionTypeCatalog" ("id", "code", "name", "active", "createdAt", "updatedAt")
SELECT 'b1000001-0000-4000-8000-000000000005', 'AJK', 'AJK Legislative Assembly', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "ElectionTypeCatalog" WHERE "code" = 'AJK' OR "name" = 'AJK Legislative Assembly');

-- Assemblies already selected through the legacy catalog. Categories are not inferred.
INSERT INTO "ElectionAssemblySelection" ("electionId", "assemblyBodyId")
SELECT s."electionId", b."id"
FROM "ElectionTypeSelection" s
JOIN "ElectionTypeCatalog" t ON t."id" = s."electionTypeId"
JOIN "AssemblyBody" b ON b."code" = CASE
    WHEN t."code" = 'NA' OR t."name" = 'National Assembly' THEN 'NA'
    WHEN t."code" = 'PA' OR t."name" = 'Provincial Assembly' THEN 'PA'
    WHEN t."code" = 'LG' OR t."name" = 'Local Government' THEN 'LG'
    WHEN t."code" = 'GB' OR t."name" = 'Gilgit-Baltistan Assembly' THEN 'GB'
    WHEN t."code" = 'AJK' OR t."name" = 'AJK Legislative Assembly' THEN 'AJK'
    ELSE NULL
END
ON CONFLICT DO NOTHING;

UPDATE "Constituency" c
SET "assemblyBodyId" = b."id"
FROM "ElectionTypeCatalog" t
JOIN "AssemblyBody" b ON b."code" = CASE
    WHEN t."code" = 'NA' OR t."name" = 'National Assembly' THEN 'NA'
    WHEN t."code" = 'PA' OR t."name" = 'Provincial Assembly' THEN 'PA'
    WHEN t."code" = 'LG' OR t."name" = 'Local Government' THEN 'LG'
    WHEN t."code" = 'GB' OR t."name" = 'Gilgit-Baltistan Assembly' THEN 'GB'
    WHEN t."code" = 'AJK' OR t."name" = 'AJK Legislative Assembly' THEN 'AJK'
    ELSE NULL
END
WHERE c."electionTypeId" = t."id"
  AND c."assemblyBodyId" IS NULL
  AND b."id" IS NOT NULL;

-- Approved 2022 mappings. Titles are not used.
UPDATE "Election"
SET "categoryId" = 'c1000001-0000-4000-8000-000000000002'
WHERE "code" IN ('EL-2022-01', 'EL-2022-02', 'EL-2022-03', 'EL-2022-04', 'EL-2022-05', 'EL-2022-06', 'EL-2022-07');

INSERT INTO "ElectionAssemblySelection" ("electionId", "assemblyBodyId")
SELECT e."id", a."id"
FROM "Election" e
JOIN (
    VALUES
        ('EL-2022-01', 'NA'),
        ('EL-2022-02', 'NA'),
        ('EL-2022-03', 'PA'),
        ('EL-2022-04', 'PA'),
        ('EL-2022-05', 'NA'),
        ('EL-2022-06', 'NA'),
        ('EL-2022-06', 'PA'),
        ('EL-2022-07', 'NA')
) AS map(code, assembly) ON map.code = e."code"
JOIN "AssemblyBody" a ON a."code" = map.assembly
ON CONFLICT DO NOTHING;

-- Keep the legacy selection in step with those assemblies so the existing trigger accepts the import.
INSERT INTO "ElectionTypeSelection" ("electionId", "electionTypeId")
SELECT e."id", t."id"
FROM "Election" e
JOIN "ElectionAssemblySelection" s ON s."electionId" = e."id"
JOIN "AssemblyBody" a ON a."id" = s."assemblyBodyId"
JOIN "ElectionTypeCatalog" t ON t."code" = a."code"
WHERE e."code" IN ('EL-2022-01', 'EL-2022-02', 'EL-2022-03', 'EL-2022-04', 'EL-2022-05', 'EL-2022-06', 'EL-2022-07')
ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION "constituency_assembly_must_be_selected"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."assemblyBodyId" IS NULL THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (
    SELECT 1
    FROM "ElectionAssemblySelection" s
    WHERE s."electionId" = NEW."electionId"
      AND s."assemblyBodyId" = NEW."assemblyBodyId"
  ) THEN
    RAISE EXCEPTION 'Assembly is not selected for this election';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "constituency_assembly_must_be_selected" ON "Constituency";
CREATE TRIGGER "constituency_assembly_must_be_selected"
BEFORE INSERT OR UPDATE OF "electionId", "assemblyBodyId" ON "Constituency"
FOR EACH ROW
EXECUTE FUNCTION "constituency_assembly_must_be_selected"();
