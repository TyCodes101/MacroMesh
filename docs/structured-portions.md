# Portion regression checks

Run `npm run qa:portions` to exercise 1,000 synthetic conversations (1,200 turns) through the meal assistant POST. The same test runs in the default Vitest CI job. Storage is mocked, the AI key is blank, fetch is blocked and the corpus resolver replaces the networked resolver. The test covers what reaches review and the pending state. It does not exercise a production save, provider, model or phone.

## What fails the build

For each turn the checker consumes each expected record exactly once. It checks weight (0.51 g tolerance), calories (2 kcal or 2.5%), and protein, carbs and fat (0.5 g or 4%). Official count-based rows require the exact count, unit, source and Verified label. A missing or extra record, required review, question, unexpected save, unchanged correction or disagreement between visible nutrition and pending state also fails. The panel is deliberately unambiguous. Use separate tests for cases where asking is appropriate.

The fixture is frozen independently of future catalog edits. Its original generated input used seed 794137 with 200 conversations per group and SHA-256 `6bb8095237878dc13d1d4ce81e7e3b505532b743ab2833f78dcc36f2460a45ec` over the compact JSON array. Four expected records were reviewed against the local official menu. They now require the official count-based entry instead of the historical USDA weight estimate.

| Case | Requested | Required row and calories |
| --- | --- | --- |
| restaurant-18 | 1 Big Mac | mcdonalds_big_mac, 590 |
| restaurant-51 | 1 cheeseburger | mcdonalds_cheeseburger, 300 |
| restaurant-129 | 2 Big Macs | mcdonalds_big_mac, 1180 |
| restaurant-167 | 2 cheeseburgers | mcdonalds_cheeseburger, 600 |

## New samples

Generate a separate file with `node scripts/portion-panel.mjs tmp/sample.json 123456`. Pass additional JSON arrays of conversations after the seed to exclude their opening messages. Set MM_FROZEN_INPUT to the new file and MM_FROZEN_OUT to a new output path for one capture with `npm run qa:portions`. Clear both variables afterwards. Compare with `node scripts/grade-portions.mjs tmp/sample.json tmp/results.json`. Preserve the first result and inspect every mismatch before changing the code or fixtures.

New seeds vary wording, foods and portions within the same templates and data. A high score tests parsing and calculation against those records. It cannot establish that every record is correct or predict accuracy on real meals. A different record triggers a mismatch even if it is a better source.
