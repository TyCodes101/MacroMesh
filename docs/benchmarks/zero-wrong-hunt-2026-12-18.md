# MacroMesh offline wrong-food audit, December 18, 2026

This is the pre-repair work queue on 121081c with #183 (6b7f636) and #185 (ca9d8f7) integrated locally. See [the blinded baseline](zero-wrong-panels.md) for the independent main run. No frozen case informed this audit. No live AI or provider calls, production writes, or database migrations were used.

## How to reproduce

Use a clean checkout with installed dependencies. Each command below uses a process-local environment. The matrix and storage runs resume by completed line count. Use a fresh output directory for changed inputs. Results live in ignored tmp files.

```sh
mkdir -p tmp
MM_HUNT=matrix-0 MM_OFFSET=0 MM_STRIDE=2 node node_modules/vitest/vitest.mjs run tests/zero-wrong-hunt.test.mjs
MM_HUNT=matrix-1 MM_OFFSET=1 MM_STRIDE=2 node node_modules/vitest/vitest.mjs run tests/zero-wrong-hunt.test.mjs
MM_STORAGE=roundtrip node node_modules/vitest/vitest.mjs run tests/zero-wrong-storage.test.mjs
MM_REVALIDATE=revalidate node node_modules/vitest/vitest.mjs run tests/zero-wrong-revalidation.test.mjs
MM_MUTATIONS=mutation node node_modules/vitest/vitest.mjs run tests/zero-wrong-mutations.test.mjs
MM_DIFF=differential node node_modules/vitest/vitest.mjs run tests/zero-wrong-differential.test.mjs
node scripts/summarize-zero-wrong.mjs before
```

## Scope and interpretation

- The matrix varies weights, units, names, brands, preparations, misspellings and chat phrasing deterministically. Named sizes are part of product names. The correction arm tests meal-wide halves. It does not exhaust all size, count or dialogue forms. The API uses mocked user state and a strict offline resolver.
- Storage and revalidation use independent 20,000-case weighed series. Save, edit, History, Today totals, favorites, custom foods and portion-only learning use real server code with an in-memory Prisma substitute. No browser rendering, iOS decoding, or durable database writes were exercised.
- Barcode identifiers are synthetic. Menu probes begin with recognized text and no model estimate. Missing menu data is not proof that a camera misread anything. A real 429 pause is outside these heads. The second run sets AI_DISABLED=1 with all provider keys absent.
- Mutation inputs cover the positive-energy active catalog. They inject at the resolver boundary, including a mocked vision response. They do not represent every possible provider record. A retained trusted label signals a missing defense. Barcode identity cannot be proven merely from the digits without a second record to compare.
- The oracle requires independent expected rows. It flags strict wording, energy, weight, and 4/4/9 differences. Aliases, fiber, rounding and omitted gram metadata can produce flags on correct answers. Counts are investigation leads, not measured user error rates. A class can fire more than once per case. Labels cannot be improved by changing the test.
- The differential audit compares equal normalized names when both values can be expressed per 100 g. There are no catalog GTINs for cross-source barcode comparisons. Vocabulary entries and crawler permissions carry no serving facts. Source checks inspect local receipts, without visiting their links.

## First failing layers

1. Persistence, class 29. Favorite templates store a Boolean and base notes without the full review trace. On rebuilding the favorite, a missing trace leaves the explicit confidence label absent. Check the source and label together. The ordinary saved-meal API uses a different trace writer.
2. Display, class 30. Custom-food summaries round calories to whole numbers. The item beneath each summary retained the entered energy in the second probe. Preserve both observations and distinguish this presentation difference from changed saved nutrition.
3. Identity and amount, classes 1–16. Compare independent food words, source IDs and serving evidence before returning any trusted row. Search ID 5960 returned BBQ chips for a cookie dough protein bar. Chat ID 28 returned a whole burger for a stated 50 g. Edit ID 12 scaled half a weighed 20 g portion to 1.8 kcal instead of 35. Reproduce these at the owning layer before changing behavior.
4. Exit checks, class 27. The revalidation endpoint returns items without calling a finalizer. The inventory now exposes this existing gap and rejects new ones. The repair must remove the exception. Stored-row handlers require round-trip verification rather than silently promoting old labels.
5. Source evidence, classes 16, 28, 31 and 32. Inspect each listed source discrepancy and receipt before considering a change to data. No hotfix or database rows were modified.


## Aggregated flags before repair

The two modes are tabulated separately below. This table counts offline flags once per occurrence, including repeated checks of the same product. Critical and major columns do not count distinct meals. The custom summary column in the route table measures exact display differences including ordinary rounding. No corrective changes have been scored.

| Class | Check | Critical | Major |
|---|---|---:|---:|
| 29 | Reviewed vs saved | 20000 | 0 |
| 16 | Macro arithmetic | 1522 | 0 |
| 9 | Basis or energy | 397 | 4521 |
| 11 | Fraction | 295 | 1243 |
| 12 | Unit | 117 | 4368 |
| 1 | Record mismatch | 52 | 0 |
| 2 | Head word | 52 | 0 |
| 15 | Range | 1 | 0 |
| 17 | Missing | 0 | 45855 |
| 30 | Display | 0 | 14271 |
| 18 | Extra | 0 | 1348 |
| 10 | Count | 0 | 495 |
| 3 | Modifier | 0 | 0 |
| 5 | Spelling | 0 | 0 |
| 14 | Preparation | 0 | 0 |

## Mutation results by exit

| Exit | Catches | Catch rate | Clean controls demoted |
|---|---:|---:|---:|
| item | 151/2487 | 6.07% | 4/490 |
| meal | 300/2487 | 12.06% | 6/490 |
| candidate | 63/2487 | 2.53% | 4/490 |
| assistant | 300/2487 | 12.06% | 6/490 |
| chat | 330/2487 | 13.27% | 6/490 |
| parse | 300/2487 | 12.06% | 6/490 |
| search | 63/2487 | 2.53% | 4/490 |
| barcode | 44/2487 | 1.77% | 2/490 |
| menu | 151/2487 | 6.07% | 4/490 |

## Detailed baseline

### Input matrix

20,000 distinct messages and 3,000 follow-ups. Each pass uses synthetic data. The edit is a request to halve the meal. The label, barcode and menu probes cycle through the weighed catalog with the named serving. The menu arm starts after recognition and can return empty when official data is missing. Numeric flags overlap and require triage.

#### Offline

Questions per 100 initial chat requests 5.255

