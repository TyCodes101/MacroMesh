import { normalizeParsedMealResponse } from '@/lib/ai/normalize';
import { findCatalogFoodById, queryNamesChain } from '@/lib/nutrition/catalog';
import type { MealTypeValue } from '@/lib/ai/orchestrate';
import type { ParsedFoodItem, ParsedMealResponse } from '@/lib/ai/types';
import {
  buildBarcodeLookupResult,
  markSearchResultAsBarcodeMatch,
  normalizeBarcode,
} from '@/lib/barcode-lookup';
import type { CustomFoodSummary } from '@/lib/custom-foods';
import {
  buildFoodSearchResponse,
  enforceFoodIdentity,
  type BuildFoodSearchResponseOptions,
  type FoodSearchResponse,
  type FoodSearchResult,
  verifiedCatalogFoodsForLookup,
} from '@/lib/food-search';
import { cachedFoodToSearchResult, getCachedFoodByBarcode } from '@/lib/nutrition/source-cache';
import { consistentPortion, savedCatalogId } from '@/lib/nutrition/scaling';
import { resolveBarcodeNutrition } from '@/lib/nutrition/barcodeResolver';
import type { FavoriteMealSummary } from '@/lib/reusable-meals';

export type FoodIntelligenceOrigin =
  | 'chat'
  | 'search'
  | 'barcode'
  | 'favorite'
  | 'history'
  | 'suggestion'
  | 'voice';

export type FoodIntelligenceUserData = {
  customFoods?: CustomFoodSummary[];
  favoriteMeals?: FavoriteMealSummary[];
  recentMeals?: FavoriteMealSummary[];
};

export type FoodIntelligenceSearchInput = FoodIntelligenceUserData & {
  query: string;
  mealType?: MealTypeValue;
  origin: FoodIntelligenceOrigin;
};

export type FoodIntelligenceBarcodeResponse = {
  barcode: string | null;
  found: boolean;
  result: FoodSearchResult | null;
  error?: string;
};

export type FoodIntelligenceReviewResponse = {
  origin: FoodIntelligenceOrigin;
  mealType: MealTypeValue;
  items: ParsedFoodItem[];
  confidenceScore: number;
  needsReview: boolean;
  unresolvedItems: string[];
};

export type FoodIntelligenceDependencies = {
  search?: BuildFoodSearchResponseOptions;
  cachedBarcodeLookup?: typeof getCachedFoodByBarcode;
  providerBarcodeLookup?: typeof resolveBarcodeNutrition;
};

export async function searchFoodIntelligence(
  input: FoodIntelligenceSearchInput,
  dependencies: FoodIntelligenceDependencies = {},
): Promise<FoodSearchResponse> {
  return buildFoodSearchResponse({
    query: input.query,
    mealType: input.mealType,
    customFoods: input.customFoods ?? [],
    favoriteMeals: input.favoriteMeals ?? [],
    recentMeals: input.recentMeals ?? [],
  }, { ...dependencies.search, preferExactCatalog: input.origin === 'search' });
}

export function foodIntelligenceResultToMealResponse(
  result: FoodSearchResult,
  mealType: MealTypeValue = result.mealType,
): ParsedMealResponse {
  return normalizeParsedMealResponse({
    needs_clarification: false,
    clarifying_question: null,
    meal_type: mealType,
    confidence_score: result.confidenceScore,
    items: result.items.map((item) => result.needsReview
      ? {
          ...item,
          // "required" is what a saved row reads as Needs Review, so an estimate can't carry it.
          confidence_label: item.confidence_label === 'Estimated' ? 'Estimated' : 'Needs Review',
          review_status: item.confidence_label === 'Estimated' ? 'recommended' : 'required',
          notes: [item.notes, result.reason].filter(Boolean).join(' '),
        }
      : item),
  });
}

