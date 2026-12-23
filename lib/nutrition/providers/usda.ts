import { normalizeParsedMealResponse } from '@/lib/ai/normalize';
import type { ParsedMealResponse } from '@/lib/ai/types';
import { recordServingScaling } from '@/lib/ai/foodPipelineTrace';
import { computeServingScaleFactor, scaleNutritionItemOnce } from '@/lib/nutrition/scaling';
import { barcodeSpellings, canonicalBarcode, sameBarcode } from '@/lib/nutrition/barcode';
import { normalizeQuantityNotation } from '@/lib/nutrition/quantityText';
import { referenceAmountReason } from '@/lib/nutrition/trust/amountEvidence';
import { normalizeFoodQuery } from '@/lib/nutrition/normalizeFoodQuery';
import type { NutritionLookupProvider } from '@/lib/nutrition/types';
import { buildProviderCacheKey, withProviderCache } from '@/lib/nutrition/providers/providerCache';
import { slimUsdaFoods } from '@/lib/nutrition/providers/usdaSlim';
import { energyKcal, isPlausibleUsdaRecord, nutrientValue, usdaMacros } from '@/lib/nutrition/providers/usdaPlausibility';
import { noteUsdaResponse, usdaPaused } from '@/lib/nutrition/providers/usdaQuota';

type UsdaFood = {
  fdcId?: number;
  description?: string;
  brandOwner?: string;
  servingSize?: number;
  servingSizeUnit?: string;
  householdServingFullText?: string;
  dataType?: string;
  gtinUpc?: string;
  foodMeasures?: Array<{
    disseminationText?: string;
    gramWeight?: number;
    measureUnitName?: string;
    modifier?: string;
  }>;
  foodNutrients?: Array<{ nutrientId?: number; nutrientName?: string; nutrientNumber?: string; unitName?: string; value?: number }>;
};

type UsdaSearchResponse = {
  foods?: UsdaFood[];
};

type UsdaFoodDetails = {
  foodPortions?: Array<{
    amount?: number;
    gramWeight?: number;
    portionDescription?: string;
    modifier?: string;
    measureUnit?: { name?: string; abbreviation?: string };
  }>;
};

const genericUsdaDataTypes = ['Foundation', 'SR Legacy', 'Survey (FNDDS)'];
const allUsdaDataTypes = [...genericUsdaDataTypes, 'Branded'];
// USDA publishes new data roughly monthly. A day in memory and a week in the shared cache keeps
// answers identical to a live call for all practical purposes while cutting repeat calls.
const USDA_MEMORY_TTL_MS = 24 * 60 * 60 * 1_000;
const USDA_STORED_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

function normalizeText(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text: string) {
  return normalizeText(text).split(' ').filter(Boolean);
}

function countOverlap(left: string[], right: string[]) {
  const rightSet = new Set(right);
  return left.reduce((count, token) => count + (rightSet.has(token) ? 1 : 0), 0);
}

function normalizeUnit(unit: string | null | undefined) {
  const normalized = normalizeText(unit ?? '');
  if (!normalized) return null;
  // FDC Branded rows spell label units as GS1 codes: GRM (grams), MLT (millilitres), ONZ (ounces).
  if (/^(?:\d+(?:\.\d+)?\s+)?(?:g|gm|grm|gram|grams)$/.test(normalized)) return 'g';
  if (/^(?:\d+(?:\.\d+)?\s+)?(?:ml|mlt|milliliters?|millilitres?)$/.test(normalized)) return 'ml';
  if (/^(?:\d+(?:\.\d+)?\s+)?(?:oz|ounce|ounces|onz|onzs)$/.test(normalized)) return 'oz';
  if (['g', 'gram', 'grams'].includes(normalized)) return 'g';
  if (['oz', 'ounce', 'ounces'].includes(normalized)) return 'oz';
  if (['slice', 'slices'].includes(normalized)) return 'slice';
  if (['piece', 'pieces'].includes(normalized)) return 'piece';
  if (['cake', 'cakes'].includes(normalized)) return 'cake';
  if (['bar', 'bars'].includes(normalized)) return 'bar';
  if (['bottle', 'bottles'].includes(normalized)) return 'bottle';
  if (['egg', 'eggs'].includes(normalized)) return 'egg';
  if (['sandwich', 'sandwiches'].includes(normalized)) return 'sandwich';
  if (['order', 'orders'].includes(normalized)) return 'order';
  if (['pizza', 'pizzas'].includes(normalized)) return 'pizza';
  if (['cup', 'cups'].includes(normalized)) return 'cup';
  if (['tbsp', 'tablespoon', 'tablespoons'].includes(normalized)) return 'tbsp';
  if (['tsp', 'teaspoon', 'teaspoons'].includes(normalized)) return 'tsp';
  return normalized;
}