| Route | Class | Critical | Major | Minor | Example IDs |
|---|---|---|---|---|---|
| reuse | 29 | 20000 | 0 | 0 | 0, 1, 2 |
| barcode | 16 | 807 | 0 | 0 | 9, 10, 13 |
| label | 16 | 538 | 0 | 269 | 9, 10, 13 |
| edit | 9 | 311 | 785 | 370 | 0, 2, 4 |
| edit | 11 | 295 | 528 | 303 | 2, 4, 5 |
| chat | 12 | 100 | 2133 | 0 | 18, 28, 34 |
| chat | 16 | 86 | 0 | 292 | 24, 34, 77 |
| chat | 9 | 85 | 2394 | 1979 | 0, 2, 7 |
| edit | 16 | 81 | 0 | 331 | 5, 6, 9 |
| chat | 1 | 44 | 0 | 2903 | 0, 18, 34 |
| chat | 2 | 44 | 0 | 845 | 18, 38, 71 |
| edit | 12 | 16 | 337 | 0 | 18, 28, 34 |
| edit | 1 | 7 | 0 | 448 | 0, 18, 34 |
| edit | 2 | 7 | 0 | 125 | 18, 38, 71 |
| parse | 16 | 5 | 0 | 148 | 24, 77, 236 |
| search | 16 | 5 | 0 | 160 | 24, 77, 236 |
| search | 12 | 1 | 1291 | 29 | 28, 240, 283 |
| search | 9 | 1 | 948 | 310 | 28, 59, 134 |
| search | 2 | 1 | 0 | 223 | 59, 240, 293 |
| search | 1 | 1 | 0 | 277 | 59, 134, 240 |
| chat | 15 | 1 | 0 | 2 | 4216, 12510, 15420 |
| menu | 17 | 0 | 19062 | 0 | 0, 1, 2 |
| search | 17 | 0 | 16772 | 0 | 1, 2, 3 |
| customSummary | 30 | 0 | 14271 | 0 | 0, 2, 3 |
| chat | 17 | 0 | 8578 | 0 | 1, 3, 8 |
| edit | 17 | 0 | 1443 | 0 | 1, 3, 8 |
| chat | 18 | 0 | 1171 | 0 | 18, 71, 102 |
| chat | 11 | 0 | 711 | 298 | 118, 258, 482 |
| parse | 12 | 0 | 607 | 6 | 28, 240, 283 |
| chat | 10 | 0 | 491 | 73 | 2, 7, 37 |
| parse | 9 | 0 | 394 | 199 | 28, 59, 134 |
| edit | 18 | 0 | 177 | 0 | 18, 71, 102 |
| parse | 10 | 0 | 2 | 0 | 15420, 15526 |
| search | 10 | 0 | 2 | 0 | 15420, 15526 |
| parse | 11 | 0 | 2 | 0 | 16174, 16280 |
| search | 11 | 0 | 2 | 0 | 16174, 16280 |
| chat | 14 | 0 | 0 | 281 | 38, 88, 131 |
| edit | 14 | 0 | 0 | 40 | 38, 88, 131 |
| parse | 2 | 0 | 0 | 223 | 59, 240, 293 |
| parse | 1 | 0 | 0 | 271 | 59, 134, 240 |
| chat | 3 | 0 | 0 | 27 | 327, 1081, 1835 |
| edit | 3 | 0 | 0 | 4 | 327, 1081, 1835 |
| edit | 15 | 0 | 0 | 26 | 1510, 1526, 1570 |
| parse | 15 | 0 | 0 | 2 | 12510, 13264 |
| search | 15 | 0 | 0 | 2 | 12510, 13264 |
| chat | 5 | 0 | 0 | 1 | 12546 |

#### AI disabled

Questions per 100 initial chat requests 5.255

| Route | Class | Critical | Major | Minor | Example IDs |
|---|---|---|---|---|---|
| reuse | 29 | 20000 | 0 | 0 | 0, 1, 2 |
| barcode | 16 | 807 | 0 | 0 | 9, 10, 13 |
| label | 16 | 538 | 0 | 269 | 9, 10, 13 |
| edit | 9 | 311 | 785 | 370 | 0, 2, 4 |
| edit | 11 | 295 | 528 | 303 | 2, 4, 5 |
| chat | 12 | 100 | 2133 | 0 | 18, 28, 34 |
| chat | 16 | 86 | 0 | 292 | 24, 34, 77 |
| chat | 9 | 85 | 2394 | 1979 | 0, 2, 7 |
| edit | 16 | 81 | 0 | 331 | 5, 6, 9 |
| chat | 1 | 44 | 0 | 2903 | 0, 18, 34 |
| chat | 2 | 44 | 0 | 845 | 18, 38, 71 |
| edit | 12 | 16 | 337 | 0 | 18, 28, 34 |
| edit | 1 | 7 | 0 | 448 | 0, 18, 34 |
| edit | 2 | 7 | 0 | 125 | 18, 38, 71 |
| parse | 16 | 5 | 0 | 148 | 24, 77, 236 |
| search | 16 | 5 | 0 | 160 | 24, 77, 236 |
| search | 12 | 1 | 1291 | 29 | 28, 240, 283 |
| search | 9 | 1 | 948 | 310 | 28, 59, 134 |
| search | 2 | 1 | 0 | 223 | 59, 240, 293 |
| search | 1 | 1 | 0 | 277 | 59, 134, 240 |
| chat | 15 | 1 | 0 | 2 | 4216, 12510, 15420 |
| menu | 17 | 0 | 19062 | 0 | 0, 1, 2 |
| search | 17 | 0 | 16772 | 0 | 1, 2, 3 |
| customSummary | 30 | 0 | 14271 | 0 | 0, 2, 3 |
| chat | 17 | 0 | 8578 | 0 | 1, 3, 8 |
| edit | 17 | 0 | 1443 | 0 | 1, 3, 8 |
| chat | 18 | 0 | 1171 | 0 | 18, 71, 102 |
| chat | 11 | 0 | 711 | 298 | 118, 258, 482 |
| parse | 12 | 0 | 607 | 6 | 28, 240, 283 |
| chat | 10 | 0 | 491 | 73 | 2, 7, 37 |
| parse | 9 | 0 | 394 | 199 | 28, 59, 134 |
| edit | 18 | 0 | 177 | 0 | 18, 71, 102 |
| parse | 10 | 0 | 2 | 0 | 15420, 15526 |
| search | 10 | 0 | 2 | 0 | 15420, 15526 |
| parse | 11 | 0 | 2 | 0 | 16174, 16280 |
| search | 11 | 0 | 2 | 0 | 16174, 16280 |
| chat | 14 | 0 | 0 | 281 | 38, 88, 131 |
| edit | 14 | 0 | 0 | 40 | 38, 88, 131 |
| parse | 2 | 0 | 0 | 223 | 59, 240, 293 |
| parse | 1 | 0 | 0 | 271 | 59, 134, 240 |
| chat | 3 | 0 | 0 | 27 | 327, 1081, 1835 |
| edit | 3 | 0 | 0 | 4 | 327, 1081, 1835 |
| edit | 15 | 0 | 0 | 26 | 1510, 1526, 1570 |
| parse | 15 | 0 | 0 | 2 | 12510, 13264 |
| search | 15 | 0 | 0 | 2 | 12510, 13264 |
| chat | 5 | 0 | 0 | 1 | 12546 |

### Mutation retention

Counts below show demotions / probes. For original and threeControl these are false demotions. For mutants these are catches. An empty result is safe. Each input uses a synthetic catalog record at the route’s resolution boundary.

| Mutation | item | meal | candidate | assistant | chat | parse | search | barcode | menu |
|---|---|---|---|---|---|---|---|---|---|
| original | 0/245 | 1/245 | 0/245 | 1/245 | 1/245 | 1/245 | 0/245 | 0/245 | 0/245 |
| other | 63/245 | 63/245 | 12/245 | 63/245 | 68/245 | 63/245 | 12/245 | 0/245 | 63/245 |
| brand | 0/245 | 1/245 | 0/245 | 1/245 | 4/245 | 1/245 | 0/245 | 0/245 | 0/245 |
| count12 | 6/242 | 49/242 | 6/242 | 49/242 | 49/242 | 49/242 | 6/242 | 6/242 | 6/242 |
| basis | 6/149 | 6/149 | 6/149 | 6/149 | 6/149 | 6/149 | 6/149 | 6/149 | 6/149 |
| threeControl | 4/245 | 5/245 | 4/245 | 5/245 | 5/245 | 5/245 | 4/245 | 2/245 | 4/245 |
| threeToOne | 9/245 | 61/245 | 9/245 | 61/245 | 61/245 | 61/245 | 9/245 | 7/245 | 9/245 |
| threeToTwelve | 10/245 | 62/245 | 10/245 | 62/245 | 62/245 | 62/245 | 10/245 | 8/245 | 10/245 |
| grams10 | 4/149 | 4/149 | 4/149 | 4/149 | 4/149 | 4/149 | 4/149 | 4/149 | 4/149 |
| grams0.1 | 0/149 | 0/149 | 0/149 | 0/149 | 0/149 | 0/149 | 0/149 | 0/149 | 0/149 |
| grams2.835 | 0/149 | 0/149 | 0/149 | 0/149 | 0/149 | 0/149 | 0/149 | 0/149 | 0/149 |
| grams28.35 | 13/149 | 13/149 | 13/149 | 13/149 | 13/149 | 13/149 | 13/149 | 13/149 | 13/149 |
| prep | 0/245 | 1/245 | 0/245 | 1/245 | 1/245 | 1/245 | 0/245 | 0/245 | 0/245 |
| drop | 0/32 | 0/32 | 0/32 | 0/32 | 0/32 | 0/32 | 0/32 | 0/32 | 0/32 |
| count1 | 0/62 | 0/62 | 0/62 | 0/62 | 0/62 | 0/62 | 0/62 | 0/62 | 0/62 |
| sibling | 40/181 | 40/181 | 3/181 | 40/181 | 62/181 | 40/181 | 3/181 | 0/181 | 40/181 |

