# API routes (local rules)

These routes serve both the web app and the shipped iOS app, which always calls production. Treat every response shape as a public contract.

- Start new routes from an existing one: `guardRoute` with a budget from `lib/rate-limit/config.ts`, `parseJsonRequest` plus a zod schema for the body, and the current user from `lib/current-user.ts`. Keep the route thin and put logic in `lib/`.
- Any route that returns food passes it through `lib/nutrition/trust/finalize.ts` (`finalizeFoodItem`, `finalizeMealResponse` or `finalizeSearchResults`) and then the production hotfixes. Never return provider or model results directly.
- Use `getRequestToday` for "today". It reads the `X-Calorie-Compass-Timezone` header so meals land on the person's calendar day. Keep the legacy `X-Calorie-Compass-*` header names.
- Native clients get `mapMealForNative` shapes. iOS drops unknown fields, so add fields rather than renaming or removing them, and check `ios/BackendContract.md` and the Swift decoder before changing a shape.
- Saving is explicit and idempotent: a retried save must not create a second meal, and an edit keeps the meal ID and unrelated foods.
- Tests for a route live in `tests/<name>-route.test.ts` with mocked storage. A mocked route test does not prove a real database write.