const preparationTerms = ['cooked', 'raw', 'uncooked', 'dry', 'prepared', 'grilled', 'fried', 'roasted', 'baked', 'boiled', 'scrambled'] as const;
const incompatiblePreparationTerms: Record<string, readonly string[]> = {
  cooked: ['raw', 'uncooked', 'dry'],
  raw: ['cooked', 'prepared', 'grilled', 'fried', 'roasted', 'baked', 'boiled', 'scrambled'],
  uncooked: ['cooked', 'prepared', 'grilled', 'fried', 'roasted', 'baked', 'boiled', 'scrambled'],
  dry: ['cooked', 'prepared'],
  grilled: ['raw', 'uncooked', 'fried'],
  fried: ['raw', 'uncooked', 'grilled'],
  roasted: ['raw', 'uncooked'],
  baked: ['raw', 'uncooked'],
  boiled: ['raw', 'uncooked'],
  scrambled: ['raw', 'uncooked'],
};

function scoreIdentityConstraints(queryTokens: string[], descriptionTokens: string[]) {
  const querySet = new Set(queryTokens);
  const descriptionSet = new Set(descriptionTokens);
  let score = 0;

  for (const term of preparationTerms) {
    if (!querySet.has(term)) continue;
    score += descriptionSet.has(term) ? 70 : -24;
    if ((incompatiblePreparationTerms[term] ?? []).some((value) => descriptionSet.has(value))) {
      score -= 140;
    }
  }

  for (const protectedTerm of ['white', 'brown', 'whole', 'large', 'small', 'skinless', 'boneless', 'breast']) {
    if (!querySet.has(protectedTerm)) continue;
    score += descriptionSet.has(protectedTerm) ? 22 : -10;
  }

  if (querySet.has('white') && descriptionSet.has('brown')) score -= 90;
  if (querySet.has('brown') && descriptionSet.has('white')) score -= 90;
  return score;
}

const naturalServingPattern = /(?:^|\b)(\d+(?:\.\d+)?)\s*(?:large\s+|medium\s+|small\s+)?(bar|bottle|can|slice|piece|cake|egg|sandwich|burger|burrito|taco|bowl|cup|tbsp|tablespoon|tsp|teaspoon|package|pack|bag)s?\b/i;

type NaturalServing = { quantity: number; unit: string; weightGrams: number | null };

// The dish noun in a USDA description implies its natural portion: a burrito
// bowl is eaten by the bowl, not by the cup (1 cup = ~174 kcal vs a real bowl).
// Pizza is the exception: a whole pizza is never the right default, a slice is.
const dishNounServingUnits: Record<string, string> = {
  bowl: 'bowl',
  bowls: 'bowl',
  sandwich: 'sandwich',
  sandwiches: 'sandwich',
  burger: 'burger',
  burgers: 'burger',
  cheeseburger: 'burger',
  hamburger: 'burger',
  burrito: 'burrito',
  burritos: 'burrito',
  taco: 'taco',
  tacos: 'taco',
  pizza: 'slice',
};

