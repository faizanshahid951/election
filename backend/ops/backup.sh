#!/usr/bin/env bash
# Consistent Election Command backup: pg_dump plus Form-45 evidence.
# Refuses the working database. Does not write secrets into the archive.
set -euo pipefail

WORKING_DB="election_command_dev"
SOURCE_DB="${SOURCE_DB:-}"
EVIDENCE_DIR="${EVIDENCE_DIR:-}"
BACKUP_DIR="${BACKUP_DIR:-}"
BACKUP_ENVIRONMENT="${BACKUP_ENVIRONMENT:-isolated-drill}"

if [[ -z "$SOURCE_DB" || -z "$EVIDENCE_DIR" || -z "$BACKUP_DIR" ]]; then
  echo "Missing required isolated configuration: SOURCE_DB, EVIDENCE_DIR, BACKUP_DIR" >&2
  exit 2
fi
if [[ "$SOURCE_DB" == "$WORKING_DB" || "$SOURCE_DB" == *"$WORKING_DB"* ]]; then
  echo "Refusing to back up working database ${WORKING_DB}." >&2
  exit 2
fi
if [[ ! -d "$EVIDENCE_DIR" ]]; then
  echo "Evidence directory is missing: $EVIDENCE_DIR" >&2
  exit 2
fi

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

STAMP="$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
DUMP="$BACKUP_DIR/database.dump"
EVIDENCE_TAR="$BACKUP_DIR/evidence.tar"
MANIFEST="$BACKUP_DIR/SHA256SUMS"
META="$BACKUP_DIR/metadata.json"

pg_dump --format=custom --file="$DUMP" "$SOURCE_DB"
tar -C "$EVIDENCE_DIR" -cf "$EVIDENCE_TAR" .

python3 - "$SOURCE_DB" "$EVIDENCE_DIR" "$STAMP" "$DUMP" "$EVIDENCE_TAR" "$META" "$BACKUP_ENVIRONMENT" <<'PY'
import hashlib, json, os, sys
source_db, evidence_dir, stamp, dump, evidence_tar, meta_path, environment = sys.argv[1:]

def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

files = []
for name in sorted(os.listdir(evidence_dir)):
    path = os.path.join(evidence_dir, name)
    if os.path.isfile(path) and not name.startswith("._"):
        files.append({"fileKey": name, "sha256": sha256(path), "bytes": os.path.getsize(path)})

meta = {
    "environment": environment,
    "sourceDatabase": source_db,
    "createdAt": stamp,
    "backupTool": "pg_dump --format=custom",
    "evidenceArchive": "evidence.tar",
    "databaseDump": "database.dump",
    "containsSecrets": False,
    "configRecovery": "JWT secrets, DATABASE_URL, SMTP/Resend credentials, CORS_ORIGINS, and STORAGE_LOCAL_DIR are recovered from authorized deployment configuration, not from this archive.",
    "evidenceFiles": files,
    "databaseDumpSha256": sha256(dump),
    "evidenceArchiveSha256": sha256(evidence_tar),
    "databaseDumpBytes": os.path.getsize(dump),
    "evidenceArchiveBytes": os.path.getsize(evidence_tar),
}
with open(meta_path, "w") as f:
    json.dump(meta, f, indent=2)
    f.write("\n")
PY

(
  cd "$BACKUP_DIR"
  shasum -a 256 database.dump evidence.tar metadata.json > SHA256SUMS
)
chmod 600 "$DUMP" "$EVIDENCE_TAR" "$MANIFEST" "$META"
echo "Backup written to $BACKUP_DIR at $STAMP"
