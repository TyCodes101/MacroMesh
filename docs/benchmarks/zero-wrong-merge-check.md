# MacroMesh after the main sync

Measured from 45fbe79 after merging f516b4b via #190. The matrix uses 20,000 inputs and 3,000 edits in each of two offline modes. A response may have multiple flags. Storage uses 20,000 mocked round trips.

| Measure | Merged baseline | Final |
|---|---:|---:|
| Distinct critical route outputs | 219 | 0 |
| 1 · Identity | 3 | 0 |
| 2 · Head word | 3 | 0 |
| 9 · Energy or basis | 6 | 0 |
| 12 · Unit | 6 | 0 |
| 15 · Range | 213 | 0 |
| 16 · Macro agreement | 0 | 0 |
| Missed mutations / 2,487 | 27 | 0 |
| False demotions / 490 | 31 | 4 |
| 29 · save | 807 | 0 |
| 29 · history | 807 | 0 |
| 29 · reuse | 807 | 0 |
| runMealAssistant.ts lines (main 11,638) | 11617 | 11625 |

## Seen panels, not held-out

The same fixtures were already scored in December. Their one post-merge baseline and one final run measure regression, not generalization. See [frozen hashes](zero-wrong-panels.md).

| Panel | Fully correct | Critical | Major | Minor | Asked | Missing | Range |
|---|---|---|---|---|---|---|---|
| A | 41 → 41 | 1 → 1 | 199 → 199 | 24 → 24 | 18 → 18 | 169 → 169 | 47 → 47 |
| B | 1 → 1 | 0 → 0 | 119 → 119 | 13 → 13 | 12 → 12 | 116 → 116 | 68 → 68 |
| C | 75 → 75 | 0 → 0 | 5 → 5 | 0 → 0 | 11 → 11 | 5 → 5 | 0 → 0 |

## Demoted controls

- subway_meatball_marinara_footlong/threeControl — Three native servings exceed 2,500 kcal. The serving stays intact when explicitly requested, with a review warning.
- wendys_baconator/threeControl — Three native servings exceed 2,500 kcal. The serving stays intact when explicitly requested, with a review warning.
- raisingcanes_caniac_combo/threeControl — Three native servings exceed 2,500 kcal. The serving stays intact when explicitly requested, with a review warning.
- fiveguys_cheeseburger/threeControl — Three native servings exceed 2,500 kcal. The serving stays intact when explicitly requested, with a review warning.

## Trust contract and test changes

- Product identity includes the product form, preparation and brand. An exact named product cannot be replaced by a shorter alias. A comma in a weighed name cannot justify ignoring the weight.
- The large-amount oracle requires a matching typed weight, Needs Review and the stated-amount note. Density and unit errors are still checked. A 4/4/9 discrepancy needs independent panel agreement for calories and all three macros. A changed macro is still caught.
- The storage check runs before persistence. Reads and repeats use the saved decision. Legacy records without that decision keep their checks.
- The butter tests preserve the 30 kcal input. A custom or scanned provider tag alone does not prove a serving.
- The banana test has plausible calories but no verifiable matching record or panel.
- The cola test contains no source evidence. The homemade flag still stays on the other dish.
- Household sizes and breakfast recipes are assumptions labeled Estimated. Existing rice and medium fries behavior passed regression tests without food-specific code changes.

## Verification

The baseline had four full-suite failures. Lint, typecheck and corpus passed. The baseline accuracy command timed out in food-feedback. The standalone strict gate failed two tests, including four of 2,000 seeded chat cases.

The final npm test run passed 5,173 tests with two existing skips. The suites used two or five workers and MM_MUTATIONS=pilot to reserve the two full mutation runs for strict checks. Lint, typecheck, build, reliability:nutrition, qa:assistant, qa:corpus and qa:replay passed.

The last local accuracy:gate passed 496 tests before qa:zero-wrong failed on five false demotions, just above 1%. All 2,000 seeded chats passed. After repairing native ounce inference, the targeted recheck replaced the affected catalog rows in the second run by ID and verified the original assertions. The table includes that correction. Neither full gate was run again locally.

Panel A still has one critical result, A198. The matrix and panel scores precede final pizza calibration, fraction precision, stated-note and ounce adjustments. The frozen cases were left unchanged.

All route checks used offline fixtures and mocked storage. No live model, providers, production writes, migrations or device checks.