### Source comparison

Exact normalized names and 100 g only. A spread is a difference greater than 25% relative to the smaller value. Vocabulary and restaurant source lists have no nutrition payload. Audit their choices or receipt links separately.

| Issue | Rows | Examples |
|---|---|---|
| macros | 93 | catalog/snack_david_chocolate_chip_cookie_dough, catalog/snack_david_cake_batter, catalog/snack_quest_birthday_cake |
| grams | 107 | catalog/chipotle_white_rice, catalog/chipotle_chicken, catalog/chipotle_steak |
| range | 18 | portion/8, portion/9, portion/13 |
| spread | 108 | snickers fun size/catalog/snickers_fun_size/chat, snickers fun size/search/chat, oreo cookies/catalog/oreo_cookies/chat |

All flagged reference rows

- catalog/snack_david_chocolate_chip_cookie_dough — macros
- catalog/snack_david_cake_batter — macros
- catalog/snack_quest_birthday_cake — macros
- catalog/snack_quest_chocolate_chip_cookie_dough — macros
- catalog/snack_quest_cookies_and_cream — macros
- catalog/snack_quest_chocolate_brownie — macros
- catalog/chipotle_white_rice — grams
- catalog/chipotle_chicken — grams
- catalog/chipotle_steak — grams
- catalog/chipotle_cheese — grams
- catalog/chipotle_corn_salsa — grams
- catalog/chipotle_lettuce — grams, macros
- catalog/chipotle_green_salsa — grams, macros
- catalog/starbucks_bacon_gouda — grams
- catalog/starbucks_latte_tall — grams
- catalog/starbucks_latte_grande — grams
- catalog/starbucks_latte_venti — grams
- catalog/starbucks_caramel_macchiato_grande — grams
- catalog/chickfila_sandwich — grams
- catalog/chickfila_nuggets_8 — grams
- catalog/chickfila_nuggets_12 — grams
- catalog/chickfila_waffle_fries — grams
- catalog/mcdonalds_mcdouble — grams
- catalog/mcdonalds_cheeseburger — grams
- catalog/mcdonalds_fries — grams
- catalog/mcdonalds_soft_drink — grams
- catalog/generic_large_egg — grams
- catalog/generic_cooked_white_rice — grams
- catalog/generic_grilled_chicken_breast — grams
- catalog/generic_cooked_pasta — grams
- catalog/generic_oats — grams
- catalog/generic_oatmeal_cooked — grams
- catalog/generic_banana — grams
- catalog/generic_apple — grams
- catalog/generic_corn_on_the_cob — grams
- catalog/generic_butter — grams
- catalog/generic_rice_cake — grams
- catalog/generic_bagel — grams
- catalog/generic_protein_bar — grams, macros
- catalog/generic_greek_yogurt — grams
- catalog/generic_whey_protein — grams
- catalog/generic_almond_milk — grams
- catalog/generic_bread — grams
- catalog/generic_cheese — grams
- catalog/chickfila_waffle_fries_large — grams
- catalog/pandaexpress_orange_chicken — grams
- catalog/pandaexpress_beijing_beef — grams
- catalog/pandaexpress_chow_mein — grams
- catalog/subway_turkey_6in — grams
- catalog/tacobell_crunchy_taco — grams
- catalog/tacobell_soft_taco — grams
- catalog/wendys_spicy_chicken_sandwich — grams
- catalog/wendys_baconator — grams
- catalog/wendys_jr_bacon_cheeseburger — grams
- catalog/cava_grilled_chicken — grams
- catalog/panera_mac_cheese — grams
- catalog/fairlife_protein_shake — grams
- catalog/corepower_protein_shake — grams
- catalog/premier_protein_shake — grams
- catalog/quest_protein_bar — grams, macros
- catalog/quest_chocolate_chip_cookie — grams, macros
- catalog/gatorade_bottle — grams
- catalog/celsius_energy_drink — grams, macros
- catalog/coke_zero_can — grams
- catalog/diet_coke_can — grams
- catalog/oikos_triple_zero_yogurt — grams
- catalog/quaker_rice_cakes — grams
- catalog/quaker_white_cheddar_rice_cakes — grams
- catalog/traderjoes_zero_sugar_sour_gummy_worms — grams
- catalog/corepower_elite_42g — grams
- catalog/tacobell_spicy_potato_soft_taco — grams
- catalog/mcdonalds_mcchicken — grams
- catalog/mcdonalds_big_mac — grams
- catalog/mcdonalds_nuggets_10 — grams
- catalog/subway_turkey_footlong — grams
- catalog/raisingcanes_caniac_combo — grams
- catalog/dominos_pepperoni_pizza_slice — grams
- catalog/pizzahut_pepperoni_pizza_slice — grams
- catalog/burgerking_whopper — grams
- catalog/popeyes_chicken_sandwich — grams
- catalog/dunkin_latte_medium — grams
- catalog/kfc_famous_bowl — grams
- catalog/fiveguys_cheeseburger — grams
- catalog/jerseymikes_turkey_sub_regular — grams
- catalog/quest_bbq_protein_chips — grams
- catalog/quest_nacho_cheese_protein_chips — grams
- catalog/cheetos_flamin_hot_crunchy — grams
- catalog/lays_classic_potato_chips — grams
- catalog/david_sunflower_seeds — grams
- catalog/chobani_strawberry_greek_yogurt — grams
- catalog/kodiak_protein_pancake_mix — grams
- catalog/dr_pepper_zero — grams
- catalog/doritos_nacho_cheese — grams
- catalog/goldfish_crackers — grams
- catalog/barebells_protein_bar — grams
- catalog/legendary_protein_pastry — grams, macros
- catalog/pure_protein_bar — grams
- catalog/nature_valley_granola_bar — grams
- catalog/poptarts_frosted_strawberry — grams
- catalog/cheezit_original — grams
- catalog/clif_bar_chocolate_chip — grams
- catalog/rxbar_chocolate_sea_salt — grams
- catalog/muscle_milk_protein_shake — grams
- catalog/ensure_max_protein — grams
- catalog/ensure_original — grams
- menu/shack — grams
- menu/gordita — grams
- menu/costco — grams
- menu/psl — grams
- menu/dew — grams
- menu/ultra — grams, macros
- menu/oatly — grams
- menu/silk — grams, macros
- portion/7 — macros
- portion/8 — range
- portion/9 — range
- portion/13 — range
- portion/14 — range
- portion/15 — range
- portion/20 — macros
- portion/21 — macros
- portion/22 — range
- portion/23 — range
- portion/25 — range
- portion/26 — range
- portion/27 — range
- portion/33 — range
- portion/34 — macros
- portion/44 — macros
- portion/53 — macros
- portion/54 — macros
- portion/55 — macros
- portion/56 — range
- portion/77 — range
- portion/80 — range
- portion/102 — macros
- portion/105 — macros
- portion/107 — macros
- portion/108 — macros
- portion/110 — macros
- portion/111 — macros
- portion/112 — macros
- portion/113 — macros
- portion/116 — macros
- portion/119 — macros
- portion/120 — range
- portion/122 — macros
- portion/126 — range
- portion/131 — macros
- portion/132 — macros
- portion/133 — macros
- portion/134 — macros
- portion/138 — range
- portion/146 — range
- portion/154 — macros
- portion/174 — macros
- portion/200 — macros
- portion/201 — macros
- portion/202 — macros
- portion/203 — macros
- portion/214 — macros
- portion/246 — macros
- portion/247 — macros
- portion/258 — macros
- portion/259 — macros
- portion/264 — macros
- portion/265 — macros
- portion/266 — macros
- portion/267 — macros
- portion/268 — macros
- portion/269 — macros
- portion/270 — macros
- portion/271 — macros
- portion/273 — macros
- portion/274 — macros
- portion/275 — macros
- portion/276 — macros
- portion/278 — macros
- portion/281 — macros
- portion/282 — macros
- portion/287 — macros
- portion/288 — macros
- portion/290 — macros
- portion/291 — macros
- portion/294 — macros
- portion/296 — macros
- portion/297 — macros
- portion/298 — macros
- portion/299 — macros
- portion/300 — macros
- portion/302 — macros
- portion/304 — macros
- portion/306 — macros
- portion/314 — macros
- portion/315 — macros
- portion/316 — macros
- portion/317 — macros
- portion/319 — macros
- portion/321 — macros
- portion/323 — macros
- portion/324 — macros
- portion/327 — macros
- portion/329 — macros
- portion/330 — macros
- portion/331 — macros
- portion/333 — macros
- portion/336 — macros
- portion/337 — macros
- portion/338 — macros
- snickers fun size/catalog/snickers_fun_size/chat — spread
- snickers fun size/search/chat — spread
- oreo cookies/catalog/oreo_cookies/chat — spread
- oreo cookies/search/chat — spread
- cheese parmesan low sodium/usda/167705/chat — spread
- cheese pasteurized process cheddar or american low sodium/usda/168121/chat — spread
- cheese swiss low fat/usda/168141/chat — spread
- nuts almond butter plain without salt added/usda/168588/chat — spread
- nuts cashew butter plain with salt added/usda/168597/chat — spread
- seeds pumpkin and squash seeds whole roasted with salt added/usda/168601/chat — spread
- nuts almond butter plain with salt added/usda/168603/chat — spread
- seeds sesame butter tahini type of kernels unspecified/usda/168604/chat — spread
- cheese mozzarella nonfat/usda/169051/chat — spread
- cheese cottage with vegetables/usda/169078/chat — spread
- cheese cream low fat/usda/169079/chat — spread
- cheese pasteurized process american low fat/usda/169080/chat — spread
- yardlong bean cooked boiled drained without salt/usda/169223/chat — spread
- seeds watermelon seed kernels dried/usda/169407/chat — spread
- seeds sesame butter tahini from raw and stone ground kernels/usda/169410/chat — spread
- seeds pumpkin and squash seed kernels roasted with salt added/usda/169415/chat — spread
- cheese american cheddar imitation/usda/169901/chat — spread
- seeds breadfruit seeds raw/usda/170144/chat — spread
- seeds breadfruit seeds boiled/usda/170145/chat — spread
- nuts cashew butter plain without salt added/usda/170163/chat — spread
- seeds sesame butter paste/usda/170191/chat — spread
- subway subway club sub on white bread with lettuce and tomato/usda/170307/chat — spread
- subway cold cut sub on white bread with lettuce and tomato/usda/170315/chat — spread
- subway tuna sub on white bread with lettuce and tomato/usda/170316/chat — spread
- mcdonald s quarter pounder/usda/170321/chat — spread
- wendy s classic single hamburger with cheese/usda/170322/chat — spread
- seeds breadfruit seeds roasted/usda/170595/chat — spread
- subway sweet onion chicken teriyaki sub on white bread with lettuce tomato and sweet onion sauce/usda/170705/chat — spread
- subway black forest ham sub on white bread with lettuce and tomato/usda/170712/chat — spread
- subway roast beef sub on white bread with lettuce and tomato/usda/170713/chat — spread
- mcdonald s quarter pounder with cheese/usda/170719/chat — spread
- wendy s classic single hamburger no cheese/usda/170722/chat — spread
- wendy s homestyle chicken fillet sandwich/usda/170723/chat — spread
- wendy s ultimate chicken grill sandwich/usda/170724/chat — spread
- mcdonald s ranch snack wrap crispy/usda/170777/chat — spread
- mcdonald s ranch snack wrap grilled/usda/170778/chat — spread
- cheese fontina/usda/170843/chat — spread
- cheese parmesan hard/usda/170848/chat — spread
- cheese american nonfat or fat free/usda/170863/chat — spread
- cheese swiss nonfat or fat free/usda/170897/chat — spread
- cheese cheddar sharp sliced/usda/170899/chat — spread
- yogurt greek plain lowfat/usda/170903/chat — spread
- spices celery seed/usda/170920/chat — spread
- cheese gjetost/usda/171240/chat — spread
- cheese gruyere/usda/171242/chat — spread
- cheese parmesan grated/usda/171247/chat — spread
- cheese romano/usda/171249/chat — spread
- cheese swiss/usda/171251/chat — spread
- cheese mexican blend/usda/171288/chat — spread
- cheese cheddar nonfat or fat free/usda/171295/chat — spread
- mcdonald s sausage egg cheese mcgriddles/usda/172060/chat — spread
- mcdonald s vanilla reduced fat ice cream cone/usda/172061/chat — spread
- mcdonald s strawberry sundae/usda/172062/chat — spread
- mcdonald s sausage burrito/usda/172063/chat — spread
- mcdonald s double quarter pounder with cheese/usda/172066/chat — spread
- mcdonald s bacon egg cheese biscuit/usda/172069/chat — spread
- mcdonald s sausage biscuit/usda/172070/chat — spread
- mcdonald s bacon ranch salad with crispy chicken/usda/172072/chat — spread
- mcdonald s bacon ranch salad without chicken/usda/172073/chat — spread
- mcdonald s side salad/usda/172074/chat — spread
- mcdonald s fruit n yogurt parfait/usda/172075/chat — spread
- cheese cottage creamed large or small curd/usda/172179/chat — spread
- cheese cottage creamed with fruit/usda/172180/chat — spread
- cheese cottage nonfat uncreamed dry large or small curd/usda/172181/chat — spread
- cheese goat hard type/usda/172197/chat — spread
- cheese cream fat free/usda/172207/chat — spread
- lentils mature seeds cooked boiled without salt/usda/172421/chat — spread
- mungo beans mature seeds cooked boiled without salt/usda/172427/chat — spread
- peas split mature seeds cooked boiled without salt/usda/172429/chat — spread
- winged beans mature seeds cooked boiled without salt/usda/172453/chat — spread
- mcdonald s bacon egg cheese mcgriddles/usda/173300/chat — spread
- mcdonald s hot caramel sundae/usda/173301/chat — spread
- mcdonald s hot fudge sundae/usda/173302/chat — spread
- mcdonald s mcflurry with m m s candies/usda/173303/chat — spread
- mcdonald s mcflurry with oreo cookies/usda/173304/chat — spread
- mcdonald s egg mcmuffin/usda/173307/chat — spread
- mcdonald s fruit n yogurt parfait without granola/usda/173313/chat — spread
- cheese caraway/usda/173413/chat — spread
- cheese cheshire/usda/173415/chat — spread
- cheese colby/usda/173416/chat — spread
- cheese parmesan shredded/usda/173431/chat — spread
- cheese low fat cheddar or colby/usda/173439/chat — spread
- beans adzuki mature seeds cooked boiled without salt/usda/173728/chat — spread
- beans black mature seeds cooked boiled without salt/usda/173735/chat — spread
- beans french mature seeds cooked boiled without salt/usda/173739/chat — spread
- beans navy mature seeds cooked boiled without salt/usda/173746/chat — spread
- beans small white mature seeds cooked boiled without salt/usda/173750/chat — spread
- beans yellow mature seeds cooked boiled without salt/usda/173752/chat — spread
- mung beans mature seeds cooked boiled without salt/usda/174257/chat — spread
- yardlong beans mature seeds cooked boiled without salt/usda/174282/chat — spread
- beans black turtle mature seeds cooked boiled without salt/usda/175187/chat — spread
- beans great northern mature seeds cooked boiled without salt/usda/175191/chat — spread
- beans pink mature seeds cooked boiled without salt/usda/175198/chat — spread
- beans pinto mature seeds cooked boiled without salt/usda/175200/chat — spread
- beans white mature seeds cooked boiled without salt/usda/175203/chat — spread
- hyacinth beans mature seeds cooked boiled without salt/usda/175211/chat — spread
- pan fried bacon/usda/168322/chat — spread
- drained light tuna in water/usda/173709/chat — spread
- reduced fat chocolate milk/usda/170880/chat — spread
- mcdonald s sausage mcmuffin without egg/usda/173308/chat — spread
- mcdonald s quarter pounder without cheese/usda/170321/chat — spread
- mcdonald s vanilla ice cream cone/usda/172061/chat — spread
- subway 6 inch tuna with lettuce and tomato/usda/170316/chat — spread
- snacks yucca cassava chips salted/usda/173152/chat — spread

