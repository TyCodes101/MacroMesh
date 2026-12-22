# Food matching progress

Goal: take the 125-case benchmark to 125/125, with a separate holdout to catch overfitting.

## State

- Benchmark: `tests/fixtures/match-benchmark.json`, 125 cases. It replaces the earlier 125-case set behind the recorded 96/125, which is not in this repository or its history. Scores on the two sets can't be compared.
- Holdout: `tests/fixtures/match-holdout.json`, 78 cases. Do not tune against single cases.
- Every expected food carries its USDA record, label or menu source. Allowed calories are 15% either side of the accepted USDA readings, and 5% either side of a published label or menu figure.
- All scores here are offline, with no AI model and no network providers. They measure what people get when OpenAI is down, not normal use. Tyler chose offline-only scoring on 2026-12-21, so normal use has no score yet.
- The causes behind the misses are in [failures.md](failures.md).

## Score it

```bash
MM_MATCH_OUT=tmp/match npx vitest run tests/match-score.test.ts
node scripts/grade-match.mjs tests/fixtures/match-benchmark.json tmp/match/match-benchmark.json --misses
```

`npm test` runs the same check, so CI fails if either score drops below its floor or a new wrong row is shown as trusted.

## Log

Latency is the typical and slowest-5% time for one message through the route, on the cloud container.

| Change | Benchmark | Holdout | Latency | Cost per match |
|---|---|---|---|---|
| Baseline at 79f3f1f | 64/125, 3 wrong rows trusted | 39/78, 0 | 8 / 35 ms | $0 |
| Use the USDA record instead of a flat guess | 76/125, 3 | 40/78, 0 | 7 / 25 ms | $0 |
| Read each food in a list from USDA | 79/125, 3 | 41/78, 0 | 6 / 24 ms | $0 |
| Read a typo when exactly one USDA food comes out of it | 87/125, 3 | 43/78, 0 | 7 / 26 ms | $0 |
| Find foods said in other words and fill in USDA portions | 114/125, 2 | 48/78, 0 | 8 / 26 ms | $0 |
| Ask about unknown foods, unsaid brands and sizes not on file; read chain orders from the menu | 125/125, 0 | 50/78, 0 | 9 / 28 ms | $0 |
| Diet panel (107 fresh meals, first try 83/107, now 96): diet words, unknown dishes, amounts after a container | 125/125, 0 | 51/78, 0 | 9 / 28 ms | $0 |

2026-12-22, offline: benchmark 125/125, holdout 55/78, diets 96/107, 0 wrong rows trusted. Added In-N-Out's published menu and six cereal labels, and plain rows for USDA defaults that add cooking fat.

## Disputed cases, for Tyler to decide

These two can't both pass. Neither has been edited, and the failing one still counts as a miss.

| Case | Text | Expects | Source it uses |
|---|---|---|---|
| H050 | 1 cup black beans (in a meal) | 193 to 261 | USDA 173735, boiled: 227 a cup |
| D018 | 2 cups black beans | 569 to 770 | USDA 2707359, "Black beans, NFS", which adds cooking fat: 335 a cup |

The app now uses the plain reading, labels it Estimated and shows the number with oil in the note. Reasons: nobody said fat, and the pinto, chickpea, lentil and quinoa cases already expect the plain numbers.
