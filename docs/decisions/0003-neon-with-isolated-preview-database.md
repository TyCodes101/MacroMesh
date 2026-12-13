# 0003. Neon Postgres with an isolated preview database

Status: accepted (December 2026).

## Context

Postgres is Neon, connected through the Vercel Marketplace integration. Originally the same `DATABASE_URL` was used for production, preview and development, and every build ran migrations, so any preview deployment could migrate or write the production database. Neon's per-deployment branching could not be enabled without reconnecting the production database, which was judged too risky.

## Decision

A second Neon store serves Preview deployments only, exposed as `PREVIEW_DB_*` variables. On `VERCEL_ENV=preview` the app and the migration script use the preview URL and never fall back to `DATABASE_URL` (`lib/deployment/databaseTarget.ts`). `/api/version` reports which database host is active.

## Consequences

- Preview builds migrate only the preview database. Production builds still migrate production as part of `npm run build`.
- A branch that predates the guard can still touch production from a preview. Merge `main` into old branches before deploying them.
- Prisma 7 (driver adapters) is deferred until after launch because it touches every database call.