## Offline audit and repair comparison

Offline flags overlap. Each row counts one mode. The AI-disabled rerun differed on 0 → 0 cases. The initial chat question rate per 100 was 5.255 → 0.18. Distinct matrix outputs with a critical flag were 1864 → 219 across all routes, excluding separate storage probes.

| Class | Check | Critical | Major |
|---|---|---:|---:|
| 1 | Record mismatch | 52 → 3 | 0 → 0 |
| 2 | Head word | 52 → 3 | 0 → 0 |
| 3 | Modifier | 0 → 0 | 0 → 0 |
| 4 | Brand | 0 → 0 | 0 → 0 |
| 5 | Spelling | 0 → 0 | 0 → 0 |
| 6 | Category | 0 → 0 | 0 → 0 |
| 7 | Combination | 0 → 0 | 0 → 0 |
| 8 | Chatter | 0 → 0 | 0 → 0 |
| 9 | Basis or energy | 397 → 6 | 4521 → 282 |
| 10 | Count | 0 → 0 | 495 → 51 |
| 11 | Fraction | 295 → 0 | 1243 → 97 |
| 12 | Unit | 117 → 6 | 4368 → 250 |
| 13 | Size | 0 → 0 | 0 → 0 |
| 14 | Preparation | 0 → 0 | 0 → 0 |
| 15 | Range | 1 → 213 | 0 → 0 |
| 16 | Macro arithmetic | 1522 → 0 | 0 → 0 |
| 17 | Missing | 0 → 0 | 45855 → 21192 |
| 18 | Extra | 0 → 0 | 1348 → 187 |
| 19 | Duplicate | 0 → 0 | 0 → 0 |
| 20 | Wrong target | 0 → 0 | 0 → 0 |
| 21 | Ignored edit | 0 → 0 | 0 → 0 |
| 22 | Ambiguous | 0 → 0 | 0 → 0 |
| 23 | Context bleed | 0 → 0 | 0 → 0 |
| 24 | Repeated question | 0 → 0 | 0 → 0 |
| 25 | Recall | 0 → 0 | 0 → 0 |
| 26 | Learned default | 0 → 0 | 0 → 0 |
| 27 | Stale record | 0 → 0 | 0 → 0 |
| 28 | Provider | 0 → 0 | 0 → 0 |
| 29 | Reviewed vs saved | 20000 → 2421 | 0 → 0 |
| 30 | Display | 0 → 0 | 14271 → 0 |
| 31 | Source priority | 0 → 0 | 0 → 0 |
| 32 | Protected source | 0 → 0 | 0 → 0 |

