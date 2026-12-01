-- Move any election that still has only the legacy enum onto the catalog.
INSERT INTO "ElectionTypeSelection" ("electionId", "electionTypeId")
SELECT e."id", t."id"
FROM "Election" e
JOIN "ElectionTypeCatalog" t
  ON t."name" = CASE e."type"::text
    WHEN 'NATIONAL_ASSEMBLY' THEN 'National Assembly'
    WHEN 'PROVINCIAL_ASSEMBLY' THEN 'Provincial Assembly'
    WHEN 'LOCAL_GOVERNMENT' THEN 'Local Government'
  END
WHERE NOT EXISTS (
  SELECT 1 FROM "ElectionTypeSelection" s WHERE s."electionId" = e."id"
);

-- Match a constituency to the catalog type that already carries its assembly label.
UPDATE "Constituency" c
SET "electionTypeId" = t."id"
FROM "ElectionTypeCatalog" t
WHERE c."electionTypeId" IS NULL
  AND lower(t."name") = lower(c."assembly");

-- A constituency with one selected type and no label match uses that type.
UPDATE "Constituency" c
SET "electionTypeId" = s."electionTypeId"
FROM "ElectionTypeSelection" s
WHERE c."electionTypeId" IS NULL
  AND s."electionId" = c."electionId"
  AND (
    SELECT count(*) FROM "ElectionTypeSelection" s2 WHERE s2."electionId" = c."electionId"
  ) = 1;

-- Keep the selected pair so the constituency constraint can be required.
INSERT INTO "ElectionTypeSelection" ("electionId", "electionTypeId")
SELECT c."electionId", c."electionTypeId"
FROM "Constituency" c
WHERE c."electionTypeId" IS NOT NULL
ON CONFLICT DO NOTHING;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "Constituency" WHERE "electionTypeId" IS NULL) THEN
    RAISE EXCEPTION 'A constituency has no election type and was left unchanged';
  END IF;
END $$;

ALTER TABLE "Constituency" ALTER COLUMN "electionTypeId" SET NOT NULL;

CREATE OR REPLACE FUNCTION "constituency_type_must_be_selected"()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "ElectionTypeSelection" s
    WHERE s."electionId" = NEW."electionId"
      AND s."electionTypeId" = NEW."electionTypeId"
  ) THEN
    RAISE EXCEPTION 'Election type is not selected for this election';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS "constituency_type_must_be_selected" ON "Constituency";
CREATE TRIGGER "constituency_type_must_be_selected"
BEFORE INSERT OR UPDATE OF "electionId", "electionTypeId" ON "Constituency"
FOR EACH ROW
EXECUTE FUNCTION "constituency_type_must_be_selected"();

ALTER TABLE "Election" DROP COLUMN "type";
ALTER TABLE "Constituency" DROP COLUMN "assembly";
DROP TYPE "ElectionType";
