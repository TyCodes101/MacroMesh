import sr from '@/data/sr-index.json';
import portions from '@/data/portion-references.json';
import { getCatalogFoods, scaleCatalogFood } from './catalog';
import { weighedFood } from './weighedFood';
import { scaleNutritionItemOnce } from './scaling';
import type { ParsedFoodItem } from '@/lib/ai/types';
import type { FoodSearchResult } from '@/lib/food-search';

const key = (name: string) => name.toLowerCase().replace(/['’]/g, '').replace(/[\s,()-]+/g, ' ').trim();

function index<T>(rows: T[], name: (row: T) => string) {
  const byName = new Map<string, T | null>();
  for (const row of rows) {
    const label = key(name(row));
    byName.set(label, byName.has(label) ? null : row);
  }
  return byName;
}

const catalog = index(getCatalogFoods(), food => food.canonicalName);
const references = index(sr, food => food.name);
const referencesById = new Map((sr as Array<(typeof sr)[number]>).map(row => [String(row.fdcId), row]));
const reviewedPortions = index(portions, food => food.name);

/** Only a complete, unique source name can bypass fuzzy resolution. */
export function explicitWeight(text: string) {
  if (!/\d/.test(text) || text.includes('?')) return null;
  const portion = weighedFood(text.replace(/^(?:breakfast|lunch|dinner|snack):\s*/i, '')
    .replace(/(?:\s+(?:lol|pls|please)|\s*\p{Extended_Pictographic})+$/u, ''));
  if (!portion || portion.grams < 0.1 || portion.grams > 2000) return null;
  return portion;
}

export function exactWeight(text: string): ParsedFoodItem | null {
  const portion = explicitWeight(text);
  if (!portion) return null;
  const { quantity, unit, grams } = portion;
  const name = key(portion.name);
  const food = catalog.get(name);
  const evidence = { normalizedGrams: grams, original_user_text: text, userTextSpan: text };
  // "16 oz coke" is fluid ounces, not a weight.
  if (food?.servingUnit === 'can' && unit === 'oz') return null;
  if (food?.servingGrams) return { ...scaleCatalogFood(food, quantity, unit), ...evidence };
  // A count-only catalog row cannot change a weighed request into a piece
  // count. Prefer a reviewed mass reference for the exact same label.
  const srRow = references.get(name);
  const row = srRow ?? (food && !food.brand ? reviewedPortions.get(name) : null);
  if (!row) return null;
  const nutrients = row.per100g;
  return scaleNutritionItemOnce({
    ...evidence, ...nutrients, fiber: nutrients.fiber ?? 0, sugar: nutrients.sugar ?? 0, sodium: nutrients.sodium ?? 0,
    food_name: row.name, unit: 'g', quantity: 100, source_type: 'GENERIC_REFERENCE',
    source_name: `USDA FoodData Central${srRow ? ' SR Legacy' : ''} ${row.fdcId}`, sourceId: String(row.fdcId),
    provider_used: 'database-match', match_type: 'verified_database', confidence_label: 'Matched',
    is_trusted: true, notes: null,
  }, { requestedQuantity: quantity, requestedUnit: unit, providerServingQuantity: 100, providerServingUnit: 'g' });
}

export function weightedResult(item: ParsedFoodItem): FoodSearchResult {
  const food = item.catalog_food_id ? catalog.get(key(item.food_name)) : null;
  const restaurant = item.source_type === 'OFFICIAL_RESTAURANT';
  return {
    id: food ? 'catalog:' + food.id : 'usda:' + item.sourceId, name: item.food_name,
    brand: food?.brand ?? null, restaurant: restaurant ? food?.brand ?? null : null,
    sourceLabel: restaurant ? 'Restaurant verified' : food?.brand ? 'Brand verified' : 'Database match',
    sourceType: item.source_type ?? null, sourceName: item.source_name ?? null, providerId: food?.sourceId ?? 'usda',
    servingQuantity: item.quantity, servingUnit: item.unit,
    calories: item.calories, protein: item.protein, carbs: item.carbs, fat: item.fat,
    barcode: null, mealType: 'snack', confidenceScore: 0.95, estimated: false,
    needsReview: false, reason: null, sourceReusableMealId: null, items: [item],
  };
}

// Use the local record itself, not a caller-supplied base panel, to corroborate
// a low-energy or high-fiber food whose general Atwater estimate differs.
export function confirmedReference(item: Partial<ParsedFoodItem>) {
  // The reply may show a plain name ("Fresh parsley"), so the source id decides.
  const row = references.get(key(item.food_name ?? '')) ?? (item.sourceId ? referencesById.get(item.sourceId) : undefined);
  if (!row || String(row.fdcId) !== item.sourceId || !item.normalizedGrams) return false;
  const factor = item.normalizedGrams / 100;
  return (['calories', 'protein', 'carbs', 'fat'] as const).every(k =>
    Math.abs(Number(item[k]) - row.per100g[k] * factor) <= (k === 'calories' ? 0.51 : 0.06));
}
