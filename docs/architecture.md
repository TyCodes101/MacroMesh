# MacroMesh architecture

A short map for people and agents. Contracts live in the linked docs; this page only says where things are and how they connect.

## Parts

| Part | Where | Notes |
| --- | --- | --- |
| Web app and API | `app/` (Next.js App Router), `components/` | Today (`app/page.tsx`), logger, history, insights, profile. All server routes are under `app/api/`. |
| Domain logic | `lib/` | Meals, dashboard math, auth, persistence, nutrition. Routes stay thin and call into `lib/`. |
| Native iOS app | `ios/CalorieCompass/` (SwiftUI) | Talks to the production backend (`AppConfig.swift`). Contract notes: `ios/BackendContract.md`. |
| Database | `prisma/schema.prisma`, `prisma/migrations/` | Neon Postgres through the Vercel integration. |
| Scripts and sweeps | `scripts/`, `.github/workflows/` | Catalog sync, food hotfix CLI, replay and adversarial sweeps, production checks. |
| Tests | `tests/` (Vitest + React Testing Library) | Fixtures in `tests/fixtures/`. Nutrition gates are npm scripts in `package.json`. |

## Meal logging path

1. The person types or speaks a meal (web `components/meal-logger-client.tsx`, iOS `LogChatView.swift`), scans a barcode or label, or searches.
2. `app/api/meal-assistant/route.ts` calls `lib/ai/runMealAssistant.ts`. The model names each food and its amount; it does not supply the numbers (see [ADR 0001](decisions/0001-database-first-food-logging.md)).
3. `lib/nutrition/` resolves each food: local verified catalog, then USDA FoodData Central, then configured providers, then a visibly estimated fallback. Rules: [NUTRITION_PIPELINE.md](NUTRITION_PIPELINE.md) and [FOOD_RESOLUTION_PIPELINE.md](FOOD_RESOLUTION_PIPELINE.md). Deeper detail: [food-intelligence/ARCHITECTURE.md](food-intelligence/ARCHITECTURE.md).
4. `lib/nutrition/trust/finalize.ts` runs on every route that returns food. It can only demote a trust label or add a reason, never promote one ([ADR 0002](decisions/0002-trust-labels-from-source-evidence.md)). Production food hotfixes apply after it ([ADR 0004](decisions/0004-production-food-hotfix-table.md)).
5. The person reviews and saves. `app/api/meals/route.ts` creates the meal, `app/api/meals/[mealId]/route.ts` edits it in place, and `lib/dashboard.ts` feeds Today.

## Environments

- Production web and API: Vercel project `calorie-compass`, region `iad1`, deploys from `main`. The iOS app always calls production.
- Preview deployments use a separate preview database and never fall back to the production one ([ADR 0003](decisions/0003-neon-with-isolated-preview-database.md)).
- `npm run build` runs `scripts/prisma-migrate-deploy-if-configured.mjs` first, so a production build applies pending migrations to the production database.
- iOS builds go to TestFlight from `main` only, started by hand ([runbook](runbooks/testflight.md)). A TestFlight upload does not deploy the backend.

## Names that stay

The product is MacroMesh. These keep their legacy names on purpose because shipped clients, stored data or deploys depend on them: the repository and Vercel project, the `calorie-compass-chi.vercel.app` alias (older TestFlight builds still call it; new builds and public links use `macromesh-app.vercel.app`, the same deployment), the bundle ID `com.tycodes.macromate`, the `X-Calorie-Compass-*` request headers, keychain and `calorie-compass.*` storage keys, the guest email domain, and the `calorie-compass-*` agent and skill IDs. The Xcode target and scheme (`CalorieCompass`) and the `CALORIE_COMPASS_BASE_URL` plist key are deferred to one dedicated rename with a TestFlight build.

## Risky areas

- `prisma/migrations/`: a production build applies them to the production database.
- `lib/nutrition/trust/` and `lib/nutrition/`: a mistake here shows a wrong food as trusted.
- `app/api/meals/` and `lib/reusable-meals.ts`: saves and edits; a bug loses or duplicates meals.
- `ios/CalorieCompass/` and `ios/BackendContract.md`: shipped apps call production, so a contract change must stay backward compatible.
- `scripts/` sweeps and `.github/workflows/`: some spend OpenAI or provider quota.

Commands that were run and pass are in the Verify section of `AGENTS.md`. Not verified from a fresh checkout: deploys (Vercel), TestFlight builds (Codemagic) and live-provider sweeps, which need credentials or quota.
