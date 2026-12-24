import OpenAI from 'openai';
import { z } from 'zod';

import type { FoodPipelineTrace } from '@/lib/ai/foodPipelineTrace';
import type { ParsedFoodItem, ParsedMealResponse } from '@/lib/ai/types';
import type { CustomFoodSummary } from '@/lib/custom-foods';
import type { FavoriteMealSummary } from '@/lib/reusable-meals';
import {
  getCatalogFoods,
  getNutritionSourceById,
  scaleCatalogFood,
  type CatalogFoodRecord,
  queryNamesChain,
  conflictsWithMenuSize,
  findCatalogFoodById,
} from '@/lib/nutrition/catalog';
import { cannedDrinkOunces } from '@/lib/nutrition/namedLabel';
import { normalizeFoodQuery } from '@/lib/nutrition/normalizeFoodQuery';
import { measuredLookupText, usdaTableAnswers } from '@/lib/nutrition/providers/usdaTable';
import { foodWords, readAmount, usdaNameWords } from '@/lib/nutrition/usdaTable';
import { defaultNutritionProviders } from '@/lib/nutrition/providerRegistry';
import { NutritionProviderError } from '@/lib/nutrition/providers/providerHttp';
import { isCountableServingUnit, normalizeServingUnit } from '@/lib/nutrition/scaling';
import type { NormalizedFoodQuery, NutritionLookupProvider } from '@/lib/nutrition/types';
import { brandConflict, foodIdentityViolations, identityReviewReason, type IdentityViolation } from '@/lib/nutrition/trust/identityGate';
import { brandLexicon, detectBrands, normalizeBrandText, recordHasBrand } from '@/lib/nutrition/trust/brandLexicon';
import { hasImpossibleMacros } from '@/lib/nutrition/trust/macroCheck';
import { correctFoodQuery, namedWordsInQuery } from '@/lib/nutrition/trust/foodVocabulary';
import { getFoodSearchModel, getServerOpenAIApiKey } from '@/lib/ai/runtimeConfig';

export type FoodSearchSourceLabel =
  | 'Brand verified'
  | 'Restaurant verified'
  | 'USDA verified'
  | 'Database match'
  | 'Custom'
  | 'Recent'
  | 'Favorite'
  | 'Estimated';

export type FoodSearchResult = {
  id: string;
  name: string;
  brand: string | null;
  restaurant: string | null;
  sourceLabel: FoodSearchSourceLabel;
  sourceType: ParsedFoodItem['source_type'] | null;
  sourceName: string | null;
  providerId: string | null;
  servingQuantity: number;
  servingUnit: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  barcode: string | null;
  mealType: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  confidenceScore: number;
  estimated: boolean;
  needsReview: boolean;
  reason: string | null;
  sourceReusableMealId: string | null;
  items: ParsedFoodItem[];
};

export type FoodSearchCacheState = {
  resolverHit: boolean;
  rankingHit: boolean;
  selectedResultHit: boolean;
};

export type FoodSearchResponse = {
  query: string;
  normalizedQuery: string;
  results: FoodSearchResult[];
  clarificationQuestion: string | null;
  usedResolver: boolean;
  usedRanking: boolean;
  cache: FoodSearchCacheState;
  /** Shown when nothing matched: an honest empty state instead of placeholder numbers. */
  emptyMessage?: string | null;
};

export type FoodSearchProviderDiagnostic = {
  provider: string;
  configured: boolean;
  attempted: boolean;
  outcome: 'matched' | 'no_match' | 'not_configured' | 'unsupported' | 'failed';
  candidateCount: number;
  queryCount: number;
  durationMs: number;
  httpStatus: number | null;
  reason: string | null;
};

export type FoodSearchDiagnostics = {
  query: string;
  normalizedQuery: string;
  queryVariants: string[];
  providers: FoodSearchProviderDiagnostic[];
  mergedCandidateCount: number;
  rejectedCandidateCount: number;
  finalCandidateCount: number;
  winningCandidate: string | null;
  totalDurationMs: number;
};

const resolverOutputSchema = z.object({
  normalizedQuery: z.string().min(1),
  aliases: z.array(z.string()).default([]),
  brandIntent: z.string().nullable().default(null),
  restaurantIntent: z.string().nullable().default(null),
  servingHint: z.string().nullable().default(null),
  amountHint: z.string().nullable().default(null),
  modifiers: z.array(z.string()).default([]),
  category: z.enum(['branded', 'restaurant', 'generic', 'homemade', 'unknown']).default('unknown'),
  confidence: z.number().min(0).max(1).default(0),
  needsDatabaseLookup: z.boolean().default(true),
  shouldAskClarification: z.boolean().default(false),
  clarificationQuestion: z.string().nullable().default(null),
});

export type FoodSearchResolverOutput = z.infer<typeof resolverOutputSchema>;

export type FoodSearchRankingInput = {
  originalQuery: string;
  resolver: FoodSearchResolverOutput | null;
  candidates: Array<{
    id: string;
    name: string;
    brand: string | null;
    restaurant: string | null;
    serving: string;
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    source: string;
    providerConfidence: number;
  }>;
};

const rankingOutputSchema = z.object({
  orderedCandidateIds: z.array(z.string()).default([]),
  bestCandidateId: z.string().nullable().default(null),
  confidence: z.number().min(0).max(1).default(0),
  reason: z.string().nullable().default(null),
  shouldAskClarification: z.boolean().default(false),
  clarificationQuestion: z.string().nullable().default(null),
});

export type FoodSearchRankingOutput = z.infer<typeof rankingOutputSchema>;

export type FoodSearchAiClient = {
  resolveQuery?: (input: { rawQuery: string }) => Promise<FoodSearchResolverOutput | null> | FoodSearchResolverOutput | null;
  rankCandidates?: (input: FoodSearchRankingInput) => Promise<FoodSearchRankingOutput | null> | FoodSearchRankingOutput | null;
};

type SearchCatalogFood = CatalogFoodRecord & {
  barcode?: string | null;
  barcodes?: string[];
};

export type BuildFoodSearchResponseInput = {
  query: string;
  mealType?: ParsedMealResponse['meal_type'];
  customFoods: CustomFoodSummary[];
  favoriteMeals: FavoriteMealSummary[];
  recentMeals: FavoriteMealSummary[];
  catalogFoods?: SearchCatalogFood[];
};

export type BuildFoodSearchResponseOptions = {
  preferExactCatalog?: boolean;
  ai?: FoodSearchAiClient;
  /** One meal item needs one food: when the bundled USDA table has it, don't wait on databases that rank below it. */
  bundledAnswerIsEnough?: boolean;
  providers?: NutritionLookupProvider[];
  catalogFoods?: SearchCatalogFood[];
  trace?: FoodPipelineTrace;
  diagnostics?: FoodSearchDiagnostics;
};

/** Answered from files shipped with the app, with no network call. */
const bundledProviders = new Set(['local-verified-catalog', 'usda-table']);

const resolverCache = new Map<string, FoodSearchResolverOutput | null>();
const rankingCache = new Map<string, FoodSearchRankingOutput | null>();