function inferDishServingUnit(food: UsdaFood) {
  const head = normalizeText((food.description ?? '').split(',')[0] ?? '');
  const lastWord = head.split(' ').filter(Boolean).at(-1) ?? '';
  return dishNounServingUnits[lastWord] ?? null;
}

function unresolvedDishServing(food: UsdaFood, requestedUnit: string | null | undefined) {
  if (requestedUnit) return null;
  const dishUnit = inferDishServingUnit(food);
  if (!dishUnit) return null;
  const servings = listNaturalServings(food).filter((serving) => serving.weightGrams !== null);
  if (servings.some((serving) => serving.unit === dishUnit)) return null;
  const selectedServing = servings[0];
  if (!selectedServing || selectedServing.unit === dishUnit) return null;
  return { dishUnit, selectedUnit: selectedServing.unit };
}

function listNaturalServings(food: UsdaFood) {
  const candidates = [
    ...(food.foodMeasures ?? []).map((measure) => ({
      text: [measure.disseminationText, measure.modifier, measure.measureUnitName].filter(Boolean).join(' '),
      weightGrams: Number(measure.gramWeight),
    })),
    {
      text: food.householdServingFullText?.trim() ?? '',
      weightGrams: getDirectServingWeightGrams(food),
    },
  ];
  const servings: NaturalServing[] = [];
  for (const candidate of candidates) {
    // "1/2 cup" is half a cup. Without this the pattern starts at the 2 and reads two cups.
    const match = normalizeQuantityNotation(candidate.text).match(naturalServingPattern);
    if (!match) continue;
    const weightGrams = Number(candidate.weightGrams);
    servings.push({
      quantity: Number(match[1]),
      unit: normalizeUnit(match[2]) ?? 'serving',
      weightGrams: Number.isFinite(weightGrams) && weightGrams > 0 ? weightGrams : null,
    });
  }
  return servings;
}

// preferredUnits is ordered: the unit the user said ("2 slices"), then the
// query's natural unit hint ("bowl of oatmeal"). Without a preference match the
// dish noun decides, and only then the first USDA measure (USDA's measure order
// is arbitrary, which previously turned "grilled chicken" into "1 slice").
function pickNaturalServing(food: UsdaFood, preferredUnits: ReadonlyArray<string | null | undefined> = []) {
  const servings = listNaturalServings(food);
  if (!servings.length) return null;
  const withWeight = servings.filter((serving) => serving.weightGrams !== null);
  const preferences = [...preferredUnits.map((unit) => normalizeUnit(unit)), inferDishServingUnit(food)]
    .filter((unit): unit is string => Boolean(unit));
  for (const unit of preferences) {
    const preferred = withWeight.find((serving) => serving.unit === unit);
    if (preferred) return preferred;
  }
  return servings[0];
}

function getDirectServingWeightGrams(food: UsdaFood) {
  const amount = Number(food.servingSize);
  const unit = normalizeUnit(food.servingSizeUnit);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  if (unit === 'g') return amount;
  if (unit === 'oz') return amount * 28.3495;
  // Branded nutrients for a millilitre serving are per 100 ml, so millilitres scale them the same way.
  if (unit === 'ml') return amount;
  return null;
}

function portionToFoodMeasure(portion: NonNullable<UsdaFoodDetails['foodPortions']>[number], dishUnit: string) {
  const unitName = portion.measureUnit?.name ?? portion.measureUnit?.abbreviation ?? '';
  const described = portion.portionDescription?.trim() ?? '';
  const describedHasAmount = naturalServingPattern.test(described);
  const amount = Number.isFinite(Number(portion.amount)) && Number(portion.amount) > 0 ? Number(portion.amount) : 1;
  const describedIsDishUnit = normalizeUnit(described) === dishUnit;
  return {
    disseminationText: describedHasAmount
      ? described
      : describedIsDishUnit
        ? `${amount} ${described}`
        : [amount, unitName, portion.modifier, described].filter(Boolean).join(' '),
    modifier: portion.modifier,
    measureUnitName: unitName || undefined,
    gramWeight: Number(portion.gramWeight),
  };
}

