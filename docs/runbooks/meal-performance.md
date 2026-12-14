# Meal quality and runtime

## Offline stress test

From PowerShell, set these process variables for the command only. The usual corpus gate still runs in CI.

~~~powershell
$env:MM_STRESS = '1'
$env:MM_CORPUS_OUT = Join-Path $env:TEMP 'meal-stress.jsonl'
try { npm run qa:corpus } finally { Remove-Item Env:MM_STRESS, Env:MM_CORPUS_OUT }
~~~

The generator joins known, sourced servings into 5,000 distinct conversations absent from the original panel, including 1,251 follow-ups. Each group has 1,000 cases. The five groups cover custom restaurant orders, ordinary restaurant orders, slang, branded foods and measured generic foods. These are new combinations of existing foods, not independent live samples. The grader checks expected items and their calorie ranges. It does not assign new total ranges for composed meals.

| Offline worst turn | Before | After |
|---|---:|---:|
| Confidently wrong | 28 | 0 |
| Right trusted | 17 | 3 |
| Right estimated | 1,010 | 1,039 |
| Estimate off | 2,174 | 2,221 |
| Incomplete | 1,771 | 1,737 |

The zero only covers the most serious grader category. A separate weighed side can now be flagged for review where the old combined bowl had passed an aggregate range. Inspect the JSONL for missing foods, review flags and portions. The adjacent summary reports local handler time excluding network, live providers and device rendering.

## Independent portions after #152

Using the same generator, strict offline resolver and grader on main at 92c5cea and the portion changes:

| Worst turn | #152 | Independent portions |
|---|---:|---:|
| Confidently wrong | 0 | 0 |
| Right trusted | 3 | 0 |
| Right estimated | 1,039 | 3,837 |
| Estimate off | 2,221 | 553 |
| Incomplete | 1,737 | 610 |

All previously in-range cases stayed in range. Three Chipotle orders (restaurant_build 166, 485 and 927) now show an estimated black bean side separately. Among the 1,163 remaining misses, 516 involve brands, 295 restaurants, 221 slang and 131 measured generic foods.

The 83 local references use [USDA SR Legacy, April 2018](https://fdc.nal.usda.gov/download-datasets/) per 100 g. Look up each fdcId at https://fdc.nal.usda.gov/food-details/<fdcId>/nutrients. Calories use kcal, sodium uses mg and other nutrients use grams. The first measure in each grams map is the default unit. Household weights, similar products and assumed preparations are estimates, including a 227 g cup of Greek yogurt. Restaurant formulations may change. The [Double-Double reference](https://www.in-n-out.com/menu/nutrition-info) assumes onion. Do not promote these approximations to verified matches.

## Global portion regression panel

Run `npm run qa:corpus` to include 100 additional fictional profiles from [global-users.json](../../tests/fixtures/global-users.json). Set MM_GLOBAL=1 to isolate these 120 turns and MM_CORPUS_OUT to a local JSONL path to inspect each turn. Each profile starts fresh. Twenty add a food to the review in a follow-up. Locations and eating patterns describe synthetic scenarios and are never provided to the model. The first 25 locations use US state abbreviations. The remaining 75 use country or territory codes. These English prompts test portion handling, not localization or population-level dietary patterns.

Each main and side contains the message text, a food identity pattern and a fixed approximate kcal target. The existing route grader must find both foods separately within 20% of those targets, allowing whole-calorie rounding. Defaults include cooked grains, plain vegetables and edible portions. These are checks for identity and portion errors. They do not certify micronutrient precision, saving or real-world accuracy.

On 8d8ff1e the global panel had 17 in range, 53 incomplete and 30 off. After adding references and adjusting parsing, all 100 are in range as estimates. This panel informed development. Keep it as regression coverage and use fresh meals for independent evaluation.

| Existing offline stress panel | 8d8ff1e | Expanded portions |
|---|---:|---:|
| In range, estimated | 3,981 | 4,561 |
| Incomplete | 529 | 202 |
| Estimate off | 490 | 237 |
| Confidently wrong | 0 | 0 |

All 580 changed cases went from incomplete or off to in range. Remaining misses include 208 restaurant, 198 brand, 28 slang and 5 generic portion cases. The same fixtures and grader ran on both versions. No paid provider or production queries are required.

The expanded portion file adds 55 SR Legacy records to the initial 83. Source ids refer to the USDA archive above. Some SR rows lack sugar or fiber data, which the numeric fallback represents as zero. Assumptions for packaged products use the [Maruchan chicken label](https://maruchan.com/products/ramen/chicken-flavor) and [Canadian White Claw Black Cherry label](https://ca.whiteclaw.com/products/black-cherry/). These are estimates when the product, region or serving is inferred.

## Restaurant and packaged portions after #156

Against 1e03255, the unchanged 5,000-case stress panel went from 4,561 in range, 202 incomplete and 237 off target to 5,000 in range as estimates. Both runs had zero confidently wrong conversations. The 439 improvements include 208 restaurant orders, 198 branded foods, 28 slang cases and five measured servings. Run the PowerShell command above to check all 6,251 turns. The optional stress run now fails on any incomplete or out-of-range outcome.

The separate original 1,000 conversations improved from 194 incomplete and 137 off target to 167 and 98 respectively. The 100 global cases stayed in range. These tests use the offline route with fixed mocks, repeated food combinations and calorie tolerances. They do not establish exact nutrition or accuracy on unseen meals.

See [menu portion sources](../../data/menu-portions.json) for serving descriptions, dates and links. Estimated restaurant references include secondary listings. Flavor comparisons and pack defaults carry an assumption and stay Estimated. A hot tall or venti macchiato scales from the 16 fl oz grande reference, so syrup and milk ratios can differ from the actual recipe.

## Runtime sample

Pipe matching Vercel JSONL windows to the summarizer in a linked project. Never save raw production logs to a fixture. Use the same time bounds for both queries.

~~~powershell
$end = (Get-Date).ToUniversalTime()
$start = $end.AddDays(-1).ToString('o')
$until = $end.ToString('o')
& {
  vercel logs --environment production --json --limit 10000 --since $start --until $until
  vercel logs function-invocations --environment production --json --limit 10000 --since $start --until $until
} | node scripts/meal-runtime.mjs
~~~

The cost estimate uses existing OpenAI usage events for assistant POST requests. Calls without usage events, provider fees and platform costs are excluded. The identified-user average covers only turns with an intent identity. Duration percentiles measure function runtime. Successful meal POSTs may include manual logs and idempotent retries, so the ratio is a workload measure, not an attribution to individual meals. Check limits and missing events before comparing windows.