function normalizeSearchText(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactSearchText(text: string) {
  return normalizeSearchText(text).replace(/\s+/g, '');
}

const queryStopTokens = new Set([
  'a',
  'an',
  'the',
  'of',
  'with',
  'and',
  'one',
  '1',
  'can',
  'cans',
  'bag',
  'bags',
  'serving',
  'servings',
  'food',
  'g',
  'gram',
  'grams',
  'oz',
  'ounce',
  'ounces',
  'ml',
  'milliliter',
  'milliliters',
]);

function cacheKey(text: string) {
  // Search tokenization discards fractions, decimal points and product punctuation.
  return text.trim().replace(/\s+/g, ' ');
}

function tokens(text: string) {
  return normalizedTokens(normalizeSearchText(text));
}

function normalizedTokens(text: string) {
  return text
    .split(' ')
    .filter(Boolean)
    .filter((token) => !queryStopTokens.has(token) && !/^\d+(?:\.\d+)?$/.test(token));
}

function prepareSearchText(text: string) {
  const normalized = normalizeSearchText(text);
  return {
    normalized,
    compact: normalized.replace(/ /g, ''),
    words: normalizedTokens(normalized),
    egg: /\beggs?\b/.test(normalized),
    eggo: /\beggo\b/.test(normalized),
  };
}

type SearchText = ReturnType<typeof prepareSearchText>;

function editDistance(left: string, right: string) {
  if (left === right) return 0;
  if (Math.abs(left.length - right.length) > 2) return 3;

  const previous = Array.from({ length: right.length + 1 }, (_, index) => index);
  for (let i = 1; i <= left.length; i += 1) {
    let lastDiagonal = previous[0] ?? 0;
    previous[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const oldDiagonal = previous[j] ?? 0;
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      previous[j] = Math.min(
        (previous[j] ?? 0) + 1,
        (previous[j - 1] ?? 0) + 1,
        lastDiagonal + cost,
      );
      lastDiagonal = oldDiagonal;
    }
  }

  return previous[right.length] ?? 3;
}

function fuzzyTokenMatches(queryToken: string, valueToken: string) {
  if (queryToken === valueToken) return true;
  if (queryToken.length < 4 || valueToken.length < 4) return false;
  if (Math.abs(queryToken.length - valueToken.length) > 1) return false;

  // Only one edit is allowed. Skip the first mismatch and compare the remaining suffixes.
  let i = 0;
  while (i < queryToken.length && queryToken[i] === valueToken[i]) i++;
  const queryStart = queryToken.length >= valueToken.length ? i + 1 : i;
  const valueStart = valueToken.length >= queryToken.length ? i + 1 : i;
  return queryToken.slice(queryStart) === valueToken.slice(valueStart);
}

function searchScore(query: string, value: string | null | undefined) {
  return preparedSearchScore(prepareSearchText(query), prepareSearchText(value ?? ''));
}

function preparedSearchScore(query: SearchText, value: SearchText) {
  const { normalized: normalizedQuery, words: queryTokens, compact: compactQuery } = query;
  const { normalized: normalizedValue, words: valueTokens, compact: compactValue } = value;
  if (!queryTokens.length || !valueTokens.length) return null;

  // Eggo and eggs differ by one letter but identify unrelated foods.
  if ((query.egg && value.eggo) || (query.eggo && value.egg)) return null;
  if (normalizedQuery === normalizedValue) return 120;
  if (normalizedValue.startsWith(normalizedQuery) || valueTokens[0]?.startsWith(normalizedQuery)) return 104;
  if (normalizedValue.includes(normalizedQuery)) return 92;
  // Glued text may match, but not across a word it starts inside: "salmon" is not in "snickers almond".
  if (compactQuery.length >= 3 && compactValue === compactQuery) return 116;
  if (compactQuery.length >= 3 && compactIncludesAtWord(compactValue, valueTokens, compactQuery)) return 90;

  // Each word of the record can match only one word of the query, exact matches first, so "mike ikes"
  // can't count "Jersey Mike's" twice (once exactly, once as a near-spelling of "ikes").
  // Most catalog names share no word with the query, so they leave here before any list is copied.
  if (!queryTokens.some((queryToken) => valueTokens.some((valueToken) => fuzzyTokenMatches(queryToken, valueToken)))) return null;
  let score = 0;
  let matched = 0;
  const unused = [...valueTokens];
  const fuzzyCandidates: string[] = [];
  for (const queryToken of queryTokens) {
    const exactIndex = unused.indexOf(queryToken);
    if (exactIndex >= 0) {
      unused.splice(exactIndex, 1);
      matched += 1;
      score += 18;
    } else {
      fuzzyCandidates.push(queryToken);
    }
  }
  for (const queryToken of fuzzyCandidates) {
    const fuzzyIndex = unused.findIndex((valueToken) => fuzzyTokenMatches(queryToken, valueToken));
    if (fuzzyIndex >= 0) {
      unused.splice(fuzzyIndex, 1);
      matched += 1;
      score += 11;
    }
  }

  if (!matched) return null;
  const coverage = matched / queryTokens.length;
  const minimumCoverage = queryTokens.length <= 2 ? 1 : 0.66;
  return coverage >= minimumCoverage ? score + Math.round(coverage * 30) : null;
}

function prepareCatalogFood(food: SearchCatalogFood) {
  const candidates = [food.canonicalName, food.brand ?? '', ...food.aliases].map(prepareSearchText);
  return { food, candidates };
}

// Only the bundled, static catalog is shared. Caller-supplied records can change between searches.
let bundledCatalog: ReturnType<typeof prepareCatalogFood>[] | undefined;

function searchCatalog(catalogFoods?: SearchCatalogFood[]) {
  if (catalogFoods) return catalogFoods.filter((food) => food.active !== false).map(prepareCatalogFood);
  return bundledCatalog ??= verifiedCatalogFoodsForLookup().map(prepareCatalogFood);
}

/**
 * A package label belongs to one product, so plain food words can't pick it: "honey" is not Honey Nut
 * Cheerios. Its brand, its full name or a word that isn't an everyday food ("honey nut chee") can.
 */
function plainWordsForLabel(food: SearchCatalogFood, query: string) {
  if (!food.id.startsWith('snack_')) return false;
  if (detectBrands(query).length) return false;
  const said = foodWords(query);
  const names = (text: string) => { const words = foodWords(text); return words.length > 0 && words.every((word) => said.includes(word)); };
  if ((food.brand && names(food.brand)) || [food.canonicalName, ...food.aliases].some(names)) return false;
  return said.length > 0 && said.every((word) => /^\d+$/.test(word) || usdaNameWords().has(word));
}

function catalogSearchScore(queries: SearchText[], candidates: SearchText[]) {
  let score = 0;
  for (const query of queries) {
    for (const candidate of candidates) {
      score = Math.max(score, preparedSearchScore(query, candidate) ?? 0);
    }
  }
  return score > 0 ? score : null;
}

function isEstimatedItem(item: ParsedFoodItem) {
  return item.source_type === 'AI_ESTIMATE' || item.used_ai_fallback === true || item.is_trusted === false;
}

function labelForTrustedItem(item: ParsedFoodItem, brand?: string | null): FoodSearchSourceLabel {
  const sourceName = item.source_name?.toLowerCase() ?? '';
  const provider = item.provider_used?.toLowerCase() ?? '';

  if (isEstimatedItem(item)) return 'Estimated';
  if (item.source_type === 'OFFICIAL_RESTAURANT') return 'Restaurant verified';
  if (provider.includes('usda') || sourceName.includes('usda') || (!brand && sourceName.includes('generic'))) return 'USDA verified';
  if (provider.includes('fatsecret') || provider.includes('calorie-api') || provider.includes('open-food-facts') || provider.includes('commercial')) return 'Database match';
  if (brand || item.source_type === 'GENERIC_REFERENCE' || sourceName) return 'Brand verified';
  return 'USDA verified';
}

function labelForItems(defaultLabel: FoodSearchSourceLabel, items: ParsedFoodItem[]): FoodSearchSourceLabel {
  if (items.some(isEstimatedItem)) return 'Estimated';
  return defaultLabel;
}

function firstItemSource(items: ParsedFoodItem[]) {
  const first = items[0];
  return {
    sourceType: first?.source_type ?? null,
    sourceName: first?.source_name ?? null,
    providerId: first?.provider_used ?? null,
  };
}

function inferRestaurant(resultName: string, item: ParsedFoodItem, explicit?: string | null) {
  if (explicit) return explicit;
  if (item.source_type !== 'OFFICIAL_RESTAURANT') return null;
  const sourceName = item.source_name ?? '';
  const officialIndex = sourceName.toLowerCase().indexOf(' official');
  if (officialIndex > 0) return sourceName.slice(0, officialIndex);
  return resultName.split(' ')[0] ?? null;
}

function roundedTotal(items: ParsedFoodItem[], key: 'calories' | 'protein' | 'carbs' | 'fat') {
  return Math.round(items.reduce((sum, item) => sum + Number(item[key] || 0), 0));
}

function hasStrongExactMatch(query: string, results: FoodSearchResult[]) {
  return results.some((result) => {
    if (result.estimated || result.needsReview) return false;
    // The bundled USDA table only answers an exact name, so its row is the identity.
    if (result.providerId === 'usda-table') return true;
    const score = searchScore(query, `${result.name} ${result.brand ?? ''}`) ?? 0;
    return score >= 110
      || normalizeSearchText(query) === normalizeSearchText(result.name)
      || compactSearchText(query) === compactSearchText(result.name);
  });
}

function sourceStrength(result: FoodSearchResult) {
  if (result.sourceLabel === 'Custom') return 125;
  if (result.id.startsWith('catalog:')) return 120;
  if (result.sourceLabel === 'Favorite') return 116;
  if (result.sourceLabel === 'Recent') return 112;
  if (result.sourceLabel === 'Restaurant verified') return 110;
  if (result.providerId === 'usda-table') return 108;
  if (result.providerId === 'usda-fdc') return 100;
  if (result.providerId === 'open-food-facts') return 92;
  if (result.providerId === 'fatsecret') return 88;
  if (result.providerId === 'calorie-api') return 84;
  if (result.providerId === 'commercial-database' || result.providerId === 'commercial-database-slot') return 80;
  if (result.estimated) return 10;
  return 60;
}

function resultIdentityKey(result: FoodSearchResult) {
  if (result.sourceLabel === 'Custom' || result.sourceLabel === 'Favorite' || result.sourceLabel === 'Recent') {
    return `user:${result.sourceLabel}:${result.id}`;
  }
  if (result.barcode) return `barcode:${result.barcode}`;
  const brand = normalizeSearchText(result.brand ?? result.restaurant ?? '');
  let name = normalizeSearchText(result.name);
  if (brand) {
    const brandTokens = new Set(tokens(brand));
    name = name.split(' ').filter((token) => !brandTokens.has(token)).join(' ');
  }
  const serving = `${Math.round(result.servingQuantity * 100) / 100}:${normalizeSearchText(result.servingUnit)}`;
  return `food:${brand}:${name}:${serving}`;
}

function materiallyDisagrees(left: FoodSearchResult, right: FoodSearchResult) {
  const relativeDifference = (first: number, second: number) => (
    Math.abs(first - second) / Math.max(Math.abs(first), Math.abs(second), 1)
  );
  return relativeDifference(left.calories, right.calories) > 0.2
    || relativeDifference(left.protein, right.protein) > 0.35
    || relativeDifference(left.carbs, right.carbs) > 0.35
    || relativeDifference(left.fat, right.fat) > 0.35;
}

// Product names that carry the brand without spelling it ("Diet Coke" is a Coca-Cola product).
const brandAliases: Record<string, string[]> = {
  cocacola: ['cocacola', 'coke'],
  mcdonalds: ['mcdonalds', 'mcdonald'],
  chickfila: ['chickfila'],
  dunkin: ['dunkin'],
};

function conflictsWithExplicitBrand(query: string, result: FoodSearchResult, resolvedBrand?: string | null) {
  const requestedBrand = normalizeFoodQuery(query).brandHint ?? resolvedBrand;
  if (!requestedBrand) return false;

  const requested = compactSearchText(requestedBrand);
  const candidate = compactSearchText(`${result.restaurant ?? ''} ${result.brand ?? ''} ${result.name}`);
  return !(brandAliases[requested] ?? [requested]).some((alias) => candidate.includes(alias));
}

/**
 * Restaurant items must match the food the user named, ignoring quantities, articles and modifiers
 * ("2 Big Macs", "McChicken no mayo"), which normalizeFoodQuery already strips from searchText.
 */
function matchesFoodIdentity(identityText: string, candidate: string) {
  const candidateCompact = compactSearchText(candidate);
  const candidateWords = normalizeSearchText(candidate).split(' ').filter(Boolean);
  const tokens = normalizeSearchText(identityText).split(' ').filter(Boolean);
  if (tokens.length === 0) return true;
  // Glued words still count ("chickfila"), but a word must start where a candidate word starts:
  // "salmon" is not inside "snickers almond".
  const has = (token: string) => compactIncludesAtWord(candidateCompact, candidateWords, token);
  return tokens.every((token) => has(token) || (token.length > 3 && token.endsWith('s') && has(token.slice(0, -1))));
}

function compactIncludesAtWord(compact: string, words: string[], needle: string) {
  if (!compact.includes(needle)) return false;
  // Valid when the match starts at a word ("chickfila" in "chick fil a") or stays inside one word
  // ("chicken" in "mcchicken"); invalid when it starts inside a word and runs into the next.
  const spans: [number, number][] = [];
  let cursor = 0;
  for (const word of words) {
    const at = compact.indexOf(word, cursor);
    if (at < 0) continue;
    spans.push([at, at + word.length]);
    cursor = at + word.length;
  }
  if (!spans.length) return true;
  for (let at = compact.indexOf(needle); at >= 0; at = compact.indexOf(needle, at + 1)) {
    const end = at + needle.length;
    if (at === 0 || spans.some(([start, stop]) => at === start || (at >= start && end <= stop))) return true;
  }
  return false;
}

function conflictsWithPreparationOrContext(query: string, result: FoodSearchResult) {
  const normalizedQuery = normalizeSearchText(query);
  const candidate = normalizeSearchText([
    result.name,
    result.brand ?? '',
    result.restaurant ?? '',
    ...result.items.map((item) => item.food_name),
  ].join(' '));
  const parsedQuery = normalizeFoodQuery(query);
  const brandHint = parsedQuery.brandHint;

  if (!brandHint && result.restaurant && !matchesFoodIdentity(parsedQuery.searchText || query, candidate)) {
    return true;
  }

  // Plural matching can find plant milk for the whole food ("almonds", "oats").
  if (/\b(?:almonds?|oats?|cashews?|coconuts?)\b/.test(normalizedQuery)
    && /\b(?:almond|oat|cashew|coconut) milk\b/.test(candidate)
    && !/\b(?:milk|latte|shake|coffee|cappuccino|macchiato)\b/.test(normalizedQuery)) {
    return true;
  }

  const conflicts: Array<{ requested: RegExp; rejected: RegExp }> = [
    { requested: /\braw\b/, rejected: /\b(?:cooked|grilled|fried|roasted|baked)\b/ },
    { requested: /\b(?:uncooked|dry)\b/, rejected: /\b(?:cooked|grilled|fried|steamed)\b/ },
    { requested: /\bcooked\b/, rejected: /\b(?:raw|uncooked|dry)\b/ },
    { requested: /\bgrilled\b/, rejected: /\b(?:raw|fried)\b/ },
    { requested: /\bfried\b/, rejected: /\b(?:raw|grilled)\b/ },
  ];

  return conflicts.some(({ requested, rejected }) => requested.test(normalizedQuery) && rejected.test(candidate));
}

function dedupeResults(results: FoodSearchResult[]) {
  const byIdentity = new Map<string, FoodSearchResult>();
  for (const result of results) {
    const key = resultIdentityKey(result);
    const current = byIdentity.get(key);
    if (!current) {
      byIdentity.set(key, result);
      continue;
    }

    const currentScore = sourceStrength(current) + current.confidenceScore * 10 - (current.needsReview ? 8 : 0);
    const candidateScore = sourceStrength(result) + result.confidenceScore * 10 - (result.needsReview ? 8 : 0);
    const selected = candidateScore > currentScore ? result : current;
    const selectedIsAuthoritativeCatalog = selected.id.startsWith('catalog:');
    byIdentity.set(key, materiallyDisagrees(current, result) && !selectedIsAuthoritativeCatalog
      ? {
          ...selected,
          needsReview: true,
          reason: 'Nutrition providers disagree for this serving. Review the selected record before saving.',
        }
      : selected);
  }
  return [...byIdentity.values()];
}

function identityTier(score: number) {
  if (score >= 110) return 3;
  if (score >= 88) return 2;
  return 1;
}

function identityMatchScore(query: string, result: FoodSearchResult) {
  // Appending the brand to a full product name turns an exact match into a prefix.
  if (result.name.toLowerCase() === query.toLowerCase()) return 120;
  return searchScore(query, `${result.name} ${result.brand ?? ''} ${result.restaurant ?? ''}`) ?? 0;
}

function resultMatchesSavedItem(result: FoodSearchResult, item: ParsedFoodItem) {
  const resultItem = result.items[0];
  if (resultItem?.catalog_food_id && item.catalog_food_id && resultItem.catalog_food_id === item.catalog_food_id) {
    return true;
  }

  const resultName = normalizeSearchText(result.name);
  const itemName = normalizeSearchText(item.food_name);
  if (!resultName || !itemName) return false;
  return resultName === itemName || resultName.includes(itemName) || itemName.includes(resultName);
}

function learnedPreferenceScore(
  result: FoodSearchResult,
  favoriteMeals: FavoriteMealSummary[],
  recentMeals: FavoriteMealSummary[],
) {
  let score = result.sourceLabel === 'Favorite' ? 60 : result.sourceLabel === 'Recent' ? 30 : 0;
  let favoriteMatches = 0;
  let recentMatches = 0;

  for (const meal of favoriteMeals) {
    if (meal.items?.some((item) => resultMatchesSavedItem(result, item))) {
      favoriteMatches += 1;
      score += 24;
    }
  }

  recentMeals.forEach((meal, index) => {
    if (meal.items?.some((item) => resultMatchesSavedItem(result, item))) {
      recentMatches += 1;
      score += Math.max(6, 18 - index);
    }
  });

  const sourceName = normalizeSearchText(result.sourceName ?? '');
  const choseSameSource = sourceName.length > 0 && [...favoriteMeals, ...recentMeals].some((meal) =>
    meal.items?.some((item) => resultMatchesSavedItem(result, item) && normalizeSearchText(item.source_name ?? '') === sourceName),
  );
  if (choseSameSource) score += 8;

  const reason = favoriteMatches > 0 || result.sourceLabel === 'Favorite'
    ? 'Preferred from your confirmed meals.'
    : recentMatches > 0 || result.sourceLabel === 'Recent'
      ? 'Recently logged with this serving.'
      : null;

  return { score, reason };
}

export function rankFoodSearchResultsByUserHistory({
  query,
  results,
  favoriteMeals,
  recentMeals,
}: {
  query: string;
  results: FoodSearchResult[];
  favoriteMeals: FavoriteMealSummary[];
  recentMeals: FavoriteMealSummary[];
}) {
  const requested = normalizeFoodQuery(query);
  return results
    .map((result, index) => {
      const identityScore = identityMatchScore(query, result);
      return {
        result, index, identityScore,
        tier: identityTier(identityScore),
        unnamedChain: result.sourceType === 'OFFICIAL_RESTAURANT' && Boolean(result.brand) && !queryNamesChain(query, result.brand!),
        // "8 count grilled nuggets" is not the 12 count, and "large lemonade" is not the medium.
        menuConflict: result.sourceType === 'OFFICIAL_RESTAURANT' && result.items.some(item => {
          const food = item.catalog_food_id ? findCatalogFoodById(item.catalog_food_id) : null;
          return Boolean(food && conflictsWithMenuSize(query, food));
        }),
        servingScore: servingCompatibilityScore(requested, result),
        servingQualityScore: implicitServingQualityScore(requested, result),
        preference: learnedPreferenceScore(result, favoriteMeals, recentMeals),
      };
    })
    .sort((left, right) =>
      Number(left.menuConflict) - Number(right.menuConflict)
      || right.tier - left.tier
      // A chain's menu row still lists for "plain bagel", but after the plain food unless the chain was named.
      || Number(left.unnamedChain) - Number(right.unnamedChain)
      || right.servingScore - left.servingScore
      || right.servingQualityScore - left.servingQualityScore
      || right.identityScore - left.identityScore
      || right.preference.score - left.preference.score
      || sourceStrength(right.result) - sourceStrength(left.result)
      || right.result.confidenceScore - left.result.confidenceScore
      || left.index - right.index,
    )
    .map(({ result, preference }) => ({
      ...result,
      reason: result.reason ?? preference.reason,
    }));
}

function unnamedChainFood(food: SearchCatalogFood, query: string) {
  return getNutritionSourceById(food.sourceId)?.sourceType === 'OFFICIAL_RESTAURANT' && Boolean(food.brand) && !queryNamesChain(query, food.brand!);
}

function implicitServingQualityScore(requested: NormalizedFoodQuery, result: FoodSearchResult) {
  if (requested.quantity !== 1 || requested.quantityUnit) return 0;

  const item = result.items[0];
  if (!item || result.items.length !== 1) return -20;
  const unit = normalizeServingUnit(item.unit);
  const quantity = Number(item.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) return -120;
  if (item.review_status === 'required' || item.confidence_label === 'Needs Review') return -80;
  if (unit === 'g' && quantity < 10) return -100;
  if (unit === 'oz' && quantity < 0.25) return -100;
  if (item.nutrition_basis?.type === 'per_100g' && unit === 'g' && quantity === 100) return -12;
  if (isCountableServingUnit(unit)) {
    return 30;
  }
  return 0;
}

function servingCompatibilityScore(requested: NormalizedFoodQuery, result: FoodSearchResult) {
  const hasExplicitServing = requested.quantity !== 1 || Boolean(requested.quantityUnit);
  if (!hasExplicitServing) return 0;

  const item = result.items[0];
  if (!item) return -80;
  const requestedUnit = normalizeServingUnit(requested.quantityUnit ?? requested.unitHint);
  const resultUnit = normalizeServingUnit(item.unit);
  const resultQuantity = Number(item.quantity);
  const quantityMatches = Number.isFinite(resultQuantity) && Math.abs(resultQuantity - requested.quantity) < 0.001;
  const unitMatches = !requestedUnit || requestedUnit === resultUnit;

  if (quantityMatches && unitMatches) return 80;
  if (quantityMatches) return 20;
  return -80;
}

// Catalog aliases stay server-side; the identity check accepts a record when any alias names the food.
const catalogAliasesById = new Map<string, string[]>();

export function catalogFoodToSearchResult(food: SearchCatalogFood, query?: ReturnType<typeof normalizeFoodQuery>): FoodSearchResult {
  catalogAliasesById.set(`catalog:${food.id}`, food.aliases ?? []);
  // "8 count nuggets" asks for the 8 count, not eight 12 counts.
  const otherSize = Boolean(query && conflictsWithMenuSize(query.rawText, food));
  const hasRequestedAmount = !otherSize && (Boolean(query?.quantityUnit) || (query?.quantity ?? 1) !== 1);
  const quantity = hasRequestedAmount ? query?.quantity ?? food.servingQuantity : food.servingQuantity;
  const unit = hasRequestedAmount ? query?.quantityUnit ?? query?.unitHint ?? food.servingUnit : food.servingUnit;
  const item = (hasRequestedAmount ? cannedDrinkOunces(food, quantity, unit) : null) ?? scaleCatalogFood(food, quantity, unit);
  const estimated = isEstimatedItem(item);
  const source = getNutritionSourceById(food.sourceId);
  const sourceLabel = labelForTrustedItem(item, food.brand ?? source?.brand ?? null);
  const result: FoodSearchResult = {
    id: `catalog:${food.id}`,
    name: food.canonicalName,
    brand: food.brand ?? source?.brand ?? null,
    restaurant: item.source_type === 'OFFICIAL_RESTAURANT' ? food.brand ?? source?.brand ?? null : null,
    sourceLabel,
    sourceType: item.source_type ?? null,
    sourceName: item.source_name ?? source?.name ?? null,
    providerId: item.provider_used ?? (item.source_type === 'OFFICIAL_RESTAURANT' ? 'local-verified-catalog' : food.sourceId),
    servingQuantity: item.quantity,
    servingUnit: item.unit,
    calories: Math.round(item.calories),
    protein: Math.round(item.protein),
    carbs: Math.round(item.carbs),
    fat: Math.round(item.fat),
    barcode: food.barcode ?? food.barcodes?.[0] ?? null,
    mealType: 'snack',
    confidenceScore: 1,
    estimated,
    needsReview: estimated || item.review_status === 'required' || item.confidence_label === 'Needs Review',
    reason: item.review_status === 'required' ? item.notes ?? 'Review the requested serving before saving.' : null,
    sourceReusableMealId: null,
    items: [item],
  };
  // "chicken breast" means a whole breast; a per-ounce record would log about a sixth of it.
  const namesWholeItem = (query?.unitHint && !isWeightUnit(query.unitHint))
    || /\b(?:breasts?|thighs?|drumsticks?|fillets?|filets?|steaks?|chops?|patty|patties|burgers?|wings?)\b/.test(query?.searchText ?? '');
  if (!hasRequestedAmount && isWeightUnit(food.servingUnit) && namesWholeItem) {
    const portionReason = `This record is per ${food.servingQuantity} ${food.servingUnit}. Set how much you had before saving.`;
    return {
      ...result,
      needsReview: true,
      reason: portionReason,
      items: result.items.map((entry) => ({
        ...entry,
        confidence_label: entry.confidence_label === 'Estimated' ? 'Estimated' as const : 'Needs Review' as const,
        review_status: 'required' as const,
        notes: [entry.notes, portionReason].filter(Boolean).join(' '),
      })),
    };
  }
  return result;
}

function isWeightUnit(unit: string | null | undefined) {
  return /^(?:g|grams?|oz|ounces?|lb|lbs|pounds?|kg)$/i.test(unit?.trim() ?? '');
}

export function customFoodToSearchResult(food: CustomFoodSummary): FoodSearchResult {
  const source = firstItemSource(food.items);
  return {
    id: food.id,
    name: food.name,
    brand: food.brand,
    restaurant: null,
    sourceLabel: labelForItems('Custom', food.items),
    sourceType: source.sourceType,
    sourceName: source.sourceName,
    providerId: source.providerId,
    servingQuantity: food.servingQuantity,
    servingUnit: food.servingUnit,
    calories: food.calories,
    protein: food.protein,
    carbs: food.carbs,
    fat: food.fat,
    barcode: food.barcode,
    mealType: 'snack',
    confidenceScore: 1,
    estimated: food.items.some(isEstimatedItem),
    needsReview: food.items.some(isEstimatedItem),
    reason: null,
    sourceReusableMealId: null,
    items: food.items,
  };
}

function reusableMealToSearchResult(meal: FavoriteMealSummary, label: FoodSearchSourceLabel): FoodSearchResult | null {
  if (!meal.items?.length) return null;
  const source = firstItemSource(meal.items);
  const estimated = meal.items.some(isEstimatedItem);
  return {
    id: `${label.toLowerCase()}:${meal.id}`,
    name: meal.title,
    brand: null,
    restaurant: null,
    sourceLabel: labelForItems(label, meal.items),
    sourceType: source.sourceType,
    sourceName: source.sourceName,
    providerId: source.providerId,
    servingQuantity: 1,
    servingUnit: 'meal',
    calories: meal.totalCalories,
    protein: Math.round(meal.totalProtein),
    carbs: Math.round(meal.items.reduce((sum, item) => sum + item.carbs, 0)),
    fat: Math.round(meal.items.reduce((sum, item) => sum + item.fat, 0)),
    barcode: null,
    mealType: meal.mealType,
    confidenceScore: meal.confidenceScore ?? 0.82,
    estimated,
    needsReview: estimated,
    reason: null,
    sourceReusableMealId: label === 'Favorite' ? meal.id : null,
    items: meal.items,
  };
}

export function buildFoodSearchResults({
  query,
  customFoods,
  favoriteMeals,
  recentMeals,
  catalogFoods,
  requestedQuery,
}: {
  query: string;
  customFoods: CustomFoodSummary[];
  favoriteMeals: FavoriteMealSummary[];
  recentMeals: FavoriteMealSummary[];
  catalogFoods?: SearchCatalogFood[];
  requestedQuery?: NormalizedFoodQuery;
}) {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const results: FoodSearchResult[] = [];
  const identityQuery = normalizeFoodQuery(trimmed);
  const normalizedQuery = requestedQuery ?? identityQuery;
  const identityQueries = [...new Map([trimmed, identityQuery.searchText, identityQuery.matchedQuery]
    .filter(Boolean)
    .map(prepareSearchText)
    .map((prepared) => [prepared.normalized, prepared])).values()];
  const matchesIdentity = (value: string) => {
    const prepared = prepareSearchText(value);
    return identityQueries.some((query) => preparedSearchScore(query, prepared) !== null);
  };
  const foodName = readAmount(trimmed).name;
  results.push(
    ...searchCatalog(catalogFoods)
      .map(({ food, candidates }) => ({ food, score: catalogSearchScore(identityQueries, candidates) }))
      .filter((candidate): candidate is { food: SearchCatalogFood; score: number } => candidate.score !== null)
      .filter(({ food }) => !plainWordsForLabel(food, foodName))
      // At the same score the plain food comes before an unnamed chain's row, so six chain rows can't crowd it out.
      .sort((left, right) => right.score - left.score
        || Number(unnamedChainFood(left.food, trimmed)) - Number(unnamedChainFood(right.food, trimmed))
        || left.food.canonicalName.localeCompare(right.food.canonicalName))
      .slice(0, 6)
      .map((candidate) => catalogFoodToSearchResult(candidate.food, normalizedQuery)),
  );

  results.push(
    ...customFoods
      .filter((food) => matchesIdentity(`${food.name} ${food.brand ?? ''}`))
      .map(customFoodToSearchResult),
  );

  results.push(
    ...favoriteMeals
      .filter((meal) => matchesIdentity(`${meal.title} ${meal.rawText ?? ''}`))
      .map((meal) => reusableMealToSearchResult(meal, 'Favorite'))
      .filter((result): result is FoodSearchResult => Boolean(result)),
  );

  results.push(
    ...recentMeals
      .filter((meal) => matchesIdentity(`${meal.title} ${meal.rawText ?? ''}`))
      .map((meal) => reusableMealToSearchResult(meal, 'Recent'))
      .filter((result): result is FoodSearchResult => Boolean(result)),
  );

  return rankFoodSearchResultsByUserHistory({
    query: trimmed,
    results: dedupeResults(results).map((result) => applyRequestedModifiers(result, normalizedQuery.requestedModifiers)),
    favoriteMeals,
    recentMeals,
  }).slice(0, 12);
}

export function verifiedCatalogFoodsForLookup() {
  return getCatalogFoods() as SearchCatalogFood[];
}

/**
 * True when the database record itself is the modified product, e.g. "Mayonnaise, light" for
 * "light mayo" or "Garden salad, without dressing" for "salad no dressing".
 */
function recordNameCoversModifier(recordName: string, modifier: string) {
  const name = normalizeSearchText(recordName).replace(/\bsugar free\b/g, 'sugarfree');
  const [prefix, ...rest] = normalizeSearchText(modifier).split(' ');
  const target = rest.join(' ').replace(/\bmayo\b/g, 'mayonnaise');
  if (modifier === 'sugar free') return /\b(?:sugarfree|zero sugar|diet)\b/.test(name);
  if (prefix === 'light') return /\b(?:light|lite)\b/.test(name) && (!target || name.includes(target));
  if (prefix === 'no' && target) {
    return new RegExp(`\\b(?:without|no)\\s+${target}\\b|\\b${target}\\s*free\\b`).test(name);
  }
  return false;
}

function applyRequestedModifiers(result: FoodSearchResult, modifiers: string[]) {
  if (!modifiers.length) return result;
  const reason = 'Nutrition for the requested changes was not verified. Review the base food and modifiers before saving.';
  const items = result.items.map((item) => {
    const covered = ['official_component', 'deterministic_database'].includes(item.modifier_resolution ?? '')
      && modifiers.every((modifier) => item.requested_modifiers?.includes(modifier));
    const requested_modifiers = [...new Set([...(item.requested_modifiers ?? []), ...modifiers])];
    if (covered) return { ...item, requested_modifiers };
    if (modifiers.every((modifier) => recordNameCoversModifier(`${result.name} ${item.food_name}`, modifier))) {
      return { ...item, requested_modifiers, modifier_resolution: 'deterministic_database' as const };
    }
    return {
      ...item,
      requested_modifiers,
      modifier_resolution: 'unresolved' as const,
      review_status: 'required' as const,
      confidence_label: isEstimatedItem(item) ? 'Estimated' as const : 'Needs Review' as const,
      is_trusted: false,
      notes: [...new Set([item.notes, reason].filter(Boolean))].join(' '),
    };
  });
  const unresolved = items.some((item) => item.modifier_resolution === 'unresolved');
  return {
    ...result,
    items,
    needsReview: result.needsReview || unresolved,
    confidenceScore: unresolved ? Math.min(result.confidenceScore, 0.65) : result.confidenceScore,
    sourceLabel: unresolved && !result.estimated ? 'Database match' as const : result.sourceLabel,
    reason: unresolved ? [result.reason, reason].filter(Boolean).join(' ') : result.reason,
  };
}

export function resetFoodSearchCaches() {
  resolverCache.clear();
  rankingCache.clear();
}

function logFoodSearchDebug(message: string, metadata?: Record<string, unknown>) {
  if (process.env.NODE_ENV === 'production' || process.env.FOOD_SEARCH_DEBUG !== '1') {
    return;
  }
  console.info('[food-search]', message, metadata ?? {});
}

export function createFoodSearchDiagnostics(query: string): FoodSearchDiagnostics {
  return {
    query: query.slice(0, 180),
    normalizedQuery: query.slice(0, 180),
    queryVariants: [],
    providers: [],
    mergedCandidateCount: 0,
    rejectedCandidateCount: 0,
    finalCandidateCount: 0,
    winningCandidate: null,
    totalDurationMs: 0,
  };
}

function foodSearchAiTimeoutMs() {
  const parsed = Number(process.env.OPENAI_FOOD_SEARCH_TIMEOUT_MS?.trim());
  return Number.isFinite(parsed) && parsed >= 500 && parsed <= 10_000 ? Math.round(parsed) : 2_500;
}

export async function defaultResolveQuery(input: { rawQuery: string }) {
  const apiKey = getServerOpenAIApiKey();
  if (!apiKey) return null;

  const model = getFoodSearchModel();
  logFoodSearchDebug('resolver invoked', { model });
  const client = new OpenAI({ apiKey, timeout: foodSearchAiTimeoutMs(), maxRetries: 0 });
  const completion = await client.chat.completions.create({
    model,
    temperature: 0,
    seed: 7,
    max_tokens: 700,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content:
          'Resolve food search text into structured search intent only. Never provide nutrition facts. Return JSON with normalizedQuery, aliases, brandIntent, restaurantIntent, servingHint, amountHint, modifiers, category, confidence, needsDatabaseLookup, shouldAskClarification, clarificationQuestion.',
      },
      {
        role: 'user',
        content: JSON.stringify({ rawQuery: input.rawQuery }),
      },
    ],
  });

  const parsed = resolverOutputSchema.safeParse(JSON.parse(completion.choices[0]?.message?.content ?? '{}'));
  return parsed.success ? parsed.data : null;
}

