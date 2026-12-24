import { scalePortion } from '@/lib/nutrition/scaling';
import { permitsSnackMatch } from './snackIdentity';
import { brandLexicon, normalizeBrandText } from './trust/brandLexicon';
import { isFoodNoun } from './trust/foodVocabulary';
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

function countOverlap(left: string[], right: Set<string>) {
  return left.reduce((count, token) => count + (right.has(token) ? 1 : 0), 0);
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

const dietWords = /\b(?:diet|zero|sugar free)\b/;

// Index the static label text once. Never cache user queries or personalized results.
// The menu name inside a chain alias: "mcdonalds hotcakes" and "hotcakes from mcdonalds" are both
// "hotcakes". Null when the alias doesn't name the chain at its start or end.
function withoutBrand(text: string, brandCompact: string) {
  const tokens = text.split(' ');
  for (let n = 1; n <= 3 && n < tokens.length; n += 1) {
    if (tokens.slice(0, n).join('') === brandCompact) return tokens.slice(n).join(' ');
    const tail = tokens.slice(-n);
    const joiner = tokens[tokens.length - n - 1];
    if (tail.join('') === brandCompact && (joiner === 'from' || joiner === 'at') && tokens.length - n - 1 > 0) {
      return tokens.slice(0, tokens.length - n - 1).join(' ');
    }
  }
  return null;
}

function indexFood(food: CatalogFoodRecord) {
  const canonical = normalizeSearchText(food.canonicalName);
  const words = new Set(canonical.split(' '));
  const flavors = [...words].filter(word => flavorWords.has(word));
  const brandWords = new Set(normalizeSearchText(food.brand ?? '').split(' ').filter(Boolean));
  const brandCompact = [...brandWords].join('');
  const aliases = food.aliases.map(alias => {
    const text = normalizeSearchText(alias);
    return { text, padded: ` ${text} `, tokens: new Set(text.split(' ')), menuText: brandCompact ? withoutBrand(text, brandCompact) : null };
  });
  const vocabulary = new Set([...words, ...aliases.flatMap(alias => [...alias.tokens])]);
  return { food, canonical, words, flavors, aliases, brandWords, vocabulary };
}

function catalogQuery(normalized: string) {
  const tokens = normalized.split(' ');
  const words = new Set(tokens);
  const flavors = [...words].filter(word => flavorWords.has(word));
  return { normalized, padded: ` ${normalized} `, tokens, words, flavors, proteinSignal: extractProteinSignal(normalized) };
}

const fillerWords = new Set(['a', 'an', 'the', 'of', 'from', 'at', 'with', 'and', 'or', 'my', 'some', 'i', 'had', 'ate', 'got',
  'small', 'medium', 'large', 'regular', 'kids', 'order', 'side', 'count', 'ct', 'piece', 'pc', 'serving', '1', '2', '3',
  'snack', 'pack', 'packs', 'bag', 'box', 'packet', 'bottle', 'can']);

function scoreCatalogFoodMatch(entry: ReturnType<typeof indexFood>, query: ReturnType<typeof catalogQuery>, brand?: string | null): CatalogFoodMatch | null {
  const { food, canonical, words, flavors, aliases, brandWords, vocabulary } = entry;
  const { normalized, tokens, proteinSignal } = query;
  // Most rows share no word with the query. Leave before comparing every alias.
  if (!tokens.some(token => vocabulary.has(token) || vocabulary.has(token.replace(/e?s$/, '')))
    && tokens.some(token => !fillerWords.has(token) && !brandWords.has(token))) return null;
  if (flavors.some(word => !query.words.has(word)) && query.flavors.some(word => !words.has(word))) return null;
  // A zero-calorie version answers only when the person asked for one: "coke" is not Coke Zero.
  if (dietWords.test(canonical) && !dietWords.test(normalized)) return null;
  if (!aliases.length) return null;

  // Every alias shares the same brand, canonical name and nutrition adjustments.
  let best = 0;
  let exactAlias = false;
  for (const alias of aliases) {
    if (alias.text === normalized) {
      exactAlias = true;
      best = Math.max(best, 130);
    } else if (brand && alias.menuText === normalized) {
      // The chain was named elsewhere in the meal and the rest is this row's exact menu name.
      best = Math.max(best, 120);
    } else if (query.padded.includes(alias.padded) || alias.padded.includes(query.padded)) {
      best = Math.max(best, 82);
    } else {
      best = Math.max(best, countOverlap(tokens, alias.tokens) * 9);
    }
  }
  // A brand name, a size or a filler word is not the food: "large lemonade from chick fil a"
  // shares "large chick fil a" with the large fries but nothing that says fries.
  // One shared word of a two-word food is not the food either: "cream cheese" is not mac and
  // cheese, "egg roll" is not an egg, "fried rice" is not white rice.
  if (best < 82) {
    const content = [...new Set(tokens.filter(token => !fillerWords.has(token) && !brandWords.has(token)))];
    const has = (token: string) => [token, token.replace(/e?s$/, '')].some(form => words.has(form) || aliases.some(alias => alias.tokens.has(form)));
    const shared = content.filter(has).length;
    // Only the brand was said ("goldfish" for Goldfish): nothing to check.
    if (content.length && shared === 0) return null;
    // "2 waters" is not "Oatmeal, cooked with water": what a food is made with doesn't name it.
    const [head = '', made = ''] = food.canonicalName.split(/ (?:with|in) /);
    const madeWith = new Set(normalizeSearchText(made).split(' '));
    const named = new Set(normalizeSearchText(head).split(' '));
    if (shared && content.filter(token => has(token) && !/^(?:cooked|raw|plain|prepared)$/.test(token)).every(token => [token, token.replace(/e?s$/, '')].some(form => madeWith.has(form)
        && !named.has(form) && !aliases.some(alias => alias.tokens.has(form))))) return null;
    // A chain's menu row must carry every food the person named: "cream cheese" from Panera is
    // not its mac and cheese. A typo ("waffle fres") is not a food word, so it doesn't count against it.
    if (getNutritionSourceById(food.sourceId)?.sourceType === 'OFFICIAL_RESTAURANT'
        && content.some(token => !has(token) && isFoodNoun(token))) return null;
  }
  let score = best + (brand ? 18 : 0) + countOverlap(tokens, words) * 6;
  if (proteinSignal !== null) {
    const gap = Math.abs(proteinSignal - food.protein);
    if (gap <= 1.5) score += 74;
    else if (gap <= 4) score += 36;
    else if (gap >= 8) score -= 26;
  }
  if (normalized.includes('elite')) score += canonical.includes('elite') ? 40 : -18;
  if (normalized.includes('nutrition plan')) score += canonical.includes('nutrition plan') ? 34 : -16;
  if (normalized.includes('core power')) score += canonical.includes('core power') ? 28 : -12;
  if (/(?:shake|protein|bottle|drink)/.test(normalized)) score += 6;
  if (score < 24) return null;
  exactAlias = exactAlias && best === 130;
  return { food, score, exactAlias,
    exactProduct: exactAlias || (proteinSignal !== null && Math.abs(proteinSignal - food.protein) <= 1.5), proteinSignal };
}

const foodsById = new Map(catalogData.foods.filter(food => food.active).map(food => [food.id, food]));
const sourcesById = new Map(catalogData.sources.map(source => [source.id, source]));

export function getNutritionSourceById(id: string) {
  return sourcesById.get(id) ?? null;
}

export function getCatalogFoods() {
  return catalogData.foods.filter((food) => food.active);
}

export function findCatalogFoodById(id: string) {
  return foodsById.get(id) ?? null;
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
}).map(indexFood);

