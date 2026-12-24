#!/usr/bin/env bash
# Takes a logical backup of the MacroMesh database and proves it restores.
#
#   SOURCE_DATABASE_URL  unpooled connection string to back up (Neon: "Connect", untick "Connection pooling").
#                        Read-only use: this script never writes to the source.
#   VERIFY_DATABASE_URL  an EMPTY scratch database to restore into (local Postgres, or a throwaway Neon project).
#                        Everything in it is dropped first, so the script only accepts a database with no tables, or
#                        one that it has used as scratch before.
#   BACKUP_DIR           where the dump is written (default ./backups). Dumps hold user data: keep them out of git
#                        and off shared drives.
#
# Writes macromesh-<time>.dump and macromesh-<time>.dump.fingerprint. restore-backup.sh needs both.
# People can keep using the app meanwhile: the dump and the comparison read the same moment in time.
# Exit code is non-zero, and no .dump file is left behind, unless every row and all of the structure came back identical.
set -euo pipefail
umask 077

: "${SOURCE_DATABASE_URL:?set SOURCE_DATABASE_URL (unpooled)}"
: "${VERIFY_DATABASE_URL:?set VERIFY_DATABASE_URL (empty scratch database)}"
if [[ "$SOURCE_DATABASE_URL" == "$VERIFY_DATABASE_URL" ]]; then
  echo "Refusing: source and verify databases are the same." >&2; exit 2
fi
if [[ "$SOURCE_DATABASE_URL" == *"-pooler"* ]]; then
  echo "Refusing: use the unpooled connection string (Neon recommends pg_dump over a direct connection)." >&2; exit 2
fi

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
scratch_mark='macromesh backup scratch'
# The same database can be written as two different URLs, so look inside it rather than trusting the URL.
state="$(psql -XAtq -v ON_ERROR_STOP=1 -d "$VERIFY_DATABASE_URL" -c "
  SELECT CASE
    WHEN shobj_description((SELECT oid FROM pg_database WHERE datname = current_database()), 'pg_database') = '$scratch_mark' THEN 'scratch'
    WHEN EXISTS (SELECT 1 FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')) THEN 'in use'
    ELSE 'empty' END")"
if [[ "$state" == "in use" ]]; then
  echo "Refusing: the verify database already has tables, and this script did not make them. Use an empty one." >&2; exit 2
fi

BACKUP_DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"
dump="$BACKUP_DIR/macromesh-$(date -u +%Y%m%dT%H%M%SZ).dump"
export UNVERIFIED="$dump.unverified" DUMPED="$dump.done" SOURCE_DATABASE_URL
trap 'rm -f "$UNVERIFIED" "$DUMPED" "$dump.restored"; [[ -e "$dump" ]] || rm -f "$dump.fingerprint"' EXIT

echo "1/4 Dumping (custom format)…"
psql -XAtq -v ON_ERROR_STOP=1 -d "$SOURCE_DATABASE_URL" > "$dump.fingerprint" <<SQL
SET idle_in_transaction_session_timeout = 0;
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT pg_export_snapshot() AS snapshot \gset
\setenv SNAPSHOT :snapshot
\! pg_dump -Fc --no-owner --no-privileges --snapshot="\$SNAPSHOT" -d "\$SOURCE_DATABASE_URL" -f "\$UNVERIFIED" && touch "\$DUMPED"
\i '$here/fingerprint.sql'
COMMIT;
SQL
[[ -e "$DUMPED" ]] || { echo "The dump failed. Nothing was backed up." >&2; exit 1; }
grep -q '^table|User|' "$dump.fingerprint" || { echo "The source has no User table. Is this the right database?" >&2; exit 1; }
echo "    $(du -h "$UNVERIFIED" | cut -f1)"

echo "2/4 Clearing the scratch database…"
psql -Xq -v ON_ERROR_STOP=1 -d "$VERIFY_DATABASE_URL" <<SQL
SET client_min_messages = warning;
SELECT format('COMMENT ON DATABASE %I IS %L', current_database(), '$scratch_mark') \gexec
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
SQL

echo "3/4 Restoring…"
pg_restore --no-owner --no-privileges --exit-on-error --single-transaction -d "$VERIFY_DATABASE_URL" "$UNVERIFIED"

echo "4/4 Comparing every row and the structure…"
psql -XAtq -v ON_ERROR_STOP=1 -d "$VERIFY_DATABASE_URL" -f "$here/fingerprint.sql" > "$dump.restored"
if ! diff "$dump.fingerprint" "$dump.restored" >&2; then
  echo "MISMATCH between source (<) and restore (>)." >&2
  exit 1
fi
mv "$UNVERIFIED" "$dump"
awk -F'|' '$1 == "table" { print "    " $2 "=" $3; tables++ } END { print "OK: every row in " tables " tables came back identical." }' "$dump.fingerprint"
echo "Backup: $dump"