export async function defaultRankCandidates(input: FoodSearchRankingInput) {
  const apiKey = getServerOpenAIApiKey();
  if (!apiKey) return null;

  const model = process.env.OPENAI_FOOD_SEARCH_MODEL ?? process.env.OPENAI_MEAL_MODEL ?? 'gpt-4.1-mini';
  logFoodSearchDebug('ranking invoked', { model, candidateCount: input.candidates.length });
  const client = new OpenAI({ apiKey, timeout: foodSearchAiTimeoutMs(), maxRetries: 0 });
  const completion = await client.chat.completions.create({
    model,
    temperature: 0,
    seed: 7,
    max_tokens: 700,
    response_format: { type: 'json_object' },
    messages: [
      {
        role: 'system',
        content:
          'Rank food search candidates for the user query. You may reorder candidates, add a reason, or ask one clarification. Never change nutrition, source labels, or candidate IDs. Return JSON with orderedCandidateIds, bestCandidateId, confidence, reason, shouldAskClarification, clarificationQuestion.',
      },
      {
        role: 'user',
        content: JSON.stringify(input),
      },
    ],
  });

  const parsed = rankingOutputSchema.safeParse(JSON.parse(completion.choices[0]?.message?.content ?? '{}'));
  return parsed.success ? parsed.data : null;
}