function saysRecordName(result: FoodSearchResult, query: string) {
  const words = (text: string) => ` ${text.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const food = result.id.startsWith('catalog:') ? findCatalogFoodById(result.id.slice('catalog:'.length)) : null;
  return [result.name, ...(food?.aliases ?? [])].some(name => words(query).includes(words(name)));
}

function unnamedChainResult(result: FoodSearchResult, query: string) {
  if (result.sourceType !== 'OFFICIAL_RESTAURANT' || !result.brand || queryNamesChain(query, result.brand)) return false;
  return !saysRecordName(result, query);
}

/** "Dr Pepper" lists Dr Pepper Zero in search, but a zero-calorie version is only logged when it was asked for. */
function unnamedDietResult(result: FoodSearchResult, query: string) {
  const diet = /\b(?:diet|zero)\b/i;
  return diet.test(result.name) && !/\b(?:diet|zero|sugar[- ]?free|no sugar)\b/i.test(query) && !saysRecordName(result, query);
}

export async function resolveFoodIntelligenceItem(
  input: FoodIntelligenceSearchInput,
  dependencies: FoodIntelligenceDependencies = {},
) {
  const response = await searchFoodIntelligence(input, dependencies);
  // Nobody picks from a list here, so the top record is logged as-is: it must be the named food.
  // A chain's menu row lists for "broccoli" in search, but is never logged unless the chain or the item is named.
  const ordered = enforceFoodIdentity(input.query, response.results).filter(result => !unnamedChainResult(result, input.query) && !unnamedDietResult(result, input.query));
  const result = ordered[0] ?? null;
  if (response.clarificationQuestion) {
    return normalizeParsedMealResponse({
      needs_clarification: true,
      clarifying_question: response.clarificationQuestion,
      meal_type: input.mealType ?? 'snack',
      confidence_score: 0,
      items: [],
    });
  }
  if (result) {
    const meal = foodIntelligenceResultToMealResponse(result, input.mealType ?? result.mealType);
    const alternates = alternateFoodNames(result, ordered.slice(1));
    // A source's own choices (a name with two meanings) beat the ranking's runners-up.
    if (meal.items[0]?.alternates?.length) return meal;
    if (!alternates.length || meal.items.length !== 1) return meal;
    return { ...meal, items: [{ ...meal.items[0]!, alternates }] };
  }
  return null;
}

const exactMatchTypes = new Set(['exact_barcode', 'exact_branded', 'exact_restaurant']);

function displayName(result: FoodSearchResult) {
  const brand = result.brand ?? result.restaurant;
  const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '');
  return brand && !key(result.name).includes(key(brand)) ? `${brand} ${result.name}` : result.name;
}

/**
 * Up to three other records that passed the identity check, offered as "Not right?" chips when the
 * top match isn't an exact barcode, brand or restaurant record. Estimates and flagged records are
 * never offered: a one-tap fix must not be a guess.
 */
export function alternateFoodNames(top: FoodSearchResult, rest: FoodSearchResult[]): string[] {
  const topItem = top.items[0];
  if (topItem && exactMatchTypes.has(topItem.match_type ?? '') && topItem.confidence_label === 'Verified') return [];
  const seen = new Set([displayName(top).toLowerCase()]);
  const names: string[] = [];
  for (const candidate of rest) {
    if (candidate.needsReview || candidate.estimated || candidate.sourceType === 'AI_ESTIMATE') continue;
    const name = displayName(candidate).slice(0, 100);
    if (seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    names.push(name);
    if (names.length === 3) break;
  }
  return names;
}

export async function lookupBarcodeFoodIntelligence(
  rawBarcode: string,
  input: FoodIntelligenceUserData & { mealType?: MealTypeValue },
  dependencies: FoodIntelligenceDependencies = {},
): Promise<FoodIntelligenceBarcodeResponse> {
  const barcode = normalizeBarcode(rawBarcode);
  if (!barcode) {
    return { barcode: null, found: false, result: null, error: 'Enter 8 to 14 barcode digits.' };
  }

  const localResult = buildBarcodeLookupResult({
    barcode,
    customFoods: input.customFoods ?? [],
    catalogFoods: verifiedCatalogFoodsForLookup(),
  });
  if (localResult.found) return { barcode, ...localResult };

  // The cache already rejects unsafe legacy servings. Only a miss needs a provider.
  const cached = await (dependencies.cachedBarcodeLookup ?? getCachedFoodByBarcode)(barcode);

  if (cached) {
    return {
      barcode,
      found: true,
      result: markSearchResultAsBarcodeMatch(cachedFoodToSearchResult(cached), barcode),
    };
  }
  const provider = await (dependencies.providerBarcodeLookup ?? resolveBarcodeNutrition)(barcode, input.mealType ?? 'snack');
  if (provider.found) return { barcode, ...provider };
  return { barcode, found: false, result: null };
}

/** Longer than any real food name. Without a cap, a few foods with paragraph-long names tie up the server for seconds. */
const longestQuery = 200;

function revalidationQuery(item: ParsedFoodItem) {
  const modifiers = item.requested_modifiers?.length ? ` ${item.requested_modifiers.join(' ')}` : '';
  return `${item.quantity} ${item.unit} ${item.food_name}${modifiers}`.replace(/\s+/g, ' ').trim().slice(0, longestQuery).trimEnd();
}

function unresolvedReviewItem(item: ParsedFoodItem) {
  return {
    ...item,
    confidence_label: 'Needs Review' as const,
    review_status: 'required' as const,
    notes: [item.notes, 'A fresh database match was unavailable. Review the previously confirmed values before saving.']
      .filter(Boolean)
      .join(' '),
  };
}

/**
 * A saved food that still matches the source row it came from. Searching for it again by name can land on
 * another food: a saved banana came back 17 kcal higher and only Estimated.
 */
function currentCatalogItem(item: ParsedFoodItem) {
  const confident = (item.confidence_label === 'Verified' || item.confidence_label === 'Matched')
    && item.is_trusted !== false && item.review_status !== 'required' && item.source_type !== 'AI_ESTIMATE';
  if (!confident) return null;
  const id = item.catalog_food_id ?? savedCatalogId(item);
  const food = id ? findCatalogFoodById(id) : null;
  if (!food || food.canonicalName !== item.food_name) return null;
  const sourced = { ...item, catalog_food_id: food.id };
  return consistentPortion(sourced) ? sourced : null;
}

export async function revalidateFoodIntelligenceItems(
  input: FoodIntelligenceUserData & {
    items: ParsedFoodItem[];
    mealType: MealTypeValue;
    origin: Extract<FoodIntelligenceOrigin, 'favorite' | 'history' | 'suggestion'>;
  },
  dependencies: FoodIntelligenceDependencies = {},
): Promise<FoodIntelligenceReviewResponse> {
  const resolved = await Promise.all(input.items.map(async (storedItem) => {
    const current = currentCatalogItem(storedItem);
    if (current) return { item: current, unresolved: false };
    const response = await searchFoodIntelligence({
      query: revalidationQuery(storedItem),
      mealType: input.mealType,
      origin: input.origin,
      customFoods: input.customFoods,
      favoriteMeals: [],
      recentMeals: [],
    }, dependencies);
    // Saved "french fries" are not a chain's fries unless the saved food says so.
    const ownFood = (result: FoodSearchResult) => result.sourceType !== 'OFFICIAL_RESTAURANT'
      || storedItem.source_type === 'OFFICIAL_RESTAURANT' || Boolean(result.brand && queryNamesChain(storedItem.food_name, result.brand));
    const best = enforceFoodIdentity(revalidationQuery(storedItem), response.results).filter(ownFood)[0];
    if (response.clarificationQuestion || best?.items.length !== 1) return { item: unresolvedReviewItem(storedItem), unresolved: true };
    const item = foodIntelligenceResultToMealResponse(best, input.mealType).items[0];
    return {
      item: {
        ...item,
        requested_modifiers: storedItem.requested_modifiers ?? item.requested_modifiers,
        original_user_text: storedItem.original_user_text ?? item.original_user_text,
      },
      unresolved: false,
    };
  }));

  const items = resolved.map((entry) => entry.item);
  const unresolvedItems = resolved
    .filter((entry) => entry.unresolved)
    .map((entry) => entry.item.food_name);
  const confidenceScore = items.length
    ? Math.min(...items.map((item) => item.confidence ?? (item.confidence_label === 'Verified' ? 0.95 : item.confidence_label === 'Matched' ? 0.82 : 0.55)))
    : 0;

  return {
    origin: input.origin,
    mealType: input.mealType,
    items,
    confidenceScore,
    needsReview: unresolvedItems.length > 0 || items.some((item) => item.review_status === 'required' || item.source_type === 'AI_ESTIMATE'),
    unresolvedItems,
  };
}
