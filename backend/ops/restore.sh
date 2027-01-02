#!/usr/bin/env bash
# Isolated Election Command restore. Never restores into the working database.
set -euo pipefail

WORKING_DB="election_command_dev"
DEST_DB="${DEST_DB:-}"
EVIDENCE_DIR="${EVIDENCE_DIR:-}"
BACKUP_DIR="${BACKUP_DIR:-}"

if [[ -z "$DEST_DB" || -z "$EVIDENCE_DIR" || -z "$BACKUP_DIR" ]]; then
  echo "Missing required isolated configuration: DEST_DB, EVIDENCE_DIR, BACKUP_DIR" >&2
  exit 2
fi
if [[ "$DEST_DB" == "$WORKING_DB" || "$DEST_DB" == *"$WORKING_DB"* ]]; then
  echo "Refusing to restore into working database ${WORKING_DB}." >&2
  exit 2
fi

DUMP="$BACKUP_DIR/database.dump"
EVIDENCE_TAR="$BACKUP_DIR/evidence.tar"
MANIFEST="$BACKUP_DIR/SHA256SUMS"
META="$BACKUP_DIR/metadata.json"

for required in "$DUMP" "$EVIDENCE_TAR" "$MANIFEST" "$META"; do
  if [[ ! -f "$required" ]]; then
    echo "Backup is incomplete. Missing $required" >&2
    exit 3
  fi
done

(
  cd "$BACKUP_DIR"
  shasum -a 256 -c SHA256SUMS
)

python3 - "$BACKUP_DIR" <<'PY'
import hashlib, json, os, sys, tarfile
backup = sys.argv[1]
meta = json.load(open(os.path.join(backup, "metadata.json")))
if not meta.get("environment"):
    raise SystemExit("Backup metadata is missing the source environment.")
if meta.get("sourceDatabase") == "election_command_dev":
    raise SystemExit("Backup metadata points at the working database.")
if meta.get("containsSecrets"):
    raise SystemExit("Backup metadata claims secrets are present.")

def sha256_bytes(data):
    return hashlib.sha256(data).hexdigest()

expected = {row["fileKey"]: row["sha256"] for row in meta.get("evidenceFiles", [])}
with tarfile.open(os.path.join(backup, "evidence.tar")) as tar:
    names = [os.path.basename(m.name) for m in tar.getmembers() if m.isfile()]
    missing = [key for key in expected if key not in names]
    if missing:
        raise SystemExit("Evidence archive is missing referenced files: " + ", ".join(missing))
    for member in tar.getmembers():
        if not member.isfile():
            continue
        key = os.path.basename(member.name)
        if key.startswith("._"):
            continue
        data = tar.extractfile(member).read()
        digest = sha256_bytes(data)
        if key in expected and expected[key] != digest:
            raise SystemExit(f"Evidence checksum mismatch for {key}")
print("Backup integrity checks passed.")
PY

if psql -d postgres -tAc "select 1 from pg_database where datname='${DEST_DB}'" | grep -q 1; then
  TABLE_COUNT="$(psql -d "$DEST_DB" -tAc "select count(*) from information_schema.tables where table_schema='public'")"
  if [[ "$TABLE_COUNT" != "0" ]]; then
    echo "Refusing to restore. Destination ${DEST_DB} is not empty (${TABLE_COUNT} public tables)." >&2
    exit 4
  fi
else
  createdb "$DEST_DB"
fi

CURRENT="$(psql -d "$DEST_DB" -tAc "select current_database()")"
if [[ "$CURRENT" != "$DEST_DB" || "$CURRENT" == "$WORKING_DB" ]]; then
  echo "Destination verification failed: $CURRENT" >&2
  exit 4
fi

pg_restore --dbname="$DEST_DB" --no-owner --no-acl "$DUMP"

mkdir -p "$EVIDENCE_DIR"
chmod 700 "$EVIDENCE_DIR"
tar -C "$EVIDENCE_DIR" -xf "$EVIDENCE_TAR"
chmod 700 "$EVIDENCE_DIR"
find "$EVIDENCE_DIR" -type f ! -name '._*' -exec chmod 600 {} \;
echo "Restored $DEST_DB and evidence into $EVIDENCE_DIR"