async function resolveWithCache(rawQuery: string, ai: FoodSearchAiClient | undefined, cache: FoodSearchCacheState) {
  const key = cacheKey(rawQuery);
  if (resolverCache.has(key)) {
    cache.resolverHit = true;
    logFoodSearchDebug('resolver cache hit');
    return resolverCache.get(key) ?? null;
  }

  logFoodSearchDebug('resolver cache miss');
  const resolver = ai?.resolveQuery ?? defaultResolveQuery;
  try {
    const output = await resolver({ rawQuery });
    const parsed = resolverOutputSchema.safeParse(output);
    const resolved = parsed.success ? parsed.data : null;
    // Only remember real answers. A timeout, a rate-limited request or AI being off returns null,
    // and caching that would turn the resolver off for this query until the server restarts.
    if (resolved) resolverCache.set(key, resolved);
    return resolved;
  } catch {
    return null;
  }
}

function searchQueries(originalQuery: string, resolver: FoodSearchResolverOutput | null) {
  const deterministic = normalizeFoodQuery(originalQuery);
  const deterministicTokens = normalizeSearchText(deterministic.searchText).split(' ').filter(Boolean);
  const compact = compactSearchText(deterministic.searchText);
  const useCompactVariant = deterministicTokens.length === 2
    && deterministicTokens[0]!.length <= 3
    && deterministicTokens[1]!.length <= 4
    && compact.length <= 8;
  const values = [
    originalQuery,
    deterministic.searchText,
    deterministic.matchedQuery,
    useCompactVariant ? compact : null,
    // "spagetti" -> spaghetti, "chkn tenders" -> chicken tenders: before any AI.
    correctFoodQuery(originalQuery),
    resolver?.normalizedQuery,
    ...(resolver?.aliases ?? []),
  ]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value && value.length >= 2));

  const seen = new Set<string>();
  return values.filter((value) => {
    const key = normalizeSearchText(value);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 5);
}

