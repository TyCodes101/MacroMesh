# Diagnose and replay a meal decision

Run `npm run qa:replay` for the offline logging fixtures. The command clears model and USDA credentials in the Vitest workers and blocks real fetch calls. The full Vitest step in Food Intelligence CI also discovers these tests on pull requests to main. No recorded provider cassettes or secrets are needed. The separate live sweeps still require approval.

## Find where the result changed

1. For a preview, correlate the response header `x-macromesh-request-id` with `meal.repair.parse` and `meal.repair.missed_foods` when repair ran. Compare the original and repair provider and match, then check how many missing items were actually added. A skipped repair has no repair log.
2. For a confirmed save or edit, use authorized database access and bind the owner's user ID and the meal ID in that order. Keep the result private. This query reads past servings and food identities, which are personal data.

```sql
SELECT d."createdAt", d.action, d.snapshot
FROM "MealDecision" d
JOIN "Meal" m ON m.id = d."mealId"
WHERE m."userId" = $1 AND m.id = $2
ORDER BY d."createdAt", d.id;
```

3. Compare quantity, unit, grams, scale, calories, provider and record between revisions. Check the review status, modifier resolution, fallback and label together. A null field means evidence was unavailable. These snapshots reflect the submitted items and cannot establish that a provider match was correct. Review flags on older saved items may have come from a stale Trace line. Inspect only the latest complete line.
4. Recreate the failure with synthetic items in `tests/logging-replay.test.ts` or an existing route fixture. Cover both the failure and a nearby case that should stay unchanged. For saved edits also check `tests/saved-meal-correction-flow.test.ts` for meal ID, unchanged toppings, history and dashboard totals. Run the replay command and the relevant gates in AGENTS.md.

## Retention and rollout

Migration `20261213060000_meal_decisions` adds a child table. Each successful create or update in lib/meals.ts writes a snapshot in the same transaction. Rollbacks leave no snapshot. Deleting the meal cascades to its history. Earlier meals acquire history on their next edit. Unsaved turns, favorite templates and historical backfill are outside this table. The new history omits free-form notes and conversation transcripts. Use the normal deployment runbook and obtain approval before merging.
