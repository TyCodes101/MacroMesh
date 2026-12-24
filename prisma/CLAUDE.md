# Database and migrations (local rules)

- Postgres on Neon. `DATABASE_URL` is production; previews use `PREVIEW_DB_*` and must never fall back to production (`lib/deployment/databaseTarget.ts`, ADR 0003).
- `npm run build` runs `prisma migrate deploy` against the target database, so merging a migration to `main` applies it to production during the deploy. Prefer additive migrations: new nullable columns or tables, new indexes. Split a destructive change into add, backfill, then remove in a later release, and ask Tyler before any step that drops or rewrites data.
- Never put `BEGIN` or `COMMIT` in a migration, and give `CREATE INDEX CONCURRENTLY` its own file. Otherwise a failure can leave the update half applied. Recovery steps: `docs/backend/BACKUP_RESTORE.md`.
- Add a migration with `npx prisma migrate dev --name <change>` against a local or preview database, never production. Commit the generated folder under `migrations/` unchanged. `migrations_sqlite_archive/` and `demo.db` are history; do not edit them.
- Keep the Prisma 6 client (`prisma-client-js`). The Prisma 7 driver-adapter upgrade is deferred until after launch.
- Never print or commit a connection string. Read-only production queries are fine for investigation; any production write (including a `FoodHotfix` row) needs Tyler's go.
- Write paths log failures through `lib/persistence.ts` with a trace ID; keep that pattern for new writes.
