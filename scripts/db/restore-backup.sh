#!/usr/bin/env bash
# Restores a backup made by backup-and-verify.sh into an EMPTY database and checks that everything came back.
#
#   BACKUP_FILE          backups/macromesh-<time>.dump, with its .fingerprint file next to it
#   TARGET_DATABASE_URL  unpooled connection string of a new, empty database
#
# All or nothing: if the restore stops partway, the target stays empty and you can run it again.
# It never clears anything, and refuses a target that already has tables. Steps: docs/backend/BACKUP_RESTORE.md.
set -euo pipefail

: "${BACKUP_FILE:?set BACKUP_FILE (a .dump file)}"
: "${TARGET_DATABASE_URL:?set TARGET_DATABASE_URL (unpooled, empty database)}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
[[ -s "$BACKUP_FILE" ]] || { echo "No backup at $BACKUP_FILE." >&2; exit 2; }
[[ -s "$BACKUP_FILE.fingerprint" ]] || { echo "Missing $BACKUP_FILE.fingerprint, so the restore could not be checked." >&2; exit 2; }
if [[ "$TARGET_DATABASE_URL" == *"-pooler"* ]]; then
  echo "Refusing: use the unpooled connection string." >&2; exit 2
fi
tables="$(psql -XAtq -v ON_ERROR_STOP=1 -d "$TARGET_DATABASE_URL" -c "SELECT count(*) FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')")"
if [[ "$tables" != 0 ]]; then
  echo "Refusing: the target already has $tables tables. Restore into a new, empty database." >&2; exit 2
fi

echo "1/2 Restoring…"
pg_restore --no-owner --no-privileges --exit-on-error --single-transaction -d "$TARGET_DATABASE_URL" "$BACKUP_FILE"

echo "2/2 Checking every row and the structure…"
if ! psql -XAtq -v ON_ERROR_STOP=1 -d "$TARGET_DATABASE_URL" -f "$here/fingerprint.sql" | diff "$BACKUP_FILE.fingerprint" - >&2; then
  echo "MISMATCH between the backup (<) and the restored database (>). Do not point the app at it." >&2
  exit 1
fi
echo "OK: the restored database matches the backup exactly."