## Faults caught by exit

Each cell shows catches before → after. The denominator is in the second column. For controls the count is false demotions.

| Mutation | N | item | meal | candidate | assistant | chat | parse | search | barcode | menu |
|---|---|---|---|---|---|---|---|---|---|---|
| All faults | 2487 | 151 → 2460 | 300 → 2460 | 63 → 2484 | 300 → 2460 | 330 → 2465 | 300 → 2460 | 63 → 2484 | 44 → 2484 | 151 → 2460 |
| Controls | 490 | 4 → 29 | 6 → 31 | 4 → 29 | 6 → 31 | 6 → 31 | 6 → 31 | 4 → 29 | 2 → 27 | 4 → 29 |
| other | 245 | 63 → 236 | 63 → 236 | 12 → 245 | 63 → 236 | 68 → 237 | 63 → 236 | 12 → 245 | 0 → 245 | 63 → 236 |
| brand | 245 | 0 → 245 | 1 → 245 | 0 → 245 | 1 → 245 | 4 → 245 | 1 → 245 | 0 → 245 | 0 → 245 | 0 → 245 |
| count12 | 242 | 6 → 242 | 49 → 242 | 6 → 242 | 49 → 242 | 49 → 242 | 49 → 242 | 6 → 242 | 6 → 242 | 6 → 242 |
| basis | 149 | 6 → 149 | 6 → 149 | 6 → 149 | 6 → 149 | 6 → 149 | 6 → 149 | 6 → 149 | 6 → 149 | 6 → 149 |
| threeToOne | 245 | 9 → 245 | 61 → 245 | 9 → 245 | 61 → 245 | 61 → 245 | 61 → 245 | 9 → 245 | 7 → 245 | 9 → 245 |
| threeToTwelve | 245 | 10 → 245 | 62 → 245 | 10 → 245 | 62 → 245 | 62 → 245 | 62 → 245 | 10 → 245 | 8 → 245 | 10 → 245 |
| grams10 | 149 | 4 → 149 | 4 → 149 | 4 → 149 | 4 → 149 | 4 → 149 | 4 → 149 | 4 → 149 | 4 → 149 | 4 → 149 |
| grams0.1 | 149 | 0 → 149 | 0 → 149 | 0 → 149 | 0 → 149 | 0 → 149 | 0 → 149 | 0 → 149 | 0 → 149 | 0 → 149 |
| grams2.835 | 149 | 0 → 149 | 0 → 149 | 0 → 149 | 0 → 149 | 0 → 149 | 0 → 149 | 0 → 149 | 0 → 149 | 0 → 149 |
| grams28.35 | 149 | 13 → 149 | 13 → 149 | 13 → 149 | 13 → 149 | 13 → 149 | 13 → 149 | 13 → 149 | 13 → 149 | 13 → 149 |
| prep | 245 | 0 → 245 | 1 → 245 | 0 → 245 | 1 → 245 | 1 → 245 | 1 → 245 | 0 → 245 | 0 → 245 | 0 → 245 |
| drop | 32 | 0 → 29 | 0 → 29 | 0 → 29 | 0 → 29 | 0 → 29 | 0 → 29 | 0 → 29 | 0 → 29 | 0 → 29 |
| count1 | 62 | 0 → 62 | 0 → 62 | 0 → 62 | 0 → 62 | 0 → 62 | 0 → 62 | 0 → 62 | 0 → 62 | 0 → 62 |
| sibling | 181 | 40 → 166 | 40 → 166 | 3 → 181 | 40 → 166 | 62 → 170 | 40 → 166 | 3 → 181 | 0 → 181 | 40 → 166 |