async function addUsdaDishPortions(
  food: UsdaFood,
  normalizedQuery: ReturnType<typeof normalizeFoodQuery>,
) {
  const dishUnit = inferDishServingUnit(food);
  if (!dishUnit || !food.fdcId) return food;

  // An explicit user unit wins. Fetch extra measures only when the search result
  // omitted the dish's natural portion, which is common for FNDDS bowl entries.
  const existingServings = listNaturalServings(food);
  const explicitUnit = normalizeUnit(normalizedQuery.quantityUnit);
  if (explicitUnit && existingServings.some((serving) => serving.unit === explicitUnit && serving.weightGrams)) return food;
  if (existingServings.some((serving) => serving.unit === dishUnit && serving.weightGrams)) return food;

  const apiKey = getUsdaApiKey();
  if (!apiKey) return food;
  const portions = await fetchUsdaFoodPortions(food.fdcId, apiKey);
  const detailMeasures = portions.map((portion) => portionToFoodMeasure(portion, dishUnit));
  return detailMeasures.length ? { ...food, foodMeasures: [...(food.foodMeasures ?? []), ...detailMeasures] } : food;
}

type PreferredUnits = ReadonlyArray<string | null | undefined>;

function getServingWeightGrams(food: UsdaFood, preferredUnits: PreferredUnits = []) {
  // The displayed unit comes from the natural serving, so its weight must drive
  // scaling too; the label serving weight is only the fallback.
  return pickNaturalServing(food, preferredUnits)?.weightGrams ?? getDirectServingWeightGrams(food) ?? null;
}

function pickServingText(food: UsdaFood, preferredUnits: PreferredUnits = []) {
  const naturalServing = pickNaturalServing(food, preferredUnits);
  if (naturalServing) return naturalServing.unit;

  if (!food.servingSize && !food.servingSizeUnit && /foundation|survey|sr legacy/i.test(food.dataType ?? '')) {
    return 'g';
  }

  const servingSizeUnit = normalizeUnit(food.servingSizeUnit);
  if (servingSizeUnit === 'g' || servingSizeUnit === 'oz' || servingSizeUnit === 'ml') {
    return servingSizeUnit;
  }

  const householdServingUnit = normalizeUnit(food.householdServingFullText);
  if (householdServingUnit === 'g' || householdServingUnit === 'oz' || householdServingUnit === 'ml') {
    return householdServingUnit;
  }

  // Some manufacturer rows fill the household serving with a placeholder ("None", "N/A").
  const household = food.householdServingFullText?.trim();
  const usableHousehold = household && !/^(?:none|n\/?a|null|-+)$/i.test(household) ? household : null;
  return usableHousehold || food.servingSizeUnit?.trim() || 'serving';
}

function pickServingQuantity(food: UsdaFood, preferredUnits: PreferredUnits = []) {
  const naturalServing = pickNaturalServing(food, preferredUnits);
  if (naturalServing) return naturalServing.quantity;

  if (!food.servingSize && !food.servingSizeUnit && /foundation|survey|sr legacy/i.test(food.dataType ?? '')) {
    return 100;
  }

  return food.servingSize && Number.isFinite(food.servingSize) ? food.servingSize : 1;
}

function nutrientScaleForServing(food: UsdaFood, preferredUnits: PreferredUnits = []) {
  const servingWeight = getServingWeightGrams(food, preferredUnits);
  if (/branded/i.test(food.dataType ?? '')) {
    return servingWeight ? servingWeight / 100 : 1;
  }
  const naturalWeight = pickNaturalServing(food, preferredUnits)?.weightGrams;
  return naturalWeight ? naturalWeight / 100 : 1;
}

