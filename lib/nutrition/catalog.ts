import { permitsSnackMatch } from './snackIdentity';
import catalogData from '@/data/nutrition-catalog.json';
import type { ParsedFoodItem, ParsedMealResponse } from '@/lib/ai/types';
import { normalizeParsedMealResponse } from '@/lib/ai/normalize';
import type { MealTypeValue } from '@/lib/ai/orchestrate';
import { computeServingScaleFactor } from '@/lib/nutrition/scaling';

export type NutritionSourceRecord = (typeof catalogData.sources)[number];
export type CatalogFoodRecord = (typeof catalogData.foods)[number];
export type CatalogFoodMatch = {
  food: CatalogFoodRecord;
  score: number;
  exactAlias: boolean;
  exactProduct: boolean;
  proteinSignal: number | null;
};

const unitAliases: Record<string, string> = {
  bottles: 'bottle',
  bowls: 'bowl',
  cans: 'can',
  cups: 'cup',
  eggs: 'egg',
  handfuls: 'handful',
  ounces: 'oz',
  ounce: 'oz',
  pieces: 'piece',
  scoops: 'scoop',
  servings: 'serving',
  slices: 'slice',
};

function normalizeSearchText(text: string) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeUnit(unit: string) {
  return unitAliases[unit.toLowerCase()] ?? unit.toLowerCase();
}

function tokenize(text: string) {
  return normalizeSearchText(text)
    .split(' ')
    .filter(Boolean);
}

function countOverlap(left: string[], right: string[]) {
  const rightSet = new Set(right);
  return left.reduce((count, token) => count + (rightSet.has(token) ? 1 : 0), 0);
}

function brandMatches(foodBrand: string | null | undefined, requestedBrand: string | null | undefined, searchText = '') {
  if (!requestedBrand) return true;
  const normalizedFoodBrand = normalizeSearchText(foodBrand ?? '');
  const normalizedRequestedBrand = normalizeSearchText(requestedBrand);
  if (normalizedFoodBrand === normalizedRequestedBrand) return true;

  if (normalizedRequestedBrand === 'fairlife' && normalizedFoodBrand === 'core power') {
    const normalizedSearch = normalizeSearchText(searchText);
    return normalizedSearch.includes('core power') || normalizedSearch.includes('elite') || extractProteinSignal(normalizedSearch) !== null;
  }

  return false;
}

function extractProteinSignal(text: string) {
  const normalized = normalizeSearchText(text);
  if (!/\b(?:protein|shake|bar|fairlife|core power|premier|quest|muscle milk)\b/.test(normalized)) {
    return null;
  }

  const match = normalized.match(/\b(\d{2})\s*(?:g|gram|grams)\b/);
  const normalizedProteinSizeMatch = match ?? normalized.match(/\b(\d{2})\b/);
  if (!normalizedProteinSizeMatch) return null;

  const value = Number(normalizedProteinSizeMatch[1]);
  return value >= 20 && value <= 50 ? value : null;
}

const flavorWords = new Set([
  'chocolate', 'vanilla', 'strawberry', 'cream', 'caramel', 'peanut', 'mint', 'birthday', 'cinnamon', 'banana',
  'coffee', 'mocha', 'cherry', 'lemon', 'blueberry', 'raspberry', 'coconut', 'almond', 'maple', 'honey', 'chip',
  'nacho', 'bbq', 'ranch', 'cheddar', 'sour', 'salted', 'pumpkin', 'cake', 'brownie', 'smores', 'fudge', 'orange',
]);

/** "Quest cookies and cream" is not the "Quest Chocolate Chip Cookie": each names a flavor the other lacks. */
function flavorConflict(food: CatalogFoodRecord, normalizedQuery: string) {
  const queryWords = new Set(normalizedQuery.split(' '));
  const foodWords = new Set(normalizeSearchText(food.canonicalName).split(' '));
  const foodFlavors = [...foodWords].filter((word) => flavorWords.has(word));
  if (!foodFlavors.length) return false;
  const queryFlavors = [...queryWords].filter((word) => flavorWords.has(word));
  return queryFlavors.some((word) => !foodWords.has(word)) && foodFlavors.some((word) => !queryWords.has(word));
}

