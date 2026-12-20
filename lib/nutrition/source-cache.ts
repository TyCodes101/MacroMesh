import type { CachedNutritionFood } from '@prisma/client';

import { hasDatabaseConnectionString } from '@/lib/current-user';
import { prisma } from '@/lib/prisma';
import type { FoodSearchResult } from '@/lib/food-search';
import { normalizeBarcode } from '@/lib/nutrition/barcode';
import { validateNutritionFacts } from '@/lib/nutrition/providers/nutritionPlausibility';
import { hasImpossibleMacros } from '@/lib/nutrition/trust/macroCheck';

/**
 * Nothing writes CachedNutritionFood any more; the rows left are legacy copies with no receipt
 * beyond the provider name. They can be shown as a database match, never as brand-verified.
 */
export function isUsableCachedFood(food: Pick<CachedNutritionFood, 'calories' | 'protein' | 'carbs' | 'fat' | 'fiber' | 'sugar' | 'sodium' | 'servingQuantity' | 'servingUnit' | 'name'>) {
  if (!food.name?.trim() || !(food.servingQuantity > 0)) return false;
  if (food.calories <= 0 && food.protein + food.carbs + food.fat > 1) return false;
  const per100g = food.servingQuantity === 100 && /^(?:g|grams?)$/i.test(food.servingUnit.trim());
  const valid = validateNutritionFacts(food, { basis: per100g ? 'per_100g' : 'serving' }).valid;
  return valid && !hasImpossibleMacros(food);
}

export function cachedFoodToSearchResult(food: CachedNutritionFood): FoodSearchResult {
  return {
    id: `cache:${food.provider}:${food.providerId}`,
    name: food.name,
    brand: food.brand ?? null,
    restaurant: null,
    sourceLabel: 'Database match',
    sourceType: 'GENERIC_REFERENCE',
    sourceName: `${food.provider}`,
    providerId: food.providerId,
    servingQuantity: food.servingQuantity,
    servingUnit: food.servingUnit,
    calories: Math.round(food.calories),
    protein: Math.round(food.protein),
    carbs: Math.round(food.carbs),
    fat: Math.round(food.fat),
    barcode: food.barcode ?? null,
    mealType: 'snack',
    confidenceScore: 0.8,
    estimated: false,
    needsReview: false,
    reason: null,
    sourceReusableMealId: null,
    items: [
      {
        food_name: food.name,
        quantity: food.servingQuantity,
        unit: food.servingUnit,
        calories: food.calories,
        protein: food.protein,
        carbs: food.carbs,
        fat: food.fat,
        fiber: food.fiber,
        sugar: food.sugar,
        sodium: food.sodium,
        notes: 'Saved copy of an earlier database answer. Check the label and serving.',
        is_trusted: true,
        confidence_label: 'Matched',
        source_type: 'GENERIC_REFERENCE',
        source_name: `${food.provider}`,
        catalog_food_id: null,
      },
    ],
  };
}

export async function getCachedFoodByBarcode(barcode: string) {
  if (!hasDatabaseConnectionString()) return null;
  const normalized = normalizeBarcode(barcode);
  if (!normalized) return null;

  const rows = await prisma.cachedNutritionFood.findMany({
    // Legacy Open Food Facts rows may contain per-100g values represented as a
    // serving. The guarded provider now uses a bounded in-memory cache instead.
    where: { barcode: normalized, provider: { not: 'OPEN_FOOD_FACTS' } },
    orderBy: { updatedAt: 'desc' },
    take: 1,
  });
  // Never resurrect a superseded label when the latest record fails validation.
  const latest = rows[0];
  if (!latest || latest.barcode !== normalized) return null;
  const age = Date.now() - latest.updatedAt.getTime();
  if (!Number.isFinite(age) || age < 0 || age >= 24 * 60 * 60 * 1000) return null;
  return isUsableCachedFood(latest) ? latest : null;
}
