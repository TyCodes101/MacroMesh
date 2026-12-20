# US chain source gaps

Checked 2026-12-20. The item ledger in chain-receipts.json covers all 22 restaurant brands in nutrition-catalog.json. Each key joins to a food ID. Published fields show the comparison values. Missing entries have a research URL only. Partial entries document available values and leave other nutrients unverified.

The Domino’s guide from March 2025 matched all eight crust and size combinations in dominos-us.json. Each page and pizza fraction covers cheese, the topped base and 16 toppings. Extra cheese is the difference from regular cheese on a topped pizza. The restaurant-ingest directory contains source configuration only.

Subway (October 2026 US guide), Dunkin’ (guide updated November 19, 2026) and The Cheesecake Factory (2026 guide, cheesecake slices only) were added or refreshed on 2026-12-20. Costco publishes no food court nutrition, so Costco items stay estimates.

Burger King’s available US guide dates to April 2020. A newer US panel is still needed. Wendy’s spicy chicken sandwich now has the published 560 kcal, but its previous macros only explain 497 kcal. The discrepancy remains visible in the baseline until a complete US panel is available.

The frozen quality baseline records missing and partial receipts and energy discrepancies, including individually rounded pizza toppings. The audit uses 4/4/9 and the same 10% threshold throughout. When the receipt gives fiber, its grams must match the catalog and count at the runtime estimate of 2 kcal/g within total carbohydrate. Any larger raw discrepancy must also fit the published fiber amount. Official calories and total carbs remain the displayed values.

| Food ID | Evidence | Remaining gap |
|---|---|---|
| dominos_pepperoni_pizza_slice | Missing | The catalog slice does not specify crust or diameter. See separate portion rows. |
| fiveguys_cheeseburger | Partial | Only calories or selected nutrients visible. |
| jerseymikes_turkey_sub_regular | Missing | Toppings and exact menu build unresolved. |
| kfc_famous_bowl | Missing | No readable US bowl panel. |
| mcdonalds_big_mac | Partial | Only calories or selected nutrients visible. |
| mcdonalds_cheeseburger | Partial | Only calories or selected nutrients visible. |
| mcdonalds_fries | Partial | Only calories or selected nutrients visible. |
| mcdonalds_mcchicken | Partial | Only calories or selected nutrients visible. |
| mcdonalds_mcdouble | Partial | Only calories or selected nutrients visible. |
| mcdonalds_nuggets_10 | Partial | Only calories or selected nutrients visible. |
| mcdonalds_soft_drink | Missing | No named beverage for the medium serving. |
| pizzahut_pepperoni_pizza_slice | Missing | Crust and diameter unresolved. |
| popeyes_chicken_sandwich | Missing | No readable US standalone sandwich panel. |
| raisingcanes_caniac_combo | Missing | Drink choice unresolved. |
| starbucks_latte_tall | Missing | Published default shows Grande only. |
| starbucks_latte_venti | Missing | Published default shows Grande only. |
| tacobell_crunchy_taco | Partial | Only calories or selected nutrients visible. |
| tacobell_soft_taco | Partial | Only calories or selected nutrients visible. |
| tacobell_spicy_potato_soft_taco | Partial | Only calories or selected nutrients visible. |
| wendys_baconator | Partial | US menu kcal only. Prior macros remain unconfirmed. |
| wendys_jr_bacon_cheeseburger | Partial | US menu kcal only. Prior macros remain unconfirmed. |
| wendys_spicy_chicken_sandwich | Partial | US menu kcal only. Prior macros remain unconfirmed. |