function scoreUsdaFood(food: UsdaFood, searchText: string, brandHint: string | null, unitHint: string | null, requestedText: string = searchText) {
  const normalizedQuery = normalizeText(searchText);
  const normalizedDescription = normalizeText(food.description ?? '');
  const normalizedBrand = normalizeText(food.brandOwner ?? '');
  const queryTokens = tokenize(normalizedQuery);
  const descriptionTokens = tokenize([
    normalizedDescription,
    food.householdServingFullText ?? '',
    ...(food.foodMeasures ?? []).flatMap((measure) => [measure.disseminationText ?? '', measure.modifier ?? '', measure.measureUnitName ?? '']),
  ].join(' '));
  const servingText = normalizeText(`${food.servingSizeUnit ?? ''} ${food.householdServingFullText ?? ''}`);
  const isBranded = Boolean(food.brandOwner) || /branded/i.test(food.dataType ?? '');
  const calories = energyKcal(food) ?? 0;

  const headTokens = tokenize((food.description ?? '').split(',').slice(0, 3).join(' '));
  let score = 0;

  if (normalizedDescription === normalizedQuery) score += 140;
  else if (normalizedDescription.includes(normalizedQuery) || normalizedQuery.includes(normalizedDescription)) score += 92;
  else if (queryTokens.length > 1 && queryTokens.every((token) => headTokens.includes(token))) {
    // USDA names foods head-first ("Rice, white, cooked"), so "white rice"
    // never matched as a substring while "Beans and white rice" did.
    score += 80;
  }
  score += countOverlap(queryTokens, descriptionTokens) * 10;
  score += scoreIdentityConstraints(queryTokens, descriptionTokens);

  // Extra foods in the head segment ("Beans and white rice") mean a different
  // dish than the one asked for.
  const firstSegment = normalizeText((food.description ?? '').split(',')[0] ?? '');
  if (/\b(?:and|with)\b/.test(firstSegment)) {
    const extraHeadTokens = tokenize(firstSegment)
      .filter((token) => !queryTokens.includes(token) && !['and', 'with', 'or', 'of', 'in'].includes(token));
    score -= Math.min(extraHeadTokens.length, 3) * 24;
  }

  if (brandHint) {
    const normalizedHint = normalizeText(brandHint);
    if (normalizedBrand.includes(normalizedHint) || normalizedDescription.includes(normalizedHint)) score += 40;
    else if (normalizedBrand) score -= 10;
  } else {
    score += isBranded ? -36 : 14;
  }

  if (unitHint && servingText.includes(normalizeText(unitHint))) {
    score += 16;
  }

  if (/\b(?:fruit|vegetables?|veggies)\b/.test(normalizedDescription) && !/\b(?:fruit|vegetables?|veggies)\b/.test(normalizedQuery)) {
    score -= 32;
  }

  if (/\bnfs\b/.test(normalizedDescription)) {
    score += 12;
  }

  // Checked against the user's full text: the canonical search text can drop
  // words ("grilled chicken breast with sauce" searches "grilled chicken breast").
  const normalizedRequest = normalizeText(requestedText);
  // FNDDS lists every preparation variant ("grilled with sauce, skin eaten").
  // When the user didn't mention those additions, the plain variant is the
  // honest default; otherwise "grilled chicken breast" picked up sauce + skin.
  for (const addition of ['sauce', 'gravy', 'breaded', 'battered', 'coated', 'glazed', 'stuffed']) {
    if (!normalizedDescription.includes(addition)) continue;
    const descriptionExcludes = new RegExp(`\\b(?:without|no)\\s+${addition}\\b`).test(normalizedDescription);
    const requestExcludes = new RegExp(`\\b(?:without|no)\\s+${addition}\\b`).test(normalizedRequest);
    const requested = normalizedRequest.includes(addition) && !requestExcludes;
    if (descriptionExcludes) {
      if (requested) score -= 18;
      continue;
    }
    score += requested ? 18 : -18;
  }
  if (/\bskin eaten\b/.test(normalizedDescription) && !/\bskin\b/.test(normalizedRequest) && !/\bskin not eaten\b/.test(normalizedDescription)) {
    score -= 14;
  }

  if (calories > 0 && calories <= 1200) score += 10;
  else score -= 18;

  if (/foundation|survey|sr legacy/i.test(food.dataType ?? '')) {
    score += 6;
  }

  return score;
}

