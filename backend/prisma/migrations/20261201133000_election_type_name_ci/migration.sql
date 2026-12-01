-- Names differ only by letter case are the same election type.
CREATE UNIQUE INDEX "ElectionTypeCatalog_name_lower_key"
    ON "ElectionTypeCatalog" (lower("name"));
