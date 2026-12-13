# Deploy the web app and API

Merging to `main` deploys production on Vercel (project `calorie-compass`, region `iad1`). The iOS app calls production, so a merge changes the app on everyone's phone. **Get Tyler's explicit go before merging anything to `main`.** Approval for one release does not carry over to the next.

## Before merging

1. Confirm the PR's scope: read its HEAD commit and file list, and make sure no unrelated older work is folded in.
2. Check CI on the PR's HEAD commit. Read test counts; a green job with no tests is missing evidence.
3. If `prisma/migrations/` changed, read the migration. `npm run build` applies it to the production database during the deploy (`scripts/prisma-migrate-deploy-if-configured.mjs`). Prefer additive migrations.
4. For food or logging changes, have the relevant gates from `package.json` passing on the combined change (for example `npm run accuracy:gate`, `npm run reliability:nutrition`, `npm run qa:assistant`).

## After merging

1. Watch the Vercel production deployment reach READY.
2. Check runtime errors for the new deployment (Vercel `get_runtime_errors`, then logs if needed).
3. Check `/api/version` reports the merged commit:
   `node scripts/verify-production-backend.mjs --expected-commit <sha>`
4. Smoke the flow the change touched in production, then report what was and was not exercised.

## Rollback

Promote the previous READY production deployment in Vercel (instant rollback). A migration is not rolled back by this; if one shipped, decide on a forward fix. Database restore steps: [BACKUP_RESTORE.md](../backend/BACKUP_RESTORE.md).