export function snackLabel(name: string) {
  if (ambiguousCake(name)) return undefined;
  return labelByName.get(normalizeSearchText(name));
}

// Menu sizes and serving temperature are part of a chain item's identity: a large iced
// coffee is not the small hot one, and a footlong is not the 6-inch sub.
const sizeGroups = [['small', 'medium', 'large'], ['tall', 'grande', 'venti'], ['6 inch', 'footlong']];
function menuSizes(text: string) {
  const padded = ` ${text.replace(/\b(?:12 inch|foot long)\b/g, 'footlong').replace(/\bsix inch\b/g, '6 inch')} `;
  return sizeGroups.map(group => group.filter(size => padded.includes(` ${size} `)));
}
export function conflictsWithMenuSize(query: string, food: CatalogFoodRecord) {
  query = normalizeSearchText(query);
  const name = normalizeSearchText(food.canonicalName);
  const asked = menuSizes(query);
  const offered = menuSizes(name);
  if (asked.some((sizes, group) => sizes.length > 0 && offered[group].length > 0 && !sizes.some(size => offered[group].includes(size)))) return true;
  // So is a menu count: "8 count nuggets" is not the 12 or 30 count.
  const menuCount = (text: string) => text.match(/\b(\d+)\s*(?:count|ct|pc|pcs|piece|pieces)\b/)?.[1];
  const askedCount = menuCount(query);
  const offeredCount = menuCount(name);
  if (askedCount && offeredCount && askedCount !== offeredCount) return true;
  const iced = (text: string) => /\b(?:iced|cold)\b/.test(text);
  const hot = (text: string) => /\bhot\b/.test(text);
  return (iced(query) && hot(name)) || (hot(query) && iced(name));
}

// A chain's menu row needs the chain: "glazed donut" is not Dunkin's, "cheesecake" is not
// The Cheesecake Factory's. Exact aliases ("big mac") still name the item on their own.
const restaurantNames = new Map(brandLexicon.filter(entry => entry.kind === 'restaurant').map(entry =>
  [normalizeBrandText(entry.canonical).trim(), [entry.canonical, ...entry.aliases].map(name => normalizeBrandText(name).trim())]));
export function queryNamesChain(query: string, brand: string) {
  const brandKey = normalizeBrandText(brand).trim();
  const names = restaurantNames.get(brandKey) ?? [brandKey];
  const said = normalizeBrandText(query);
  return names.some(name => name && said.includes(` ${name} `));
}
function namesChain(query: string, food: CatalogFoodRecord) {
  if (getNutritionSourceById(food.sourceId)?.sourceType !== 'OFFICIAL_RESTAURANT' || !food.brand) return true;
  return queryNamesChain(query, food.brand);
}

// "A coke" came back as Coke Zero at 0 calories. A plain name is never the diet product.
export const dietVersion = /\b(?:diet|zero|light|lite|sugar[- ]free|unsweetened)\b/i;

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
  const query = catalogQuery(normalized);
  return (
    generalFoods
      .filter(({ food }) => brandMatches(food.brand, brand, normalized))
      .map((food) => scoreCatalogFoodMatch(food, query, brand))
      .filter((candidate): candidate is CatalogFoodMatch => Boolean(candidate))
      .filter(({ food }) => !conflictsWithMenuSize(normalized, food))
      .filter(({ food, exactAlias }) => exactAlias || !dietVersion.test(food.canonicalName) || dietVersion.test(text))
      .filter(({ food, exactAlias }) => exactAlias || Boolean(brand) || namesChain(text, food))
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
      ? 'Needs Review'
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
    ...scalePortion(item, factor),
    unit: unitOverride ?? item.unit,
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