function providerResultToSearchResult(
  response: ParsedMealResponse,
  providerId: string,
  matchedQuery: string,
  resolver: FoodSearchResolverOutput | null,
  deterministicModifiers: string[],
  requestedQuery: NormalizedFoodQuery,
): FoodSearchResult | null {
  if (response.needs_clarification || !response.items.length) return null;

  const resolverModifiers = [...new Set([...deterministicModifiers, ...(resolver?.modifiers ?? [])])];
  let items = response.items;
  const firstUnreviewed = items[0];
  const hasExplicitServing = requestedQuery.quantity !== 1 || Boolean(requestedQuery.quantityUnit);
  const implicitUnit = normalizeServingUnit(firstUnreviewed?.unit);
  const implicitQuantity = Number(firstUnreviewed?.quantity ?? 0);
  const ambiguousImplicitServing = !hasExplicitServing
    && items.length === 1
    && Number.isFinite(implicitQuantity)
    && ((implicitUnit === 'g' && implicitQuantity < 10) || (implicitUnit === 'oz' && implicitQuantity < 0.25));
  const servingReviewReason = ambiguousImplicitServing
    ? 'The provider returned an unusually small weight instead of a clear serving. Review the package serving before saving.'
    : null;
  if (servingReviewReason) {
    items = items.map((item) => ({
      ...item,
      is_trusted: false,
      confidence_label: 'Needs Review' as const,
      review_status: 'required' as const,
      notes: [item.notes, servingReviewReason].filter(Boolean).join(' '),
    }));
  }
  const first = items[0];
  if (!first) return null;
  const reviewReason = servingReviewReason
    ?? (first.review_status === 'required' ? first.notes ?? 'Review the requested serving before saving.' : null);

  const name = items.length === 1 ? first.food_name : matchedQuery;
  const estimated = items.some(isEstimatedItem);
  const sourceLabel = estimated ? 'Estimated' : labelForTrustedItem(first, resolver?.brandIntent ?? null);
  const sourceName = first.source_name ?? null;
  const servingQuantity = items.length === 1 ? first.quantity : 1;
  const servingUnit = items.length === 1 ? first.unit : 'meal';
  const calories = roundedTotal(items, 'calories');
  const restaurant = inferRestaurant(name, first, resolver?.restaurantIntent ?? null);
  const brand = restaurant ? null : resolver?.brandIntent ?? null;
  const providerCandidateIdentity = first.providerCandidateId
    ?? first.sourceId
    ?? `${normalizeSearchText(name)}:${calories}:${servingQuantity}:${normalizeSearchText(servingUnit)}`;

  return applyRequestedModifiers({
    id: `provider:${first.provider_used ?? providerId}:${normalizeSearchText(String(providerCandidateIdentity))}`,
    name,
    brand,
    restaurant,
    sourceLabel,
    sourceType: first.source_type ?? null,
    sourceName,
    providerId: first.provider_used ?? providerId,
    servingQuantity,
    servingUnit,
    calories,
    protein: roundedTotal(items, 'protein'),
    carbs: roundedTotal(items, 'carbs'),
    fat: roundedTotal(items, 'fat'),
    barcode: null,
    mealType: response.meal_type,
    confidenceScore: response.confidence_score,
    estimated,
    needsReview: estimated
      || response.confidence_score < 0.72
      || items.some((item) => item.confidence_label === 'Needs Review' || item.review_status === 'required'),
    reason: reviewReason,
    sourceReusableMealId: null,
    items,
  }, resolverModifiers);
}

async function searchProviders(
  queries: string[],
  providers: NutritionLookupProvider[],
  unavailable: Set<NutritionLookupProvider>,
  resolver: FoodSearchResolverOutput | null,
  requestedQuery: NormalizedFoodQuery,
  mealType: ParsedMealResponse['meal_type'],
  trace?: FoodPipelineTrace,
  diagnostics?: FoodSearchDiagnostics,
  deterministicModifiers: string[] = [],
) {
  const providerResults = await Promise.all(providers.map(async (provider) => {
    const status = provider.getStatus?.() ?? { configured: true };
    if (!status.configured) {
      diagnostics?.providers.push({
        provider: provider.id,
        configured: false,
        attempted: false,
        outcome: 'not_configured',
        candidateCount: 0,
        queryCount: 0,
        durationMs: 0,
        httpStatus: null,
        reason: status.reason ?? 'not_configured',
      });
      return [];
    }
    if (provider.capabilities?.search === false) {
      diagnostics?.providers.push({
        provider: provider.id,
        configured: true,
        attempted: false,
        outcome: 'unsupported',
        candidateCount: 0,
        queryCount: 0,
        durationMs: 0,
        httpStatus: null,
        reason: 'search_not_supported',
      });
      return [];
    }

    const startedAt = Date.now();
    let queryCount = 0;
    let failure: NutritionProviderError | null = null;

    for (const query of queries) {
      queryCount += 1;
      const identityQuery = normalizeFoodQuery(query);
      const normalizedQuery: NormalizedFoodQuery = {
        ...identityQuery,
        rawText: requestedQuery.rawText,
        normalizedText: requestedQuery.normalizedText,
        quantity: requestedQuery.quantity,
        quantityUnit: requestedQuery.quantityUnit,
        unitHint: requestedQuery.unitHint ?? identityQuery.unitHint,
        brandHint: requestedQuery.brandHint ?? resolver?.brandIntent ?? identityQuery.brandHint,
        requestedModifiers: requestedQuery.requestedModifiers,
      };
      try {
        const context = {
          text: query,
          mealType,
          normalizedQuery,
          trace,
        };
        const responses = provider.searchCandidates
          ? await provider.searchCandidates(context)
          : [await provider.lookup(context)].filter((response): response is ParsedMealResponse => Boolean(response));
        const results = responses
          .map((response) => providerResultToSearchResult(response, provider.id, query, resolver, deterministicModifiers, requestedQuery))
          .filter((result): result is FoodSearchResult => Boolean(result));
        if (results.length) {
          diagnostics?.providers.push({
            provider: provider.id,
            configured: true,
            attempted: true,
            outcome: 'matched',
            candidateCount: results.length,
            queryCount,
            durationMs: Date.now() - startedAt,
            httpStatus: null,
            reason: null,
          });
          return results;
        }
      } catch (error) {
        failure = error instanceof NutritionProviderError
          ? error
          : new NutritionProviderError('unknown_provider_failure');
        // Search should fail soft when any provider is unavailable.
        // Changing the phrasing cannot fix authorization or quota failures.
        if (['unauthorized', 'forbidden', 'rate_limited', 'quota_exhausted'].includes(failure.category)) {
          unavailable.add(provider);
        }
        if (failure.category !== 'invalid_request') break;
      }
    }

    diagnostics?.providers.push({
      provider: provider.id,
      configured: true,
      attempted: true,
      outcome: failure ? 'failed' : 'no_match',
      candidateCount: 0,
      queryCount,
      durationMs: Date.now() - startedAt,
      httpStatus: failure?.status ?? null,
      reason: failure?.category ?? null,
    });
    return [];
  }));

  return dedupeResults(providerResults.flat());
}