function scoreCatalogFoodMatch(food: CatalogFoodRecord, text: string, brand?: string | null): CatalogFoodMatch | null {
  const normalized = normalizeSearchText(text);
  if (flavorConflict(food, normalized)) return null;
  const aliasScores = food.aliases.map((alias) => {
    const normalizedAlias = normalizeSearchText(alias);
    const exactAlias = normalizedAlias === normalized;
    const includes = normalized.includes(normalizedAlias) || normalizedAlias.includes(normalized);
    const aliasTokens = tokenize(alias);
    const normalizedTokens = tokenize(normalized);
    const overlap = countOverlap(normalizedTokens, aliasTokens);

    let score = 0;
    if (exactAlias) score += 130;
    else if (includes) score += 82;
    else if (overlap) score += overlap * 9;

    if (brand && brandMatches(food.brand, brand, normalized)) {
      score += 18;
    }

    const canonicalTokens = tokenize(food.canonicalName);
    score += countOverlap(normalizedTokens, canonicalTokens) * 6;

    const proteinSignal = extractProteinSignal(normalized);
    if (proteinSignal !== null) {
      const proteinGap = Math.abs(proteinSignal - food.protein);
      if (proteinGap <= 1.5) score += 74;
      else if (proteinGap <= 4) score += 36;
      else if (proteinGap >= 8) score -= 26;
    }

    if (normalized.includes('elite')) {
      score += normalizeSearchText(food.canonicalName).includes('elite') ? 40 : -18;
    }

    if (normalized.includes('nutrition plan')) {
      score += normalizeSearchText(food.canonicalName).includes('nutrition plan') ? 34 : -16;
    }

    if (normalized.includes('core power')) {
      score += normalizeSearchText(food.canonicalName).includes('core power') ? 28 : -12;
    }

    if (/(?:shake|protein|bottle|drink)/.test(normalized)) {
      score += 6;
    }

    return {
      food,
      score,
      exactAlias,
      exactProduct: exactAlias || (proteinSignal !== null && Math.abs(proteinSignal - food.protein) <= 1.5),
      proteinSignal,
    };
  });

  return aliasScores
    .filter((candidate) => candidate.score >= 24)
    .sort((left, right) => right.score - left.score || Number(right.exactAlias) - Number(left.exactAlias))[0] ?? null;
}

export function getNutritionSourceById(id: string) {
  return catalogData.sources.find((source) => source.id === id) ?? null;
}

export function getCatalogFoods() {
  return catalogData.foods.filter((food) => food.active);
}

export function findCatalogFoodById(id: string) {
  return getCatalogFoods().find((food) => food.id === id) ?? null;
}

// Lowercase "one birthday cake" can be a quantity, not the ONE bar brand.
function ambiguousCake(text: string) {
  return normalizeSearchText(text) === 'one birthday cake' && !/^ONE\b/.test(text.trim());
}

export function findCatalogFoodByAlias(alias: string, brand?: string | null) {
  if (!brand && ambiguousCake(alias)) return null;
  const normalized = normalizeSearchText(alias);
  return (
    getCatalogFoods().find(
      (food) =>
        brandMatches(food.brand, brand, normalized) &&
        food.aliases.some((candidate) => normalizeSearchText(candidate) === normalized)
    ) ?? null
  );
}

// A label applies to one exact product. Keep these rows out of fuzzy scoring.
const labelByName = new Map<string, CatalogFoodRecord>();
const generalFoods = getCatalogFoods().filter(food => {
  if (!food.id.startsWith('snack_')) return true;
  for (const alias of food.aliases) labelByName.set(normalizeSearchText(alias), food);
  return false;
});

export function snackLabel(name: string) {
  if (ambiguousCake(name)) return undefined;
  return labelByName.get(normalizeSearchText(name));
}

export function findCatalogFoodMatch(text: string, brand?: string | null) {
  const normalized = normalizeSearchText(text);
  if (!normalized) {
    return null;
  }

  if (!brand && ambiguousCake(text)) return null;
  const label = labelByName.get(normalized);
  if (label && brandMatches(label.brand, brand, normalized)) {
    return { food: label, score: 130, exactAlias: true, exactProduct: true, proteinSignal: null };
  }
  return (
    generalFoods
      .filter((food) => brandMatches(food.brand, brand, normalized))
      .map((food) => scoreCatalogFoodMatch(food, normalized, brand))
      .filter((candidate): candidate is CatalogFoodMatch => Boolean(candidate))
      .filter(({ food, exactAlias }) => exactAlias || (
        food.id !== 'warheads_extreme_sour' && food.id !== 'snickers_fun_size'
        && permitsSnackMatch(normalized, [food.canonicalName, ...food.aliases])
      ))
      .sort((left, right) => right.score - left.score || Number(right.exactAlias) - Number(left.exactAlias))[0] ?? null
  );
}

export function findCatalogFoodByBestMatch(text: string, brand?: string | null) {
  return findCatalogFoodMatch(text, brand)?.food ?? null;
}

function formatSourceNote(food: CatalogFoodRecord) {
  const source = getNutritionSourceById(food.sourceId);
  if (!source) return 'Matched to trusted catalog entry';
  return `Matched to trusted catalog entry from ${source.name}`;
}

