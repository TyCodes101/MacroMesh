# Losing the database, and getting it back

All MacroMesh data lives in one Neon Postgres 17 database: project `neon-cyan-kettle` (`frosty-haze-28671275`), branch `main`. Previews use the separate project `macromesh-preview`. Any restore, reset or backup setting on the production project needs Tyler's go.

## What protects the data

Read from Neon on 2026-12-24 (55 MB of data, Launch plan):

| Protection | Today | Available on Launch |
| --- | --- | --- |
| Instant restore to any moment | last 6 hours | up to 7 days |
| Automatic daily snapshots | off, none exist | yes, kept up to 35 days |
| Recovering a deleted project | 7 days | 7 days |
| Copy outside Neon | none | `backup-and-verify.sh` |

The 6 hours came from the Free plan and did not change with the upgrade. A mistake noticed the next morning can't be undone until that is raised under Settings, Postgres, History window. Sources: [history window](https://neon.com/docs/postgres/backup-restore/history-window), [snapshots](https://neon.com/docs/guides/backup-restore), [deleted projects](https://neon.com/docs/manage/projects#recover-a-deleted-project).

## Something is wrong: first steps

1. **Write down the time** the problem started, in UTC. The history window keeps moving, so don't wait to decide.
2. **If data is missing or wrong, pause the site**: `vercel project pause calorie-compass`. Phones keep their sessions and show an error, and nobody saves meals that the restore would drop. If only a deploy failed or pages show errors, skip this and check Neon's status and the Vercel logs first.
3. Pick the case below. Afterwards run `vercel project resume calorie-compass`.

A Sentry or log event named `session.store_erased` means the iPhone sessions are gone from the database. The API then answers 503 instead of letting each iPhone replace its saved token, which is a guest's only way back to their meals. This is a safety net, not a replacement for pausing.

### Bad write, delete or migration inside the history window

1. Neon console, project `neon-cyan-kettle`, Backup & Restore, Restore from history. Choose a time just before the mistake, and use Preview data to check it.
2. Restore. It takes seconds and the connection strings stay the same. Neon keeps the replaced state as a branch named `main_old_…`, so the restore can be undone.
3. Do "After any restore" below.

### Older than the history window

Restore the newest good snapshot from the same page. Choose Multi-step restore to look at the data first. After a snapshot restore, instant restore is not available on that branch at first, so take a dump with the script below.

### The Neon project was deleted

Recover it in Neon within 7 days. If that is not possible, use a dump:

1. Create a Neon project with Postgres 17 or newer and an empty database.
2. Restore and check the copy:

   ```bash
   BACKUP_FILE=backups/macromesh-<time>.dump TARGET_DATABASE_URL='<new unpooled url>' scripts/db/restore-backup.sh
   ```

   It restores everything or nothing, and compares every row with the backup.
3. Point `DATABASE_URL` and `DATABASE_URL_UNPOOLED` at it in Vercel Production, and redeploy.

With no snapshot and no dump, the data is gone. After moving production to a new, empty database on purpose, set `DATABASE_STARTED_FRESH=1` so existing iPhones can start over.

### After any restore

- **Delete again what people deleted.** A restore brings back accounts deleted after the restore point. List them by comparing with the `main_old_…` branch:

  ```bash
  ids='SELECT id FROM "User" ORDER BY id COLLATE "C"'
  LC_ALL=C comm -13 <(psql "$OLD_URL" -XAtc "$ids") <(psql "$RESTORED_URL" -XAtc "$ids")
  ```

  Check that the incident itself did not remove those rows, then delete each with `DELETE FROM "User" WHERE id = '…'`. Their meals and sessions go with them. Swap the two inputs to list people who joined after the restore point: their data is only in `main_old_…`, so copy it before deleting that branch.
- After a restore from a dump there is no newer state to compare with, so deletions since that dump can't be listed.
- Check `/api/version`, open Today on a phone that had meals, and save and delete a test meal.

## A database update failed

`npm run build` applies migrations before a production deploy. If one fails, the deploy fails and the site keeps running the previous version, but **every later deploy fails too** (`P3009`), including ones without a migration. No data restore is needed for this alone.

Postgres undoes the whole migration file when a statement fails. A build that is stopped partway is different: the database can still finish the update after Prisma is gone, while Prisma records it as failed. So look before resolving. With the production unpooled URL in both `DATABASE_URL` and `DATABASE_URL_UNPOOLED`, this only reads:

```bash
npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --script
```

It prints what the database still lacks. It does not see changes to rows, so check those by hand if the migration has any.

| Output | Meaning | Next |
| --- | --- | --- |
| The whole migration | Nothing was applied | Fix the SQL, `npx prisma migrate resolve --rolled-back <name>`, deploy |
| Empty | All of it was applied | `npx prisma migrate resolve --applied <name>`, deploy |
| Part of it | Half applied | Run the printed statements, then `--applied` |

These steps write to production, so they need Tyler's go. A test keeps `COMMIT` and mixed `CONCURRENTLY` out of migration files, because those are what make a half-applied update possible.

## Taking a backup outside Neon

```bash
SOURCE_DATABASE_URL='<unpooled connection string>' \
VERIFY_DATABASE_URL='postgresql://postgres@localhost:5432/restore_check' \
BACKUP_DIR=./backups \
scripts/db/backup-and-verify.sh
```

It dumps the database, restores the dump into the scratch database, and compares every row, column, index, constraint and enum. The app can stay in use. On any failure it exits non-zero and leaves no `.dump` file, so a `.dump` that exists has been proven to restore.

- Use the **unpooled** string (Neon console, Connect, untick "Connection pooling"). The script refuses `-pooler` hosts.
- The scratch database is wiped, so it must be empty or one the script made. It refuses anything else.
- `psql`, `pg_dump` and the scratch server need Postgres 17 or newer, like production.
- Keep the `.dump` and its `.dump.fingerprint` together. Dumps hold user data: `backups/` is git-ignored and only you can read it. Don't put them anywhere shared.

Take one before a migration that changes or drops existing data. The everyday protection should be the Neon settings above.

## Last practice run

2026-12-24, on local Postgres 17 with made-up data (305 people, 71,625 meals, 214,725 foods). Never run against the live database.

- Emptied the database, then restored to one second earlier: all 22 tables identical. This used Postgres point-in-time recovery, not Neon's own button.
- Dump and restore: identical on Postgres 17 and 18, also while people were saving. Cutting off the dump or the restore left nothing half done, and a damaged file was refused.
- Migrations: an error partway, a killed build and a file with its own `COMMIT` each recovered with the table above.