async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs = 3500) {
  // Over the hourly quota every call fails anyway; a miss here is never cached.
  if (usdaPaused()) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(init?.headers ?? {}),
      },
      cache: 'no-store',
    });
    noteUsdaResponse(response);

    if (!response.ok) {
      return null;
    }

    return (await response.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

function getUsdaApiKey() {
  return process.env.USDA_FDC_API_KEY?.trim() || null;
}

async function searchUsdaFoods(query: string, dataType: string[]) {
  const apiKey = getUsdaApiKey();
  if (!apiKey) return [];
  // The same query and data types always return the same list until USDA's next data release,
  // so remember it. Failures return null and are never cached.
  const cached = await withProviderCache<UsdaFood[]>({
    key: buildProviderCacheKey('usda:v1:search', { query, dataType, pageSize: 12 }),
    ttlMs: USDA_MEMORY_TTL_MS,
    persistTtlMs: USDA_STORED_TTL_MS,
    load: async () => {
      const payload = await fetchJson<UsdaSearchResponse>(`https://api.nal.usda.gov/fdc/v1/foods/search?api_key=${apiKey}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, pageSize: 12, dataType }),
      });
      return payload ? slimUsdaFoods(payload.foods ?? []) : null;
    },
  });
  // Checked on read, so answers already in the shared cache get the same check.
  return (cached.value ?? []).filter(isPlausibleUsdaRecord);
}

async function fetchUsdaFoodPortions(fdcId: number, apiKey: string) {
  const cached = await withProviderCache<NonNullable<UsdaFoodDetails['foodPortions']>>({
    key: buildProviderCacheKey('usda:v1:portions', fdcId),
    ttlMs: USDA_MEMORY_TTL_MS,
    persistTtlMs: USDA_STORED_TTL_MS,
    load: async () => {
      const details = await fetchJson<UsdaFoodDetails>(
        `https://api.nal.usda.gov/fdc/v1/food/${fdcId}?api_key=${apiKey}`,
        undefined,
        1500,
      );
      if (!details) return null;
      return (details.foodPortions ?? []).map((portion) => ({
        amount: portion.amount,
        gramWeight: portion.gramWeight,
        portionDescription: portion.portionDescription,
        modifier: portion.modifier,
        measureUnit: portion.measureUnit
          ? { name: portion.measureUnit.name, abbreviation: portion.measureUnit.abbreviation }
          : undefined,
      }));
    },
  });
  return cached.value ?? [];
}

function buildUsdaResponse(
  bestMatch: UsdaFood,
  normalizedQuery: ReturnType<typeof normalizeFoodQuery>,
  mealType: Parameters<NutritionLookupProvider['lookup']>[0]['mealType'],
  trace?: Parameters<NutritionLookupProvider['lookup']>[0]['trace'],
) {
  const preferredUnits = [normalizedQuery.quantityUnit, normalizedQuery.unitHint];
  const unresolvedServing = unresolvedDishServing(bestMatch, normalizedQuery.quantityUnit);
  const servingReviewReason = unresolvedServing
    ? `A whole ${unresolvedServing.dishUnit} cannot be verified from this USDA record; it only supplies a ${pickServingQuantity(bestMatch, preferredUnits)} ${unresolvedServing.selectedUnit} measure. Review or adjust the portion before saving.`
    : null;
  const nutrientScale = nutrientScaleForServing(bestMatch, preferredUnits);
  const macros = usdaMacros(bestMatch);
  // All lookup paths have passed isPlausibleUsdaRecord.
  const energy = energyKcal(bestMatch);
  if (energy === null) throw new Error('USDA record missing energy after validation');
  const baseItem = {
    food_name: bestMatch.brandOwner
      ? `${bestMatch.brandOwner} ${bestMatch.description ?? ''}`.trim()
      : bestMatch.description?.trim() || normalizedQuery.matchedQuery,
    quantity: pickServingQuantity(bestMatch, preferredUnits),
    unit: pickServingText(bestMatch, preferredUnits),
    calories: energy * nutrientScale,
    protein: macros.protein * nutrientScale,
    carbs: macros.carbs * nutrientScale,
    fat: macros.fat * nutrientScale,
    fiber: macros.fiber * nutrientScale,
    sugar: (nutrientValue(bestMatch, ['Sugars, total including NLEA', 'Sugars, total', 'Total Sugars'], ['2000', '1063'], ['269']) ?? 0) * nutrientScale,
    sodium: (nutrientValue(bestMatch, ['Sodium, Na'], ['1093'], ['307']) ?? 0) * nutrientScale,
    notes: [
      `Matched using USDA FoodData Central${bestMatch.fdcId ? ` FDC ${bestMatch.fdcId}` : ''}. Query: ${normalizedQuery.matchedQuery}.`,
      servingReviewReason,
    ].filter(Boolean).join(' '),
    is_trusted: !unresolvedServing,
    source_type: 'GENERIC_REFERENCE' as const,
    source_name: 'USDA FoodData Central',
    confidence_label: unresolvedServing ? 'Needs Review' as const : 'Matched' as const,
    matched_query: normalizedQuery.matchedQuery,
    original_user_text: normalizedQuery.rawText,
    provider_used: 'usda-fdc',
    used_ai_fallback: false,
    catalog_food_id: null,
    providerCandidateId: bestMatch.fdcId ? `usda:${bestMatch.fdcId}` : `usda:${normalizedQuery.matchedQuery}`,
    sourceId: bestMatch.gtinUpc ?? (bestMatch.fdcId ? String(bestMatch.fdcId) : null),
    normalizedGrams: getServingWeightGrams(bestMatch, preferredUnits),
    review_status: unresolvedServing ? 'required' as const : null,
  };

  const scaleRequest = {
    requestedQuantity: normalizedQuery.quantity,
    requestedUnit: normalizedQuery.quantityUnit,
    providerServingQuantity: pickServingQuantity(bestMatch, preferredUnits),
    providerServingUnit: pickServingText(bestMatch, preferredUnits),
    providerServingWeightGrams: getServingWeightGrams(bestMatch, preferredUnits),
  };
  const scale = computeServingScaleFactor(scaleRequest);
  if (!scale) return null;
  if (trace) recordServingScaling(trace, scale);

  const item = scaleNutritionItemOnce(baseItem, scaleRequest);
  if (!item) return null;

  return normalizeParsedMealResponse({
    needs_clarification: false,
    clarifying_question: null,
    meal_type: mealType,
    confidence_score: 0.84,
    items: [item],
  });
}

async function searchUsdaCandidates(normalizedQuery: ReturnType<typeof normalizeFoodQuery>) {
  if (!getUsdaApiKey()) return [];
  const dataTypes = normalizedQuery.brandHint ? allUsdaDataTypes : genericUsdaDataTypes;
  const primaryFoods = await searchUsdaFoods(normalizedQuery.searchText, dataTypes);
  const scoredPrimary = primaryFoods
    .map((food) => ({
      food,
      score: scoreUsdaFood(food, normalizedQuery.searchText, normalizedQuery.brandHint, normalizedQuery.unitHint, normalizedQuery.normalizedText || normalizedQuery.searchText),
    }))
    .filter((candidate) => candidate.score >= 44);
  const fallbackFoods = !scoredPrimary.length && !normalizedQuery.brandHint
    ? await searchUsdaFoods(normalizedQuery.searchText, allUsdaDataTypes)
    : [];
  return [...scoredPrimary, ...fallbackFoods.map((food) => ({
    food,
    score: scoreUsdaFood(food, normalizedQuery.searchText, normalizedQuery.brandHint, normalizedQuery.unitHint, normalizedQuery.normalizedText || normalizedQuery.searchText),
  })).filter((candidate) => candidate.score >= 44)]
    .sort((left, right) => right.score - left.score)
    .slice(0, 5)
    .map((candidate) => candidate.food);
}

/** Nobody typed an amount for a scan, so a per-100 row is a starting point to correct, not an answer. */
function markServingUnknown(response: ParsedMealResponse): ParsedMealResponse {
  return {
    ...response,
    items: response.items.map((item) => ({
      ...item,
      confidence_label: 'Needs Review' as const,
      review_status: 'required' as const,
      notes: [item.notes, referenceAmountReason].filter(Boolean).join(' '),
    })),
  };
}

export const usdaProvider: NutritionLookupProvider = {
  id: 'usda-fdc',
  capabilities: { search: true, barcode: true, details: false, suggest: false },
  getStatus() {
    const configured = Boolean(getUsdaApiKey());
    return { configured, reason: configured ? undefined : 'usda_not_configured' };
  },
  async searchCandidates({ mealType, normalizedQuery, trace }) {
    const foods = await searchUsdaCandidates(normalizedQuery);
    const enrichedFoods = await Promise.all(foods.map((food) => addUsdaDishPortions(food, normalizedQuery)));
    return enrichedFoods
      .map((food) => buildUsdaResponse(food, normalizedQuery, mealType, trace))
      .filter((response): response is ParsedMealResponse => Boolean(response));
  },
  async lookup({ mealType, normalizedQuery, trace }) {
    if (!getUsdaApiKey()) return null;

    const chooseBestMatch = (foods: UsdaFood[] = []) => foods
      .map((food) => ({
        food,
        score: scoreUsdaFood(food, normalizedQuery.searchText, normalizedQuery.brandHint, normalizedQuery.unitHint, normalizedQuery.normalizedText || normalizedQuery.searchText),
      }))
      .filter((candidate) => candidate.score >= 44)
      .sort((left, right) => right.score - left.score)[0]?.food;

    const primaryDataTypes = normalizedQuery.brandHint ? allUsdaDataTypes : genericUsdaDataTypes;
    const primaryFoods = await searchUsdaFoods(normalizedQuery.searchText, primaryDataTypes);
    const primaryMatch = chooseBestMatch(primaryFoods);
    const fallbackFoods = !primaryMatch && !normalizedQuery.brandHint
      ? await searchUsdaFoods(normalizedQuery.searchText, allUsdaDataTypes)
      : [];
    const bestMatch = primaryMatch ?? chooseBestMatch(fallbackFoods);

    if (!bestMatch) {
      return null;
    }

    const enrichedMatch = await addUsdaDishPortions(bestMatch, normalizedQuery);
    return buildUsdaResponse(enrichedMatch, normalizedQuery, mealType, trace);
  },
  async lookupBarcode({ barcode, mealType, trace }) {
    const normalized = canonicalBarcode(barcode);
    if (!normalized || !getUsdaApiKey()) return null;
    const findMatch = async (query: string) => (await searchUsdaFoods(query, ['Branded']))
      .find((food) => sameBarcode(food.gtinUpc, normalized));
    // Rows are filed under the number exactly as the manufacturer sent it, with or without leading zeros.
    const found = await findMatch(normalized)
      ?? await findMatch(barcodeSpellings(normalized).filter((code) => code !== normalized).join(' '));
    if (!found) return null;
    // A row with no usable serving size only has its per-100 numbers, which are not one serving.
    const servingUnknown = getServingWeightGrams(found) === null;
    const bestMatch = servingUnknown
      ? { ...found, servingSize: 100, servingSizeUnit: 'g', householdServingFullText: undefined }
      : found;
    const query = normalizeFoodQuery(bestMatch.description ?? normalized);
    query.rawText = normalized;
    query.quantity = pickServingQuantity(bestMatch);
    query.quantityUnit = pickServingText(bestMatch);
    query.unitHint = pickServingText(bestMatch);
    const response = buildUsdaResponse(bestMatch, query, mealType, trace);
    return response && servingUnknown ? markServingUnknown(response) : response;
  },
};