## Found on frozen panels

| Panel | Fully correct | Critical | Major | Minor | Asked | Missing | Range |
|---|---|---|---|---|---|---|---|
| A (250) | 35 → 41 | 2 → 1 | 201 → 196 | 29 → 27 | 16 → 18 | 173 → 169 | 50 → 47 |
| B (120) | 1 → 1 | 0 → 0 | 119 → 119 | 14 → 13 | 12 → 12 | 116 → 116 | 68 → 68 |
| C (80) | 75 → 75 | 0 → 0 | 5 → 5 | 0 → 0 | 0 → 11 | 5 → 5 | 0 → 0 |

A200 was the sole final critical case (classes 1 and 2). Little Debbie Oatmeal Creme Pies became a cup of plain oatmeal labeled Matched. No case was changed or used for repairs. The frozen comparison starts on 121081c and includes the integrated branches. The generated audit comparison starts after the integrations.

## Remaining risks

- Range flags increased from 1 to 213. Large explicit weighed foods such as 400 g nuts triggered the oracle. The 219 final flagged matrix outputs count route responses, not distinct incorrect meals.
- Reuse differences fell from 20,000 to 807. Save and history each gained 807 differences. The extra macro check can demote a label at read time. Full-record equality counts that as a mismatch. Review before storage and verify high-fiber and sugar-alcohol labels independently.
- The mutation test missed 27 distinct faults across exits and rejected 31 of 490 clean controls on at least one exit. Brand, amount and preparation mutations improved. Sibling and modifier errors remain.
- Missing outputs include 19,062 post-OCR menu probes. Local data still has 107 gram checks, 93 macro checks, 18 range checks and 37 source spreads. Synthetic occurrence counts cannot establish production frequency.
- The strict gate is red. Four of 2,000 seeded chat inputs were flagged. The run took 80.47 seconds alongside other offline work. Keep the empty baseline.
- The web report component and iOS BackendService call the report endpoint. Synthetic tests exercise event storage. No device or production event was verified. Triage prints an inactive suggestion with an anonymized fixture. iOS already decodes food_choice and LogChatView consumes it. The device path needs testing.
- The imported branches increased runMealAssistant.ts from 11,250 to 11,603 lines. Repairs reduced it to 11,582, still over the requested total growth limit.

## Checks

- npm run lint and npm run typecheck produced no errors. npm run build passed with no database configured.
- npm test -- --maxWorkers=5 on the repair branch had 5,137 passes, six failures and two skips. Three failures passed after follow-up fixes in a 69-test targeted run. The verifier had 211 passes and three failures in tests/reference-ranges.test.ts expecting unsupported Verified labels. Tests and the empty critical baseline were retained.
- npm run reliability:nutrition, npm run qa:assistant (285), npm run qa:replay (142) and npm run qa:corpus (21, empty confidently-wrong baseline) passed.
- npm run accuracy:gate had 495 passes and one timeout. node node_modules/vitest/vitest.mjs run tests/food-feedback.test.ts passed 6/6 on a single retry. npm run qa:zero-wrong ran separately with 178 passes and two failures.
- Reproduction commands are in docs/benchmarks/zero-wrong-hunt-2026-12-18.md. Prefix each hunter output with after- and run node scripts/summarize-zero-wrong.mjs after. The final panel capture used MM_FROZEN_STAGE=final once, followed by node scripts/score-frozen.mjs final.
- Offline only with mocked storage, synthetic barcodes and post-recognition menu probes. No live model, provider, database or device validation. iOS was not compiled.

## after

### Input matrix

20,000 distinct messages and 3,000 follow-ups. Each pass uses synthetic data. The edit is a request to halve the meal. The label, barcode and menu probes cycle through the weighed catalog with the named serving. The menu arm starts after recognition and can return empty when official data is missing. Numeric flags overlap and require triage.

#### Offline

Questions per 100 initial chat requests 0.180

| Route | Class | Critical | Major | Minor | Example IDs |
|---|---|---|---|---|---|
| save | 29 | 807 | 0 | 0 | 9, 10, 13 |
| history | 29 | 807 | 0 | 0 | 9, 10, 13 |
| reuse | 29 | 807 | 0 | 0 | 9, 10, 13 |
| chat | 15 | 71 | 0 | 7 | 4216, 12510, 13264 |
| parse | 15 | 71 | 0 | 6 | 12510, 13264, 14018 |
| search | 15 | 71 | 0 | 0 | 12510, 13264, 14018 |
| chat | 9 | 4 | 212 | 176 | 0, 34, 97 |
| chat | 12 | 4 | 205 | 0 | 34, 442, 561 |
| edit | 9 | 2 | 52 | 18 | 0, 34, 97 |
| edit | 12 | 2 | 30 | 0 | 34, 442, 561 |
| chat | 1 | 2 | 0 | 378 | 0, 34, 102 |
| chat | 2 | 2 | 0 | 91 | 102, 561, 833 |
| edit | 1 | 1 | 0 | 53 | 0, 34, 102 |
| edit | 2 | 1 | 0 | 12 | 102, 561, 833 |
| menu | 17 | 0 | 19062 | 0 | 0, 1, 2 |
| search | 17 | 0 | 1275 | 0 | 17, 34, 51 |
| chat | 17 | 0 | 741 | 0 | 17, 51, 68 |
| chat | 18 | 0 | 164 | 0 | 102, 102, 102 |
| edit | 17 | 0 | 114 | 0 | 17, 51, 68 |
| chat | 11 | 0 | 73 | 25 | 833, 1088, 1127 |
| chat | 10 | 0 | 49 | 7 | 97, 102, 153 |
| edit | 18 | 0 | 23 | 0 | 102, 102, 102 |
| edit | 11 | 0 | 19 | 10 | 97, 153, 157 |
| search | 9 | 0 | 14 | 2 | 2091, 2108, 2703 |
| search | 12 | 0 | 10 | 1 | 2091, 2108, 2703 |
| parse | 12 | 0 | 5 | 0 | 8381, 8976, 11067 |
| search | 11 | 0 | 5 | 0 | 16174, 16280, 16928 |
| parse | 9 | 0 | 4 | 2 | 8381, 8976, 11067 |
| search | 10 | 0 | 2 | 0 | 15420, 15526 |
| label | 16 | 0 | 0 | 807 | 9, 10, 13 |
| barcode | 16 | 0 | 0 | 807 | 9, 10, 13 |
| chat | 16 | 0 | 0 | 3308 | 13, 20, 24 |
| parse | 16 | 0 | 0 | 3288 | 13, 20, 24 |
| search | 16 | 0 | 0 | 3288 | 13, 20, 24 |
| edit | 16 | 0 | 0 | 481 | 20, 24, 27 |
| parse | 1 | 0 | 0 | 3 | 884, 8976, 15827 |
| search | 1 | 0 | 0 | 3 | 884, 8976, 18496 |
| chat | 3 | 0 | 0 | 2 | 4097, 16915 |
| chat | 14 | 0 | 0 | 3 | 6069, 11424, 18887 |
| chat | 5 | 0 | 0 | 1 | 12546 |

#### AI disabled

Questions per 100 initial chat requests 0.180