function needsRanking(query: string, resolver: FoodSearchResolverOutput | null, candidates: FoodSearchResult[]) {
  if (candidates.length < 2) return false;
  if (candidates[0]?.providerId === 'usda-table') return false;
  if (resolver?.category === 'restaurant' || resolver?.category === 'branded') return true;
  if (resolver?.modifiers.length || resolver?.servingHint || resolver?.amountHint) return true;
  if (tokens(query).some((token) => candidates.every((candidate) => !normalizeSearchText(candidate.name).includes(token)))) return true;
  if (new Set(candidates.map((candidate) => identityTier(identityMatchScore(query, candidate)))).size > 1) return true;
  return candidates.some((candidate) => candidate.confidenceScore < 0.86);
}

function rankingSignature(normalizedQuery: string, candidates: FoodSearchResult[]) {
  return `${normalizeSearchText(normalizedQuery)}::${candidates
    .map((candidate) => `${candidate.id}:${candidate.calories}:${candidate.protein}:${candidate.carbs}:${candidate.fat}`)
    .sort()
    .join('|')}`;
}

async function rankWithCache(
  originalQuery: string,
  resolver: FoodSearchResolverOutput | null,
  candidates: FoodSearchResult[],
  ai: FoodSearchAiClient | undefined,
  cache: FoodSearchCacheState,
) {
  const normalizedQuery = resolver?.normalizedQuery ?? originalQuery;
  const key = JSON.stringify([cacheKey(originalQuery), rankingSignature(normalizedQuery, candidates)]);
  if (rankingCache.has(key)) {
    cache.rankingHit = true;
    logFoodSearchDebug('ranking cache hit');
    return rankingCache.get(key) ?? null;
  }

  logFoodSearchDebug('ranking cache miss');
  const ranker = ai?.rankCandidates ?? defaultRankCandidates;
  const input: FoodSearchRankingInput = {
    originalQuery,
    resolver,
    candidates: candidates.map((candidate) => ({
      id: candidate.id,
      name: candidate.name,
      brand: candidate.brand,
      restaurant: candidate.restaurant,
      serving: `${candidate.servingQuantity} ${candidate.servingUnit}`.trim(),
      calories: candidate.calories,
      protein: candidate.protein,
      carbs: candidate.carbs,
      fat: candidate.fat,
      source: candidate.sourceLabel,
      providerConfidence: candidate.confidenceScore,
    })),
  };

  try {
    const output = await ranker(input);
    const parsed = rankingOutputSchema.safeParse(output);
    const ranking = parsed.success ? parsed.data : null;
    if (ranking) rankingCache.set(key, ranking);
    return ranking;
  } catch {
    return null;
  }
}

function applyRanking(candidates: FoodSearchResult[], ranking: FoodSearchRankingOutput | null) {
  if (!ranking?.orderedCandidateIds.length) {
    return candidates;
  }

  const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]));
  const ranked = ranking.orderedCandidateIds
    .map((id) => byId.get(id))
    .filter((candidate): candidate is FoodSearchResult => Boolean(candidate))
    .map((candidate, index) => ({
      ...candidate,
      reason: index === 0 ? ranking.reason ?? candidate.reason : candidate.reason,
    }));
  const rankedIds = new Set(ranked.map((candidate) => candidate.id));
  return [...ranked, ...candidates.filter((candidate) => !rankedIds.has(candidate.id))];
}

function identityExempt(result: FoodSearchResult) {
  // The user's own foods and meals and labeled estimates are not database guesses. A database
  // record marked for review (its serving couldn't be converted) is still a database guess: it
  // used to skip this check and jump ahead of the right food ("1 cup rice" -> Rice cake).
  return (result.estimated && !result.needsReview)
    || result.sourceLabel === 'Custom'
    || result.sourceLabel === 'Favorite'
    || result.sourceLabel === 'Recent';
}

/**
 * Last check before results leave search: a record that is not the food the user named is never
 * shown first as a confident match. Clean records move ahead of ones that fail identity, and the
 * failing ones are marked for review with a plain reason.
 */
export function enforceFoodIdentity(query: string, results: FoodSearchResult[]) {
  if (!results.length || /^\d{8,14}$/.test(query.trim())) return results;
  const checked = results.map((result) => {
    if (identityExempt(result)) return { result, violations: [] as IdentityViolation[] };
    const brand = result.brand ?? result.restaurant;
    const violations = foodIdentityViolations(query, result.name, brand);
    if (!violations.length) return { result, violations };
    // A curated catalog alias can vouch for wording ("coke" for "Coca-Cola"), but never for a
    // different form, variant, preparation or brand that the record's own name reveals.
    const aliases = catalogAliasesById.get(result.id) ?? [];
    const aliasCovers = aliases.some((alias) => !foodIdentityViolations(query, alias).length);
    const remaining = aliasCovers
      ? violations.filter((violation) => !violation.detail.startsWith('record does not mention'))
      : violations;
    return { result, violations: remaining };
  });
  const clean = checked.filter((entry) => !entry.violations.length).map((entry) => entry.result);
  const flagged = checked.filter((entry) => entry.violations.length).map(({ result, violations }) => {
    const reason = identityReviewReason(violations);
    return {
      ...result,
      needsReview: true,
      reason: reason ?? result.reason,
      items: result.items.map((item) => ({
        ...item,
        confidence_label: item.confidence_label === 'Estimated' ? 'Estimated' as const : 'Needs Review' as const,
        review_status: 'required' as const,
        ...(item.is_trusted ? { is_trusted: false } : {}),
        notes: reason && item.notes?.includes(reason) ? item.notes : [item.notes, reason].filter(Boolean).join(' '),
      })),
    };
  });
  return [...clean, ...flagged];
}

/** Calories that can't come from the record's own macros (Funyuns: 68 kcal with 14 g carbs and 5 g fat). */
export { hasImpossibleMacros };

function fuzzyContains(haystack: string, needle: string, tokens?: string[]) {
  // Short needles hide inside unrelated words ("ikes" in "jerseymikes"), so only long ones count.
  if (needle.length < 6) return false;
  if (tokens?.length ? compactIncludesAtWord(haystack, tokens, needle) : haystack.includes(needle)) return true;
  // A near-spelling must also start at a word or stay inside one: "salmon" is not in "snickers almond".
  const spans: [number, number][] = [];
  let cursor = 0;
  for (const token of tokens ?? []) {
    const at = haystack.indexOf(token, cursor);
    if (at < 0) continue;
    spans.push([at, at + token.length]);
    cursor = at + token.length;
  }
  const spanOk = (start: number, end: number) => !spans.length || start === 0
    || spans.some(([from, to]) => start === from || (start >= from && end <= to));
  // Two edits (a swapped pair: "mcdonlads") only for long needles.
  const allowed = needle.length >= 8 ? 2 : 1;
  for (let length = needle.length - 1; length <= needle.length + 1; length += 1) {
    for (let start = 0; start + length <= haystack.length; start += 1) {
      if (spanOk(start, start + length) && editDistance(haystack.slice(start, start + length), needle) <= allowed) return true;
    }
  }
  return false;
}

/** Loose coverage for typos and half-typed words: "chikfila nugs" covers "Chick-fil-A Nuggets". */
function looselyCovers(queryToken: string, candidateTokens: string[], candidateCompact: string) {
  const root = queryToken.length > 3 ? queryToken.replace(/s$/, '') : queryToken;
  return candidateTokens.some((token) => token === queryToken
    || (root.length >= 3 && token.startsWith(root))
    || (token.length >= 3 && queryToken.startsWith(token) && queryToken.length - token.length <= 2)
    || fuzzyTokenMatches(queryToken, token)
    || (queryToken.length >= 7 && Math.abs(queryToken.length - token.length) <= 1 && editDistance(queryToken, token) <= 2))
    || fuzzyContains(candidateCompact, queryToken, candidateTokens);
}

/** Query words that only describe size, amount or a generic food class. */
const looseCoverageFillers = new Set([
  ...queryStopTokens, 'my', 'some', 'small', 'medium', 'large', 'big', 'little', 'regular', 'extra',
  'bar', 'bars', 'candy', 'drink', 'shake', 'snack', 'protein', 'sauce', 'original', 'classic', 'flavor',
  'flavored', 'size', 'box', 'pack', 'packet', 'bottle', 'piece', 'pieces', 'fillet', 'filet', 'portion',
  'item', 'items', 'each',
]);

/**
 * Last check before the list leaves search, run on every phrasing of the query (what the user typed,
 * the deterministic normalization and the AI resolver's) so a typo doesn't count against a record:
 * - A record that covers half or less of the distinctive words is a different food and is dropped
 *   ("Mike and Ikes" is not Jersey Mike's Turkey Sub; "white claw" is not white bread). An empty
 *   list beats a wrong one.
 * - A record that fails the identity firewall stays, but marked for review and below clean ones.
 * - A record whose label math is impossible is marked for review.
 * The last word may be half typed, so it counts as covered by any record word it starts.
 */
/**
 * Words in what the person typed that name a brand or product line and that the record doesn't
 * carry. Matching is strict (plural, a joined spelling, or the half-typed last word); a typo only
 * passes when it is a typo of a brand the lexicon knows and the record carries ("mcdonlads").
 */
/** Edit distance where swapping two neighboring letters ("cheeots", "coek") counts as one edit. */
function swapEditDistance(left: string, right: string) {
  const rows = Array.from({ length: left.length + 1 }, (_, i) => Array.from({ length: right.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= left.length; i += 1) {
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      rows[i]![j] = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) rows[i]![j] = Math.min(rows[i]![j]!, rows[i - 2]![j - 2]! + 1);
    }
  }
  return rows[left.length]![right.length]!;
}