export function scaleCatalogFood(food: CatalogFoodRecord, quantity: number, unit?: string): ParsedFoodItem {
  const source = getNutritionSourceById(food.sourceId);
  const normalizedUnit = normalizeUnit(unit ?? food.servingUnit);
  const normalizedServingUnit = normalizeUnit(food.servingUnit);
  const servingGrams = 'servingGrams' in food ? Number(food.servingGrams) : null;
  const hasServingGrams = servingGrams !== null && Number.isFinite(servingGrams) && servingGrams > 0;
  const usesServingWeight = ['g', 'oz'].includes(normalizedUnit) && normalizedServingUnit !== 'g' && hasServingGrams;
  const providerServingQuantity = usesServingWeight
    ? servingGrams ?? food.servingQuantity
    : food.servingQuantity;
  const providerServingUnit = usesServingWeight
    ? 'g'
    : normalizedServingUnit;
  const scaling = computeServingScaleFactor({
    requestedQuantity: quantity,
    requestedUnit: normalizedUnit,
    providerServingQuantity,
    providerServingUnit,
  });
  const factor = scaling?.scaleFactor ?? 1;
  const displayQuantity = scaling ? quantity : food.servingQuantity;
  const displayUnit = scaling ? normalizedUnit : normalizedServingUnit;
  const baseNote = formatSourceNote(food);
  const incompatibleServing = !scaling;

  return {
    food_name: food.canonicalName,
    quantity: displayQuantity,
    unit: displayUnit,
    calories: Math.round(food.calories * factor * 100) / 100,
    protein: Math.round(food.protein * factor * 100) / 100,
    carbs: Math.round(food.carbs * factor * 100) / 100,
    fat: Math.round(food.fat * factor * 100) / 100,
    fiber: Math.round(food.fiber * factor * 100) / 100,
    sugar: Math.round(food.sugar * factor * 100) / 100,
    sodium: Math.round(food.sodium * factor * 100) / 100,
    notes: incompatibleServing
      ? `${baseNote}. The requested ${quantity} ${normalizedUnit} could not be converted from ${food.servingQuantity} ${food.servingUnit}; review the provider serving before saving.`
      : usesServingWeight
        ? `${baseNote}. Scaled from the provider serving (${food.servingQuantity} ${food.servingUnit}, about ${servingGrams} g).`
        : baseNote,
    is_trusted: !incompatibleServing,
    source_type: (source?.sourceType as ParsedFoodItem['source_type']) ?? null,
    source_name: source?.name ?? null,
    confidence_label: incompatibleServing
      ? 'Estimated'
      : source?.sourceType === 'OFFICIAL_RESTAURANT'
        ? 'Verified'
        : source?.brand
          ? 'Verified'
          : 'Matched',
    match_type: source?.sourceType === 'OFFICIAL_RESTAURANT' ? 'exact_restaurant' : source?.brand ? 'exact_branded' : 'verified_database',
    catalog_food_id: food.id,
    review_status: incompatibleServing ? 'required' : undefined,
    userQuantity: quantity,
    userUnit: normalizedUnit,
  };
}

export function scaleParsedFoodItem(item: ParsedFoodItem, factor: number, unitOverride?: string): ParsedFoodItem {
  return {
    ...item,
    quantity: Math.round(item.quantity * factor * 100) / 100,
    unit: unitOverride ?? item.unit,
    calories: Math.round(item.calories * factor * 100) / 100,
    protein: Math.round(item.protein * factor * 100) / 100,
    carbs: Math.round(item.carbs * factor * 100) / 100,
    fat: Math.round(item.fat * factor * 100) / 100,
    fiber: Math.round(item.fiber * factor * 100) / 100,
    sugar: Math.round(item.sugar * factor * 100) / 100,
    sodium: Math.round(item.sodium * factor * 100) / 100,
    userQuantity: Math.round(item.quantity * factor * 100) / 100,
    userUnit: unitOverride ?? item.unit,
  };
}

export function makeCatalogMealResponse(mealType: MealTypeValue, items: ParsedFoodItem[], confidenceScore = 0.84): ParsedMealResponse {
  return normalizeParsedMealResponse({
    needs_clarification: false,
    clarifying_question: null,
    meal_type: mealType,
    confidence_score: confidenceScore,
    items,
  });
}

export function quantityMatch(text: string, regex: RegExp, defaultValue: number) {
  const match = text.match(regex);
  return match ? Number(match[1]) : defaultValue;
}

export function makeEstimatedItem(
  foodName: string,
  quantity: number,
  unit: string,
  nutrition: {
    calories: number;
    protein: number;
    carbs: number;
    fat: number;
    fiber?: number;
    sugar?: number;
    sodium?: number;
  },
  notes: string
): ParsedFoodItem {
  return {
    food_name: foodName,
    quantity,
    unit,
    calories: nutrition.calories,
    protein: nutrition.protein,
    carbs: nutrition.carbs,
    fat: nutrition.fat,
    fiber: nutrition.fiber ?? 0,
    sugar: nutrition.sugar ?? 0,
    sodium: nutrition.sodium ?? 0,
    notes,
    is_trusted: false,
    source_type: 'AI_ESTIMATE',
    source_name: 'Fallback estimate',
    confidence_label: 'Estimated',
    match_type: 'ai_estimate',
    catalog_food_id: null,
  };
}
