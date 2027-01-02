# PostgreSQL and Form-45 backup and restore

Never restore over the active working database `election_command_dev`. Never place plaintext passwords, JWT secrets, API keys, or mail credentials in a backup archive.

Authorized deployment configuration is recovered separately from the archive: `DATABASE_URL`, JWT access and refresh secrets, `CORS_ORIGINS`, SMTP or Resend credentials, and `STORAGE_LOCAL_DIR`.

## Consistent snapshot

Database rows and Form-45 files must belong to the same recovery point.

1. Stop writers against the source database, or otherwise freeze result and evidence writes.
2. Dump the database with `pg_dump --format=custom`.
3. Archive the evidence directory used by that database.
4. Write a SHA-256 manifest and a metadata file that records the source database, UTC timestamp, and that the archive contains no secrets.
5. Resume writers only after the dump and evidence archive are complete.

Use the isolated helpers in this directory for drills:

```bash
SOURCE_DB=election_command_restore_source \
EVIDENCE_DIR=/var/lib/election-command/evidence \
BACKUP_DIR=/var/backups/election-command/2027-01-02T070433Z \
BACKUP_ENVIRONMENT=isolated-drill \
./backend/ops/backup.sh
```

`backup.sh` refuses `election_command_dev`. Production hosts should run the same `pg_dump` and evidence-archive steps against the production database name on the database host, outside this working tree.

## Integrity checks

Before any restore:

- Confirm `database.dump`, `evidence.tar`, `metadata.json`, and `SHA256SUMS` exist and are readable.
- Run `shasum -a 256 -c SHA256SUMS`.
- Confirm `pg_restore -l database.dump` lists required tables, including `_prisma_migrations`.
- Confirm every `ResultEvidence.fileKey` is present in the evidence archive and matches the metadata checksum.
- Confirm metadata identifies the intended source environment and does not claim that secrets are present.

## Isolated restore

Restore only into a new, empty database. Verify the destination name and that it has zero public tables before `pg_restore`.

```bash
DEST_DB=election_command_restore_test \
EVIDENCE_DIR=/tmp/ec-restore-evidence \
BACKUP_DIR=/var/backups/election-command/2027-01-02T070433Z \
./backend/ops/restore.sh
```

`restore.sh` refuses `election_command_dev`, refuses a non-empty destination, and refuses missing isolated configuration. Do not silently reseed or reset restored data.

## Post-restore validation

Compare source and restored copies:

- Table and record counts
- Election, contest, registration, assignment, vote, counting, FINAL, audit, and import identifiers
- Foreign-key integrity
- `npx prisma migrate status` against the restored `DATABASE_URL`
- Form-45 file checksums
- Authorized evidence download through the API

Then start the production-built API against the restored database and restored `STORAGE_LOCAL_DIR`. Confirm fresh authentication and representative Super Admin, Party Admin, Candidate, and Polling Agent workflows. Use mocked mail in drills.

## Session revocation before exposing a restored environment

A restore recovers users, refresh-token hashes, and session timestamps as they existed at the snapshot. Access tokens remain valid until they expire unless the restored deployment uses new JWT secrets or every session is revoked.

Before exposing a restored production environment:

1. Point the API at the restored database and evidence directory.
2. Rotate JWT access and refresh secrets, or otherwise revoke restored sessions so snapshot tokens cannot be replayed.
3. Require re-login.
4. Confirm Socket.IO connections authenticate against the restored session store.
5. Keep the previous environment offline until the restored environment is verified.

Phase 11 verified this procedure on 2 January 2027 against isolated database `election_command_phase11` and restore destination `election_command_phase11_restore`. That local drill is not a production RTO or RPO guarantee. Automated scheduling and offsite storage remain deployment requirements.

## Unsafe example previously documented

Do not dump or restore `election_command_dev` as part of application testing. Do not run `pg_restore --clean` against an active database.
