# US chain source gaps

Checked 2026-12-20. The item ledger in chain-receipts.json covers all 22 restaurant brands in nutrition-catalog.json. Each key joins to a food ID. Published fields show the comparison values. Missing entries have a research URL only. Partial entries document available values and leave other nutrients unverified.

The Domino’s guide from March 2025 matched all eight crust and size combinations in dominos-us.json. Each page and pizza fraction covers cheese, the topped base and 16 toppings. Extra cheese is the difference from regular cheese on a topped pizza. The restaurant-ingest directory contains source configuration only.

Subway (October 2026 US guide), Dunkin’ (guide updated November 19, 2026) and The Cheesecake Factory (2026 guide, cheesecake slices only) were added or refreshed on 2026-12-20. Costco publishes no food court nutrition, so Costco items stay estimates.

Burger King’s available US guide dates to April 2020. A newer US panel is still needed.

McDonald’s, Starbucks, Taco Bell, Wendy’s and KFC were read from each chain’s own US nutrition pages on 2026-12-23 (Taco Bell table updated 12/22/2026, KFC 11/30/2026). Starbucks drinks have one row per size. Five rows were left out because the chain’s own numbers fail the 4/4/9 energy check: KFC corn on the cob, KFC green beans, KFC nugget, Taco Bell Pintos n Cheese and the Starbucks tall Mango Dragonfruit Refresher. McDonald’s fountain drinks stay off, because its page gives them without ice, so the medium soft drink keeps its old row. Wendy’s fries, chili, Frosty and salads with dressing stay estimates.

The frozen quality baseline records missing and partial receipts and energy discrepancies, including individually rounded pizza toppings. The audit uses 4/4/9 and the same 10% threshold throughout. When the receipt gives fiber, its grams must match the catalog and count at the runtime estimate of 2 kcal/g within total carbohydrate. Any larger raw discrepancy must also fit the published fiber amount. Official calories and total carbs remain the displayed values.

| Food ID | Evidence | Remaining gap |
|---|---|---|
| dominos_pepperoni_pizza_slice | Missing | The catalog slice does not specify crust or diameter. See separate portion rows. |
| fiveguys_cheeseburger | Partial | Only calories or selected nutrients visible. |
| jerseymikes_turkey_sub_regular | Missing | Toppings and exact menu build unresolved. |
| mcdonalds_soft_drink | Missing | No named beverage for the medium serving. |
| pizzahut_pepperoni_pizza_slice | Missing | Crust and diameter unresolved. |
| popeyes_chicken_sandwich | Missing | No readable US standalone sandwich panel. |
| raisingcanes_caniac_combo | Missing | Drink choice unresolved. |
