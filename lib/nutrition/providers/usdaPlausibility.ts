import { hasImpossibleMacros } from '@/lib/nutrition/trust/macroCheck';

/**
 * USDA search results report every nutrient per 100 g (per 100 ml for some drinks). Branded rows are
 * typed in by manufacturers and some are plainly wrong: 2,100 kcal per 100 ml of bottled coffee,
 * 118 g of protein in 100 g of lady fingers, 4,220 kcal in a ranch packet. Found in the production
 * USDA cache on 2026-12-05. A record that can't be right per 100 g is dropped before scoring, so it
 * can never be picked, scaled and shown as a database match.
 */
type UsdaNutrient = { nutrientId?: number | string; nutrientName?: string; nutrientNumber?: string; unitName?: string; value?: number };
type UsdaRecord = { dataType?: string; foodNutrients?: UsdaNutrient[] };

// Search, validation and serving conversion must read the same per-100g
// values. FDC uses both current IDs and legacy nutrient numbers.
export function nutrientValue(food: UsdaRecord, names: string[], ids: string[], legacy: string[] = []) {
  const energy = names[0]?.startsWith('Energy');
  const entry = food.foodNutrients?.find(nutrient => {
    if (nutrient.value == null || !Number.isFinite(Number(nutrient.value))) return false;
    if (energy && (nutrient.unitName && !/^kcal$/i.test(nutrient.unitName)
        || String(nutrient.nutrientId) === '1062' || nutrient.nutrientNumber === '268')) return false;
    return names.includes(nutrient.nutrientName ?? '') || ids.includes(String(nutrient.nutrientId))
      || ids.includes(String(nutrient.nutrientNumber)) || legacy.includes(String(nutrient.nutrientNumber));
  });
  return entry ? Number(entry.value) : null;
}

export function energyKcal(food: UsdaRecord) {
  return nutrientValue(food, ['Energy'], ['1008'], ['208'])
    ?? nutrientValue(food, ['Energy (Atwater Specific Factors)'], ['2048'], ['958'])
    ?? nutrientValue(food, ['Energy (Atwater General Factors)'], ['2047'], ['957']);
}

export function usdaMacros(food: UsdaRecord) {
  return {
    protein: nutrientValue(food, ['Protein'], ['1003'], ['203']) ?? 0,
    carbs: nutrientValue(food, ['Carbohydrate, by difference'], ['1005'], ['205']) ?? 0,
    fat: nutrientValue(food, ['Total lipid (fat)'], ['1004'], ['204']) ?? 0,
    fiber: nutrientValue(food, ['Fiber, total dietary'], ['1079'], ['291']) ?? 0,
  };
}

export function isPlausibleUsdaRecord(food: UsdaRecord) {
  const calories = energyKcal(food);
  if (calories === null) return false;
  const { protein, carbs, fat, fiber } = usdaMacros(food);
  if ([calories, protein, carbs, fat, fiber].some((value) => value < 0)) return false;
  // Pure fat is about 900 kcal per 100 g, and 100 g of food can't hold more than 100 g of macros.
  if (calories > 910) return false;
  if (protein > 100 || carbs > 100 || fat > 100 || protein + carbs + fat > 105) return false;
  // Lab-analyzed records (Foundation, SR Legacy, FNDDS) can sit outside the 4/4/9 rule for real
  // reasons (protein isolates, bran fiber), so the macro check applies to manufacturer labels only.
  const branded = !food.dataType || /branded/i.test(food.dataType);
  if (!branded) return true;
  if (calories === 0 && protein + carbs + fat > 5) return false;
  return !hasImpossibleMacros({ calories, protein, carbs, fat, fiber });
}
