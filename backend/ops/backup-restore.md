# PostgreSQL backup and restore

Use these commands against a **copy** of Election Command data. Never restore over the active `election_command_dev` database.

## Backup (active database)

```bash
pg_dump --format=custom --file=election_command_dev.dump election_command_dev
```

## Restore (isolated database only)

```bash
createdb election_command_restore_test
pg_restore --clean --if-exists --dbname=election_command_restore_test election_command_dev.dump
psql election_command_restore_test -c 'SELECT COUNT(*) FROM "Constituency" WHERE "isSynthetic" = true;'
dropdb election_command_restore_test
```

Do not run `pg_restore` into `election_command_dev`. Production backups should be scheduled outside this repository (for example daily `pg_dump` on the database host).