function unaskedCrowdProduct(query: string, result: FoodSearchResult) {
  // Crowd-sourced records, and USDA branded records (they carry a brand owner), are one company's product.
  // USDA branded records put the company in the brand field or at the start of the name.
  const usda = (result.providerId ?? '').includes('usda') && (Boolean(result.brand) || /\b(?:inc|llc|corp|corporation|company|ltd)\b/i.test(result.name));
  if ((result.sourceLabel !== 'Database match' && !usda) || detectBrands(query).length) return false;
  const typed = new Set(normalizeBrandText(query).trim().split(' '));
  const typedWords = normalizeBrandText(query).trim().split(' ');
  const lastTyped = typedWords[typedWords.length - 1] ?? '';
  const said = (word: string) => typed.has(word) || typed.has(word.replace(/s$/, ''))
    || [...typed].some((t) => t.length >= 4 && swapEditDistance(t, word) <= 1)
    // "Mc" is McDonald's half typed.
    || (lastTyped.length >= 2 && word.startsWith(lastTyped));
  // Brand words come before the food: the record's brand, and the name's words before the first word typed.
  const nameWords = normalizeBrandText(result.name).trim().split(' ');
  const firstTyped = nameWords.findIndex(said);
  const prefix = firstTyped > 0 ? nameWords.slice(0, firstTyped).join(' ') : '';
  return namedWordsInQuery(`${result.brand ?? ''} ${prefix}`).some((word) => !said(word));
}

const meatWords = /\b(?:beef|steak|rib|ribs|ribeye|sirloin|brisket|pork|chop|chops|chicken|turkey|lamb|veal|bison|venison|duck|salmon|tuna|cod|tilapia|shrimp|fish|ham|sausage|bacon)\b/;

function rawMeatUnasked(query: string, result: FoodSearchResult) {
  const name = normalizeSearchText(result.name);
  const typed = normalizeSearchText(query);
  return /\braw\b/.test(name) && !/\b(?:raw|uncooked|sashimi|poke|tartare|carpaccio)\b/.test(typed) && meatWords.test(name) && meatWords.test(typed);
}

function missingNamedWords(query: string, candidateText: string, realWords?: ReadonlySet<string>) {
  // "100g salmon" names an amount, not a brand called "100g".
  const named = namedWordsInQuery(query, realWords).filter((word) => !/^\d+(?:g|gm|gr|grams?|kg|oz|lbs?|ml|l|cups?|tbsp|tsp)$/.test(word));
  if (!named.length) return [];
  const candidateTokens = normalizeBrandText(candidateText).trim().split(' ');
  const candidateCompact = candidateTokens.join('');
  // A record may carry a brand by its bare name ("Chipotle Burrito"), which a query alone can't.
  const recordBrandTokens = brandLexicon.filter((entry) => recordHasBrand(entry, candidateText)).flatMap((entry) =>
    [entry.canonical, ...entry.aliases].flatMap((alias) => normalizeBrandText(alias).trim().split(' ')));
  const queryTokens = normalizeBrandText(query).trim().split(' ');
  const lastWord = queryTokens[queryTokens.length - 1];
  const forms = (text: string) => new Set([text, text.replace(/s$/, ''), text.replace(/es$/, '')].filter((form) => form.length >= 2));
  return named.filter((word) => {
    const wordForms = forms(word);
    if (candidateTokens.some((token) => [...forms(token)].some((form) => wordForms.has(form)))) return false;
    if (word.length >= 3 && candidateCompact.includes(word)) return false;
    if (word === lastWord && word.length >= 2 && candidateTokens.some((token) => token.startsWith(word))) return false;
    // A typo of a brand the record carries: one edit, a swapped pair, or two edits in a long word.
    // Short words only pass on one wrong or swapped letter ("cooe", "coek"), never an added or
    // dropped one: "golden" is a different brand from Goldhen.
    if (word.length >= 7 && recordBrandTokens.some((token) => token.length >= 4 && swapEditDistance(word, token) <= 2)) return false;
    if (word.length >= 4 && recordBrandTokens.some((token) => token.length === word.length && swapEditDistance(word, token) <= 1)) return false;
    return true;
  });
}

export function gateFoodSearchResults(phrasings: string[], results: FoodSearchResult[]) {
  let queries = [...new Set(phrasings.map((phrase) => phrase.trim()).filter((phrase) => phrase.length >= 2))];
  if (!queries.length || !results.length || /^\d{8,14}$/.test(queries[0] ?? '')) return results;
  // A word the person typed that leads a candidate's name is a brand ("Silk Almond Creamer"), so a
  // "typo fix" that changes it ("silk" -> "milk") can't vouch for a record. A typo buried in a record
  // name ("Tofu shirataki spagetti") is still a typo.
  const resultWords = new Set(results.map((result) =>
    normalizeBrandText(`${result.brand ?? ''} ${result.restaurant ?? ''} ${result.name}`).trim().split(' ')[0] ?? ''));
  const typedWords = normalizeBrandText(queries[0]!).trim().split(' ');
  const realWords = new Set(typedWords.filter((word) => resultWords.has(word)));
  if (realWords.size) {
    const autoCorrected = correctFoodQuery(queries[0]!);
    const honest = correctFoodQuery(queries[0]!, realWords);
    if (autoCorrected && autoCorrected !== honest) queries = queries.filter((query) => query !== autoCorrected);
  }

  const kept: FoodSearchResult[] = [];
  const coveredOnlyByRewrite = new Set<FoodSearchResult>();
  const genericForNamedBrand = new Map<FoodSearchResult, string>();
  const ownVariantWords = new Set(detectBrands(queries[0]!).flatMap((entry) => entry.ownVariantWords ?? []));
  let anyCoveredByRawQuery = false;
  for (const result of results) {
    if (identityExempt(result)) {
      kept.push(result);
      continue;
    }
    // "mike and ikes" names the candy: Jersey Mike's is a different brand, never a match.
    const namedBrand = brandConflict(queries[0]!, result);
    if (namedBrand.kind === 'different') continue;
    if (namedBrand.kind === 'generic' && namedBrand.named) genericForNamedBrand.set(result, namedBrand.named);
    let fullPhrasing: string | null = null;
    const candidateText = `${result.brand ?? ''} ${result.restaurant ?? ''} ${result.name}`;
    const candidateTokens = tokens(candidateText);
    const candidateCompact = compactSearchText(candidateText);
    const aliases = catalogAliasesById.get(result.id) ?? [];

    // full: every distinctive word is covered under some phrasing. partial: most are (3+ words).
    let coverage: 'full' | 'partial' | 'none' = 'none';
    for (const query of queries) {
      const words = tokens(query).filter((token) => !looseCoverageFillers.has(token));
      // Only the user's own words may be all filler ("protein shake"); an AI alias like "candy" can't vouch.
      if (!words.length) {
        if (query === queries[0]) coverage = 'full';
        continue;
      }
      // "Kit kat" is "KitKat"; "mcdonlads" is a typo of one word.
      const compactWords = words.join('');
      const hits = compactWords.length >= 4 && (candidateCompact.includes(compactWords) || (words.length === 1 && fuzzyContains(candidateCompact, compactWords, candidateTokens)))
        ? words
        : words.filter((word, index) => looselyCovers(word, candidateTokens, candidateCompact)
          || (index === words.length - 1 && word.length >= 2 && candidateTokens.some((token) => token.startsWith(word)))
          || aliases.some((alias) => looselyCovers(word, tokens(alias), compactSearchText(alias))));
      if (hits.length === words.length) {
        // "mike" alone names part of "Jersey Mike's", not one of its sandwiches.
        const brandWords = tokens(`${result.brand ?? ''} ${result.restaurant ?? ''}`).filter((token) => token.length > 1);
        const nameWords = tokens(result.name).filter((token) => !brandWords.includes(token));
        const onlyPartOfBrand = brandWords.length > 1
          && !words.some((word) => looselyCovers(word, nameWords, compactSearchText(nameWords.join(' '))))
          && !brandWords.every((brandWord) => words.some((word) => looselyCovers(word, [brandWord], brandWord)));
        coverage = onlyPartOfBrand ? 'partial' : 'full';
        if (coverage === 'full') {
          fullPhrasing = query;
          break;
        }
        continue;
      }
      if (words.length >= 3 && hits.length / words.length > 0.5) coverage = 'partial';
    }
    // "corona beer" with no Corona record: a generic "Beer" that covers the words besides the brand is
    // offered, flagged as a general food below, rather than leaving the list empty.
    const namedGeneric = genericForNamedBrand.get(result);
    if (coverage !== 'full' && namedGeneric) {
      const brandWords = new Set(tokens(namedGeneric));
      const leftover = tokens(queries[0]!).filter((word) => !brandWords.has(word));
      if (leftover.length && leftover.every((word) => looselyCovers(word, candidateTokens, candidateCompact))) coverage = 'full';
    }
    if (coverage === 'none') continue;

    // The strict firewall's form/brand rules are for auto-logging a single record; in a list the
    // user picks from, only a different version, preparation or a dropped "no ..." needs a flag.
    const phrasingsWithPrefix = queries.map((query) => {
      const words = normalizeSearchText(query).split(' ');
      const last = words[words.length - 1] ?? '';
      const completion = last.length >= 2 ? candidateTokens.find((token) => token.startsWith(last) && token !== last) : undefined;
      return completion ? [...words.slice(0, -1), completion].join(' ') : query;
    });
    const brand = result.brand ?? result.restaurant;
    const versionViolations = phrasingsWithPrefix
      .map((query) => foodIdentityViolations(query, result.name, brand).filter((violation) =>
        ['PREP', 'MOD'].includes(violation.code)
        || (violation.code === 'VAR' && !violation.detail.endsWith(' flavored')
          && ![...ownVariantWords].some((word) => violation.detail.includes(` ${word} `)))))
      .reduce((fewest, next) => (next.length < fewest.length ? next : fewest));
    const identityClean = coverage === 'full' && !versionViolations.length;
    const impossible = hasImpossibleMacros(result);
    const genericBrand = genericForNamedBrand.get(result);
    // "Galil rice cakes" is a brand the lexicon doesn't know: a Quaker record covers "rice cakes" but
    // not the name the person typed, so it is never a confident match.
    if (identityClean && !impossible && !genericBrand && missingNamedWords(queries[0]!, candidateText, realWords).length) {
      kept.push(flagForReview(result, 'This may not be the brand or product you named. Check it before saving.'));
      continue;
    }
    // "cobb salad" or "spagetti" named no brand: one shopper-entered product ("Morrisons free from
    // spagetti") can be offered, but not as the confident answer.
    if (identityClean && !impossible && unaskedCrowdProduct(queries[0]!, result)) {
      kept.push(flagForReview(result, "This is one store's product, not the general food. Check it before saving."));
      continue;
    }
    // "prime rib" or "chicken breast" without "raw": a raw-weight record is not what most people weigh.
    if (identityClean && !impossible && rawMeatUnasked(queries[0]!, result)) {
      kept.push(flagForReview(result, 'This is raw meat. Use it only if you weighed it raw.'));
      continue;
    }
    if (identityClean && !impossible && genericBrand) {
      kept.push(flagForReview(result, `This is a general food, not the ${genericBrand} product. Check it before saving.`));
      continue;
    }
    if (identityClean && !impossible) {
      // An unnamed chain's soup ("Panera chicken noodle soup") does not make the plain food a different brand.
      const unnamedChain = result.sourceType === 'OFFICIAL_RESTAURANT' && Boolean(result.brand) && !queryNamesChain(queries[0]!, result.brand!);
      if (fullPhrasing === queries[0]) anyCoveredByRawQuery ||= !unnamedChain;
      else coveredOnlyByRewrite.add(result);
      kept.push(result);
      continue;
    }
    const reason = impossible
      ? "This record's calories don't add up from its protein, carbs and fat. Check the label before saving."
      : identityReviewReason(versionViolations) ?? "This record may not be the food you named. Check it's the right item before saving.";
    kept.push({
      ...result,
      needsReview: true,
      reason,
      items: result.items.map((item) => ({
        ...item,
        confidence_label: item.confidence_label === 'Estimated' ? 'Estimated' as const : 'Needs Review' as const,
        review_status: 'required' as const,
        notes: [item.notes, reason].filter(Boolean).join(' '),
      })),
    });
  }
  // "Peter Pan peanut butter" is rewritten to "peanut butter"; when other records match the words the
  // user typed, one that only matches the rewrite (Jif) is a different brand, not the food they named.
  let gated = anyCoveredByRawQuery
    ? kept.map((result) => (coveredOnlyByRewrite.has(result) ? flagForReview(result, "This may be a different brand or product from the one you named. Check it before saving.") : result))
    : kept;
  // A typo matches records with the same typo ("Tofu shirataki spagetti"); the spelled-right food goes first.
  const corrected = correctFoodQuery(queries[0]!);
  if (corrected) {
    const fixedWords = tokens(corrected).filter((word) => !tokens(queries[0]!).includes(word));
    const spelledRight = (result: FoodSearchResult) => fixedWords.every((word) => tokens(`${result.brand ?? ''} ${result.name}`).includes(word));
    gated = [...gated.filter(spelledRight), ...gated.filter((result) => !spelledRight(result))];
  }
  // A plain food that only needs an amount ("chicken breast" against a per-ounce record) keeps its place
  // ahead of an unnamed chain's menu rows: it is the food named, the chain's breast is not.
  const amountOnly = (result: FoodSearchResult) => Boolean(result.reason?.startsWith('This record is per '))
    && !(result.sourceType === 'OFFICIAL_RESTAURANT' && result.brand && !queryNamesChain(queries[0]!, result.brand));
  const listedFirst = (result: FoodSearchResult) => !result.needsReview || identityExempt(result) || amountOnly(result);
  return [...gated.filter(listedFirst), ...gated.filter((result) => !listedFirst(result))];
}

