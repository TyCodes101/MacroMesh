# Deploy the web app and API

Merging to `main` deploys production on Vercel (project `calorie-compass`, region `iad1`). The iOS app calls production, so a merge changes the app on everyone's phone. **Get Tyler's explicit go before merging anything to `main`.** Approval for one release does not carry over to the next.

## Before merging

1. Confirm the PR's scope: read its HEAD commit and file list, and make sure no unrelated older work is folded in.
2. Check CI on the PR's HEAD commit. Read test counts; a green job with no tests is missing evidence.
3. If `prisma/migrations/` changed, read the migration. `npm run build` applies it to the production database during the deploy (`scripts/prisma-migrate-deploy-if-configured.mjs`). Prefer additive migrations. If Neon is still waking up (Prisma `P1001`), the script tries again for about 20 seconds before it fails the build.
4. For food or logging changes, have the relevant gates from `package.json` passing on the combined change (for example `npm run accuracy:gate`, `npm run reliability:nutrition`, `npm run qa:assistant`).

## After merging

1. Watch the Vercel production deployment reach READY.
2. Check runtime errors for the new deployment (Vercel `get_runtime_errors`, then logs if needed).
3. Check `/api/version` reports the merged commit:
   `node scripts/verify-production-backend.mjs --expected-commit <sha>`
4. Smoke the flow the change touched in production, then report what was and was not exercised.

## Rollback

Promote the previous READY production deployment in Vercel (instant rollback). A migration is not rolled back by this; if one shipped, decide on a forward fix. If the build failed during a migration, or data was damaged, follow [BACKUP_RESTORE.md](../backend/BACKUP_RESTORE.md).

## Turn AI off or cap its spend

- **Kill switch.** Set `AI_DISABLED=1` in Vercel Production and redeploy. No request reaches OpenAI. Meal logging falls back to the database-first parser, food search skips its AI step, and menu scan says it is unavailable. Barcode, label, search and Quick Add keep working. Remove the variable and redeploy to turn AI back on.
- **Hard daily cap.** `OPENAI_DAILY_SPEND_CAP_USD` (default 60, at most 2,000) is the estimated spend per UTC day. Once it is crossed, AI chat and menu scan return the usual "busy" 429 until midnight UTC, and one `openai.daily_spend_cap_reached` error is logged. Calls already in flight still finish, so the real total can run slightly over.
- **Alert.** `OPENAI_DAILY_SPEND_ALERT_USD` (default 20) only logs an alert. `AI_DAILY_REQUEST_BUDGET` (default 10,000) caps request units per day.
- Spend is estimated from token counts and the price table in `lib/observability/openai-usage.ts`. Keep a monthly budget limit in the OpenAI dashboard as the last line of defence.

## Support contact and guest cleanup

- Set `MACROMESH_SUPPORT_EMAIL` to the approved support mailbox in Vercel and as an iOS build setting. The app keeps the existing contact until this is populated. Update the App Store support contact separately.
- `node scripts/prune-empty-guests.mjs` reports a count only. The filter requires at least 90 days of inactivity and preserves profiles with meal history, drafts, weigh-ins, saved meals, connected sign-in or recent native sessions. `--apply` is restricted to disposable local PostgreSQL. There is no scheduled production job or change to production retention.