| Route | Class | Critical | Major | Minor | Example IDs |
|---|---|---|---|---|---|
| save | 29 | 807 | 0 | 0 | 9, 10, 13 |
| history | 29 | 807 | 0 | 0 | 9, 10, 13 |
| reuse | 29 | 807 | 0 | 0 | 9, 10, 13 |
| chat | 15 | 71 | 0 | 7 | 4216, 12510, 13264 |
| parse | 15 | 71 | 0 | 6 | 12510, 13264, 14018 |
| search | 15 | 71 | 0 | 0 | 12510, 13264, 14018 |
| chat | 9 | 4 | 212 | 176 | 0, 34, 97 |
| chat | 12 | 4 | 205 | 0 | 34, 442, 561 |
| edit | 9 | 2 | 52 | 18 | 0, 34, 97 |
| edit | 12 | 2 | 30 | 0 | 34, 442, 561 |
| chat | 1 | 2 | 0 | 378 | 0, 34, 102 |
| chat | 2 | 2 | 0 | 91 | 102, 561, 833 |
| edit | 1 | 1 | 0 | 53 | 0, 34, 102 |
| edit | 2 | 1 | 0 | 12 | 102, 561, 833 |
| menu | 17 | 0 | 19062 | 0 | 0, 1, 2 |
| search | 17 | 0 | 1275 | 0 | 17, 34, 51 |
| chat | 17 | 0 | 741 | 0 | 17, 51, 68 |
| chat | 18 | 0 | 164 | 0 | 102, 102, 102 |
| edit | 17 | 0 | 114 | 0 | 17, 51, 68 |
| chat | 11 | 0 | 73 | 25 | 833, 1088, 1127 |
| chat | 10 | 0 | 49 | 7 | 97, 102, 153 |
| edit | 18 | 0 | 23 | 0 | 102, 102, 102 |
| edit | 11 | 0 | 19 | 10 | 97, 153, 157 |
| search | 9 | 0 | 14 | 2 | 2091, 2108, 2703 |
| search | 12 | 0 | 10 | 1 | 2091, 2108, 2703 |
| parse | 12 | 0 | 5 | 0 | 8381, 8976, 11067 |
| search | 11 | 0 | 5 | 0 | 16174, 16280, 16928 |
| parse | 9 | 0 | 4 | 2 | 8381, 8976, 11067 |
| search | 10 | 0 | 2 | 0 | 15420, 15526 |
| label | 16 | 0 | 0 | 807 | 9, 10, 13 |
| barcode | 16 | 0 | 0 | 807 | 9, 10, 13 |
| chat | 16 | 0 | 0 | 3308 | 13, 20, 24 |
| parse | 16 | 0 | 0 | 3288 | 13, 20, 24 |
| search | 16 | 0 | 0 | 3288 | 13, 20, 24 |
| edit | 16 | 0 | 0 | 481 | 20, 24, 27 |
| parse | 1 | 0 | 0 | 3 | 884, 8976, 15827 |
| search | 1 | 0 | 0 | 3 | 884, 8976, 18496 |
| chat | 3 | 0 | 0 | 2 | 4097, 16915 |
| chat | 14 | 0 | 0 | 3 | 6069, 11424, 18887 |
| chat | 5 | 0 | 0 | 1 | 12546 |

### Mutation retention

Counts below show demotions / probes. For original and threeControl these are false demotions. For mutants these are catches. An empty result is safe. Each input uses a synthetic catalog record at the route’s resolution boundary.

| Mutation | item | meal | candidate | assistant | chat | parse | search | barcode | menu |
|---|---|---|---|---|---|---|---|---|---|
| original | 13/245 | 14/245 | 13/245 | 14/245 | 14/245 | 14/245 | 13/245 | 13/245 | 13/245 |
| other | 236/245 | 236/245 | 245/245 | 236/245 | 237/245 | 236/245 | 245/245 | 245/245 | 236/245 |
| brand | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 |
| count12 | 242/242 | 242/242 | 242/242 | 242/242 | 242/242 | 242/242 | 242/242 | 242/242 | 242/242 |
| basis | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 |
| threeControl | 16/245 | 17/245 | 16/245 | 17/245 | 17/245 | 17/245 | 16/245 | 14/245 | 16/245 |
| threeToOne | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 |
| threeToTwelve | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 |
| grams10 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 |
| grams0.1 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 |
| grams2.835 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 |
| grams28.35 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 | 149/149 |
| prep | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 | 245/245 |
| drop | 29/32 | 29/32 | 29/32 | 29/32 | 29/32 | 29/32 | 29/32 | 29/32 | 29/32 |
| count1 | 62/62 | 62/62 | 62/62 | 62/62 | 62/62 | 62/62 | 62/62 | 62/62 | 62/62 |
| sibling | 166/181 | 166/181 | 181/181 | 166/181 | 170/181 | 166/181 | 181/181 | 181/181 | 166/181 |

### Source comparison

Exact normalized names and 100 g only. A spread is a difference greater than 25% relative to the smaller value. Vocabulary and restaurant source lists have no nutrition payload. Audit their choices or receipt links separately.

| Issue | Rows | Examples |
|---|---|---|
| macros | 93 | catalog/snack_david_chocolate_chip_cookie_dough, catalog/snack_david_cake_batter, catalog/snack_quest_birthday_cake |
| grams | 107 | catalog/chipotle_white_rice, catalog/chipotle_chicken, catalog/chipotle_steak |
| range | 18 | portion/8, portion/9, portion/13 |
| spread | 37 | cheese swiss low fat/usda/168141/chat, cheese cream low fat/usda/169079/chat, cheese pasteurized process american low fat/usda/169080/chat |

All flagged reference rows