function flagForReview(result: FoodSearchResult, reason: string): FoodSearchResult {
  return {
    ...result,
    needsReview: true,
    reason,
    items: result.items.map((item) => ({
      ...item,
      confidence_label: item.confidence_label === 'Estimated' ? 'Estimated' as const : 'Needs Review' as const,
      review_status: 'required' as const,
      notes: [item.notes, reason].filter(Boolean).join(' '),
    })),
  };
}


function localResultsForQueries(
  input: BuildFoodSearchResponseInput,
  queries: string[],
  requestedQuery: NormalizedFoodQuery,
  catalogFoods?: SearchCatalogFood[],
) {
  return dedupeResults(queries.flatMap((query) => buildFoodSearchResults({
    query,
    customFoods: input.customFoods,
    favoriteMeals: input.favoriteMeals,
    recentMeals: input.recentMeals,
    catalogFoods: catalogFoods ?? input.catalogFoods,
    requestedQuery,
  })));
}

export async function buildFoodSearchResponse(
  input: BuildFoodSearchResponseInput,
  options?: BuildFoodSearchResponseOptions,
): Promise<FoodSearchResponse> {
  const startedAt = Date.now();
  const query = input.query.trim();
  const lookupText = measuredLookupText(query);
  const deterministicQuery = normalizeFoodQuery(lookupText);
  const diagnostics = options?.diagnostics;
  const cache: FoodSearchCacheState = {
    resolverHit: false,
    rankingHit: false,
    selectedResultHit: false,
  };

  if (query.length < 2) {
    return {
      query,
      normalizedQuery: query,
      results: [],
      clarificationQuestion: null,
      usedResolver: false,
      usedRanking: false,
      cache,
    };
  }

  const initialQueries = searchQueries(lookupText, null);
  // When the bundled USDA table knows the food, a live USDA search only spends quota.
  const configured = options?.providers ?? defaultNutritionProviders;
  const tableAnswers = configured.some(provider => provider.id === 'usda-table')
    && initialQueries.some(candidate => usdaTableAnswers(candidate, { ...normalizeFoodQuery(candidate), rawText: deterministicQuery.rawText }));
  const search = (providers: NutritionLookupProvider[]) => searchProviders(initialQueries, providers, unavailable, null, deterministicQuery,
    input.mealType ?? 'snack', options?.trace, diagnostics, deterministicQuery.requestedModifiers);
  const unavailable = new Set<NutritionLookupProvider>();
  const bundled = tableAnswers && options?.bundledAnswerIsEnough ? await search(configured.filter(provider => bundledProviders.has(provider.id))) : [];
  const bundledAnswer = bundled.some(result => !result.estimated && !result.needsReview);
  const providers = tableAnswers ? configured.filter(provider => provider.id !== 'usda-fdc') : configured;
  let localResults = localResultsForQueries(input, initialQueries, deterministicQuery, options?.catalogFoods);
  let providerResults = bundledAnswer ? bundled : await search(providers);
  let resolver: FoodSearchResolverOutput | null = null;
  let combinedResults = dedupeResults([...localResults, ...providerResults]);

  // Database candidates are the fast path. OpenAI only expands a query when the
  // deterministic provider pass cannot establish a strong identity.
  if (!bundledAnswer && !hasStrongExactMatch(query, combinedResults)) {
    resolver = await resolveWithCache(query, options?.ai, cache);
    const expandedQueries = searchQueries(query, resolver);
    const initialKeys = new Set(initialQueries.map(cacheKey));
    const additionalQueries = expandedQueries.filter((candidate) => !initialKeys.has(cacheKey(candidate)));
    if (additionalQueries.length) {
      localResults = dedupeResults([
        ...localResults,
        ...localResultsForQueries(input, additionalQueries, deterministicQuery, options?.catalogFoods),
      ]);
      providerResults = dedupeResults([
        ...providerResults,
        ...await searchProviders(
          additionalQueries,
          providers.filter(provider => !unavailable.has(provider)),
          unavailable,
          resolver,
          deterministicQuery,
          input.mealType ?? 'snack',
          options?.trace,
          diagnostics,
          deterministicQuery.requestedModifiers,
        ),
      ]);
      combinedResults = dedupeResults([...localResults, ...providerResults]);
    }
  }

  const usedResolver = Boolean(resolver);
  const acceptedResults = combinedResults.filter((result) =>
    !conflictsWithExplicitBrand(query, result, resolver?.brandIntent)
    && !conflictsWithPreparationOrContext(query, result));
  const rejectedResults = combinedResults.length - acceptedResults.length;
  let results = rankFoodSearchResultsByUserHistory({
    query,
    results: acceptedResults,
    favoriteMeals: input.favoriteMeals,
    recentMeals: input.recentMeals,
  }).slice(0, 24);

  // Every list the person sees goes through the identity gate, including the one shown with a question.
  const gate = (list: FoodSearchResult[]) => gateFoodSearchResults([
    query,
    deterministicQuery.matchedQuery ?? '',
    deterministicQuery.searchText ?? '',
    correctFoodQuery(query) ?? '',
    resolver?.normalizedQuery ?? '',
    ...(resolver?.aliases ?? []),
  ], list);

  let ranking: FoodSearchRankingOutput | null = null;
  let usedRanking = false;
  // Direct search already ranks by history and identity. A weaker alternative
  // should not trigger a model call to reorder a unique, exact catalog hit.
  const first = results[0];
  const exactCatalogLeader = options?.preferExactCatalog && !resolver
    && !deterministicQuery.requestedModifiers.length
    && first?.id.startsWith('catalog:') && !first.needsReview && !first.estimated
    && first.name.toLowerCase() === query.toLowerCase()
    && !results.slice(1).some(other => compactSearchText(other.name) === compactSearchText(query));
  if (!exactCatalogLeader && needsRanking(query, resolver, results)) {
    ranking = await rankWithCache(query, resolver, results, options?.ai, cache);
    usedRanking = Boolean(ranking);
    if (ranking?.shouldAskClarification && ranking.clarificationQuestion) {
      return {
        query,
        normalizedQuery: resolver?.normalizedQuery ?? deterministicQuery.matchedQuery ?? query,
        results: gate(results.slice(0, 10)),
        clarificationQuestion: ranking.clarificationQuestion,
        usedResolver,
        usedRanking,
        cache,
      };
    }
    results = applyRanking(results, ranking).slice(0, 10);
  } else {
    results = results.slice(0, 10);
  }

  if (ranking?.orderedCandidateIds.length) {
    results = rankFoodSearchResultsByUserHistory({
      query,
      results,
      favoriteMeals: input.favoriteMeals,
      recentMeals: input.recentMeals,
    });
  }

  results = gate(results);

  if (!results.length && resolver?.shouldAskClarification && resolver.clarificationQuestion) {
    return {
      query,
      normalizedQuery: resolver.normalizedQuery,
      results: [],
      clarificationQuestion: resolver.clarificationQuestion,
      usedResolver,
      usedRanking,
      cache,
    };
  }

  // No placeholder numbers: an empty list with a way forward beats a made-up 240 kcal "estimate".
  const emptyMessage = results.length
    ? null
    : `No match for "${query.trim().slice(0, 60)}". Log it in chat and we'll estimate it, or create a custom food.`;

  if (diagnostics) {
    diagnostics.normalizedQuery = resolver?.normalizedQuery ?? deterministicQuery.matchedQuery ?? query;
    diagnostics.queryVariants = searchQueries(query, resolver);
    diagnostics.mergedCandidateCount = combinedResults.length;
    diagnostics.rejectedCandidateCount = rejectedResults;
    diagnostics.finalCandidateCount = results.length;
    diagnostics.winningCandidate = results[0]?.name ?? null;
    diagnostics.totalDurationMs = Date.now() - startedAt;
    logFoodSearchDebug('search diagnostics', { ...diagnostics });
  }

  return {
    query,
    normalizedQuery: resolver?.normalizedQuery ?? deterministicQuery.matchedQuery ?? query,
    results,
    clarificationQuestion: null,
    usedResolver,
    usedRanking,
    cache,
    emptyMessage,
  };
}