- catalog/snack_david_chocolate_chip_cookie_dough — macros
- catalog/snack_david_cake_batter — macros
- catalog/snack_quest_birthday_cake — macros
- catalog/snack_quest_chocolate_chip_cookie_dough — macros
- catalog/snack_quest_cookies_and_cream — macros
- catalog/snack_quest_chocolate_brownie — macros
- catalog/chipotle_white_rice — grams
- catalog/chipotle_chicken — grams
- catalog/chipotle_steak — grams
- catalog/chipotle_cheese — grams
- catalog/chipotle_corn_salsa — grams
- catalog/chipotle_lettuce — grams, macros
- catalog/chipotle_green_salsa — grams, macros
- catalog/starbucks_bacon_gouda — grams
- catalog/starbucks_latte_tall — grams
- catalog/starbucks_latte_grande — grams
- catalog/starbucks_latte_venti — grams
- catalog/starbucks_caramel_macchiato_grande — grams
- catalog/chickfila_sandwich — grams
- catalog/chickfila_nuggets_8 — grams
- catalog/chickfila_nuggets_12 — grams
- catalog/chickfila_waffle_fries — grams
- catalog/mcdonalds_mcdouble — grams
- catalog/mcdonalds_cheeseburger — grams
- catalog/mcdonalds_fries — grams
- catalog/mcdonalds_soft_drink — grams
- catalog/generic_large_egg — grams
- catalog/generic_cooked_white_rice — grams
- catalog/generic_grilled_chicken_breast — grams
- catalog/generic_cooked_pasta — grams
- catalog/generic_oats — grams
- catalog/generic_oatmeal_cooked — grams
- catalog/generic_banana — grams
- catalog/generic_apple — grams
- catalog/generic_corn_on_the_cob — grams
- catalog/generic_butter — grams
- catalog/generic_rice_cake — grams
- catalog/generic_bagel — grams
- catalog/generic_protein_bar — grams, macros
- catalog/generic_greek_yogurt — grams
- catalog/generic_whey_protein — grams
- catalog/generic_almond_milk — grams
- catalog/generic_bread — grams
- catalog/generic_cheese — grams
- catalog/chickfila_waffle_fries_large — grams
- catalog/pandaexpress_orange_chicken — grams
- catalog/pandaexpress_beijing_beef — grams
- catalog/pandaexpress_chow_mein — grams
- catalog/subway_turkey_6in — grams
- catalog/tacobell_crunchy_taco — grams
- catalog/tacobell_soft_taco — grams
- catalog/wendys_spicy_chicken_sandwich — grams
- catalog/wendys_baconator — grams
- catalog/wendys_jr_bacon_cheeseburger — grams
- catalog/cava_grilled_chicken — grams
- catalog/panera_mac_cheese — grams
- catalog/fairlife_protein_shake — grams
- catalog/corepower_protein_shake — grams
- catalog/premier_protein_shake — grams
- catalog/quest_protein_bar — grams, macros
- catalog/quest_chocolate_chip_cookie — grams, macros
- catalog/gatorade_bottle — grams
- catalog/celsius_energy_drink — grams, macros
- catalog/coke_zero_can — grams
- catalog/diet_coke_can — grams
- catalog/oikos_triple_zero_yogurt — grams
- catalog/quaker_rice_cakes — grams
- catalog/quaker_white_cheddar_rice_cakes — grams
- catalog/traderjoes_zero_sugar_sour_gummy_worms — grams
- catalog/corepower_elite_42g — grams
- catalog/tacobell_spicy_potato_soft_taco — grams
- catalog/mcdonalds_mcchicken — grams
- catalog/mcdonalds_big_mac — grams
- catalog/mcdonalds_nuggets_10 — grams
- catalog/subway_turkey_footlong — grams
- catalog/raisingcanes_caniac_combo — grams
- catalog/dominos_pepperoni_pizza_slice — grams
- catalog/pizzahut_pepperoni_pizza_slice — grams
- catalog/burgerking_whopper — grams
- catalog/popeyes_chicken_sandwich — grams
- catalog/dunkin_latte_medium — grams
- catalog/kfc_famous_bowl — grams
- catalog/fiveguys_cheeseburger — grams
- catalog/jerseymikes_turkey_sub_regular — grams
- catalog/quest_bbq_protein_chips — grams
- catalog/quest_nacho_cheese_protein_chips — grams
- catalog/cheetos_flamin_hot_crunchy — grams
- catalog/lays_classic_potato_chips — grams
- catalog/david_sunflower_seeds — grams
- catalog/chobani_strawberry_greek_yogurt — grams
- catalog/kodiak_protein_pancake_mix — grams
- catalog/dr_pepper_zero — grams
- catalog/doritos_nacho_cheese — grams
- catalog/goldfish_crackers — grams
- catalog/barebells_protein_bar — grams
- catalog/legendary_protein_pastry — grams, macros
- catalog/pure_protein_bar — grams
- catalog/nature_valley_granola_bar — grams
- catalog/poptarts_frosted_strawberry — grams
- catalog/cheezit_original — grams
- catalog/clif_bar_chocolate_chip — grams
- catalog/rxbar_chocolate_sea_salt — grams
- catalog/muscle_milk_protein_shake — grams
- catalog/ensure_max_protein — grams
- catalog/ensure_original — grams
- menu/shack — grams
- menu/gordita — grams
- menu/costco — grams
- menu/psl — grams
- menu/dew — grams
- menu/ultra — grams, macros
- menu/oatly — grams
- menu/silk — grams, macros
- portion/7 — macros
- portion/8 — range
- portion/9 — range
- portion/13 — range
- portion/14 — range
- portion/15 — range
- portion/20 — macros
- portion/21 — macros
- portion/22 — range
- portion/23 — range
- portion/25 — range
- portion/26 — range
- portion/27 — range
- portion/33 — range
- portion/34 — macros
- portion/44 — macros
- portion/53 — macros
- portion/54 — macros
- portion/55 — macros
- portion/56 — range
- portion/77 — range
- portion/80 — range
- portion/102 — macros
- portion/105 — macros
- portion/107 — macros
- portion/108 — macros
- portion/110 — macros
- portion/111 — macros
- portion/112 — macros
- portion/113 — macros
- portion/116 — macros
- portion/119 — macros
- portion/120 — range
- portion/122 — macros
- portion/126 — range
- portion/131 — macros
- portion/132 — macros
- portion/133 — macros
- portion/134 — macros
- portion/138 — range
- portion/146 — range
- portion/154 — macros
- portion/174 — macros
- portion/200 — macros
- portion/201 — macros
- portion/202 — macros
- portion/203 — macros
- portion/214 — macros
- portion/246 — macros
- portion/247 — macros
- portion/258 — macros
- portion/259 — macros
- portion/264 — macros
- portion/265 — macros
- portion/266 — macros
- portion/267 — macros
- portion/268 — macros
- portion/269 — macros
- portion/270 — macros
- portion/271 — macros
- portion/273 — macros
- portion/274 — macros
- portion/275 — macros
- portion/276 — macros
- portion/278 — macros
- portion/281 — macros
- portion/282 — macros
- portion/287 — macros
- portion/288 — macros
- portion/290 — macros
- portion/291 — macros
- portion/294 — macros
- portion/296 — macros
- portion/297 — macros
- portion/298 — macros
- portion/299 — macros
- portion/300 — macros
- portion/302 — macros
- portion/304 — macros
- portion/306 — macros
- portion/314 — macros
- portion/315 — macros
- portion/316 — macros
- portion/317 — macros
- portion/319 — macros
- portion/321 — macros
- portion/323 — macros
- portion/324 — macros
- portion/327 — macros
- portion/329 — macros
- portion/330 — macros
- portion/331 — macros
- portion/333 — macros
- portion/336 — macros
- portion/337 — macros
- portion/338 — macros
- cheese swiss low fat/usda/168141/chat — spread
- cheese cream low fat/usda/169079/chat — spread
- cheese pasteurized process american low fat/usda/169080/chat — spread
- mcdonald s quarter pounder/usda/170321/chat — spread
- wendy s classic single hamburger with cheese/usda/170322/chat — spread
- mcdonald s quarter pounder with cheese/usda/170719/chat — spread
- wendy s classic single hamburger no cheese/usda/170722/chat — spread
- wendy s homestyle chicken fillet sandwich/usda/170723/chat — spread
- wendy s ultimate chicken grill sandwich/usda/170724/chat — spread
- mcdonald s ranch snack wrap crispy/usda/170777/chat — spread
- mcdonald s ranch snack wrap grilled/usda/170778/chat — spread
- mcdonald s sausage egg cheese mcgriddles/usda/172060/chat — spread
- mcdonald s vanilla reduced fat ice cream cone/usda/172061/chat — spread
- mcdonald s strawberry sundae/usda/172062/chat — spread
- mcdonald s sausage burrito/usda/172063/chat — spread
- mcdonald s double quarter pounder with cheese/usda/172066/chat — spread
- mcdonald s bacon egg cheese biscuit/usda/172069/chat — spread
- mcdonald s sausage biscuit/usda/172070/chat — spread
- mcdonald s bacon ranch salad with crispy chicken/usda/172072/chat — spread
- mcdonald s bacon ranch salad without chicken/usda/172073/chat — spread
- mcdonald s side salad/usda/172074/chat — spread
- mcdonald s fruit n yogurt parfait/usda/172075/chat — spread
- mcdonald s bacon egg cheese mcgriddles/usda/173300/chat — spread
- mcdonald s hot caramel sundae/usda/173301/chat — spread
- mcdonald s hot fudge sundae/usda/173302/chat — spread
- mcdonald s mcflurry with m m s candies/usda/173303/chat — spread
- mcdonald s mcflurry with oreo cookies/usda/173304/chat — spread
- mcdonald s egg mcmuffin/usda/173307/chat — spread
- mcdonald s fruit n yogurt parfait without granola/usda/173313/chat — spread
- pan fried bacon/usda/168322/chat — spread
- drained light tuna in water/usda/173709/chat — spread
- reduced fat chocolate milk/usda/170880/chat — spread
- mcdonald s sausage mcmuffin without egg/usda/173308/chat — spread
- mcdonald s quarter pounder without cheese/usda/170321/chat — spread
- mcdonald s vanilla ice cream cone/usda/172061/chat — spread
- subway 6 inch tuna with lettuce and tomato/usda/170316/chat — spread
- snacks yucca cassava chips salted/usda/173152/chat — spread
