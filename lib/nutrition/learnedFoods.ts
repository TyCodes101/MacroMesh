import type { ParsedFoodItem } from '@/lib/ai/types';
import { detectBrands, normalizeBrandText } from '@/lib/nutrition/trust/brandLexicon';
import { hasImpossibleMacros } from '@/lib/nutrition/trust/macroCheck';

/**
 * Foods a person corrected after logging. When they edit a logged food (calories, macros, or which
 * food it is), the corrected version is remembered under the name the app logged it as. The next time
 * they log that name without a brand ("my usual smoothie", "protein shake"), the remembered version is
 * used instead of a database guess, because their own correction is the best source for their own food.
 */
export type LearnedFood = {
  matchKey: string;
  foodName: string;
  quantity: number;
  unit: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  sugar: number;
  sodium: number;
  updatedAt?: string | null;
  /** They added this food by hand, with its own name and label numbers. */
  own?: true;
};

export type LearnedFoodLookupItem = {
  name: string;
  brand: string | null;
  quantity: number;
  unit: string | null;
  modifiers?: string[];
};

export const learnedFoodProvider = 'user_correction';
export const learnedFoodSourceName = 'Your saved version';

// Words that describe whose food it is or how often they have it, not what it is.
const possessiveWords = new Set([
  'my', 'mine', 'usual', 'regular', 'normal', 'typical', 'same', 'the', 'a', 'an', 'our', 'go', 'to',
  'favorite', 'favourite', 'standard', 'everyday', 'daily', 'morning', 'homemade', 'home', 'made',
]);

const genericUnits = new Set(['', 'serving', 'servings', 'each', 'item', 'items', 'piece', 'pieces', 'portion', 'portions']);

// Not grammar, just one spelling for both forms: berry/berries -> berrie, smoothie/smoothies -> smoothie.
function singular(word: string) {
  if (word.length <= 3) return word;
  if (/ies$/.test(word)) return word.slice(0, -1);
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ie`;
  if (/(?:ches|shes|sses|xes)$/.test(word)) return word.slice(0, -2);
  if (/[^s]s$/.test(word)) return word.slice(0, -1);
  return word;
}

/** The name a food is remembered under: lowercase words, no possessives, last word singular. */
export function learnedFoodMatchKey(name: string) {
  const words = name
    .toLowerCase()
    .replace(/[’']s\b/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
  const meaningful = words.filter((word) => !possessiveWords.has(word));
  if (!meaningful.length) return '';
  meaningful[meaningful.length - 1] = singular(meaningful[meaningful.length - 1]);
  return meaningful.join(' ');
}

function roundOne(value: number) {
  return Math.round(value * 10) / 10;
}

function unitKey(unit: string | null | undefined) {
  return singular((unit ?? '').trim().toLowerCase());
}

function headWord(key: string) {
  return key.split(' ').at(-1) ?? '';
}

/**
 * Whether the name the app logged should also point at the corrected food. Only when the correction
 * keeps the same kind of food ("smoothie" -> "green protein smoothie"). When the app named a different
 * food altogether ("milkshake" -> "protein shake", "grilled chicken breast" -> "chicken caesar wrap"),
 * the app misheard: remembering the old name would log the wrong food every time someone means it.
 */
export function shouldRememberUnderLoggedName(loggedKey: string, correctedKey: string) {
  if (!loggedKey || !correctedKey) return false;
  return loggedKey === correctedKey || headWord(loggedKey) === headWord(correctedKey);
}

const maxRememberedCalories = 5_000;

/**
 * Numbers a remembered food must pass before it is saved or reused: real calories, macros that can
 * add up to them, and a believable single portion. A typo ("38000") is logged once, not remembered.
 */
export function isPlausibleLearnedFood(food: Pick<LearnedFood, 'quantity' | 'calories' | 'protein' | 'carbs' | 'fat' | 'fiber'>) {
  const values = [food.quantity, food.calories, food.protein, food.carbs, food.fat, food.fiber];
  if (!values.every((value) => Number.isFinite(value) && value >= 0)) return false;
  if (!(food.quantity > 0) || food.calories > maxRememberedCalories) return false;
  if (food.calories === 0 && food.protein + food.carbs + food.fat > 5) return false;
  return !hasImpossibleMacros(food);
}

type ComparableItem = Pick<ParsedFoodItem, 'food_name' | 'quantity' | 'unit' | 'calories' | 'protein' | 'carbs' | 'fat'>;

function perUnitCalories(item: ComparableItem) {
  return item.quantity > 0 ? item.calories / item.quantity : item.calories;
}

/**
 * A correction worth remembering changes what the food is: its name, or its calories for the same
 * amount. Changing only how much was eaten (2 eggs -> 3 eggs) is a one-off portion edit, not a
 * correction to the food, so it is not remembered.
 */
export function isMeaningfulFoodCorrection(before: ComparableItem, after: ComparableItem) {
  const renamed = learnedFoodMatchKey(before.food_name) !== learnedFoodMatchKey(after.food_name);
  if (renamed) return true;

  const sameAmount = Math.abs(before.quantity - after.quantity) < 1e-6 && unitKey(before.unit) === unitKey(after.unit);
  const beforeCalories = sameAmount ? before.calories : perUnitCalories(before);
  const afterCalories = sameAmount ? after.calories : perUnitCalories(after);
  if (!sameAmount && unitKey(before.unit) !== unitKey(after.unit)) {
    // A different unit with no other change can't be compared; only remember it if the totals moved too.
    return Math.abs(before.calories - after.calories) >= 15;
  }
  const calorieDelta = Math.abs(beforeCalories - afterCalories);
  const calorieChanged = calorieDelta >= (sameAmount ? 15 : 5) && calorieDelta >= 0.08 * Math.max(beforeCalories, afterCalories, 1);
  const macroChanged = sameAmount && ['protein', 'carbs', 'fat'].some((key) => {
    const delta = Math.abs(Number(before[key as keyof ComparableItem]) - Number(after[key as keyof ComparableItem]));
    return delta >= 5;
  });
  return calorieChanged || macroChanged;
}

/**
 * Pairs a meal's items before and after an edit and returns the corrected foods to remember.
 * Items are paired by name, and a renamed item by its position when the item count is unchanged.
 */
export function learnedFoodsFromMealEdit(before: ParsedFoodItem[], after: ParsedFoodItem[]): LearnedFood[] {
  if (!before.length || !after.length) return [];
  const learned = new Map<string, LearnedFood>();
  const samePositions = before.length === after.length;
  const afterKeys = new Set(after.map((item) => learnedFoodMatchKey(item.food_name)));

  after.forEach((item, index) => {
    const key = learnedFoodMatchKey(item.food_name);
    const byName = before.find((candidate) => learnedFoodMatchKey(candidate.food_name) === key);
    // A renamed item pairs with the item in its old position, unless that one is still in the meal by name.
    const byPosition = samePositions && !afterKeys.has(learnedFoodMatchKey(before[index].food_name)) ? before[index] : undefined;
    const previous = byName ?? byPosition;
    if (!previous || !isMeaningfulFoodCorrection(previous, item)) return;
    if (!(item.quantity > 0) || !(item.calories >= 0)) return;

    const remembered: Omit<LearnedFood, 'matchKey'> = {
      foodName: item.food_name.trim(),
      quantity: item.quantity,
      unit: item.unit?.trim() || 'serving',
      calories: roundOne(item.calories),
      protein: roundOne(item.protein),
      carbs: roundOne(item.carbs),
      fat: roundOne(item.fat),
      fiber: roundOne(item.fiber ?? 0),
      sugar: roundOne(item.sugar ?? 0),
      sodium: roundOne(item.sodium ?? 0),
    };

    if (!isPlausibleLearnedFood(remembered)) return;

    // Remember it under the name they gave it, and under the name the app logged ("smoothie") when the
    // correction is the same kind of food.
    const loggedKey = learnedFoodMatchKey(previous.food_name);
    const correctedKey = learnedFoodMatchKey(item.food_name);
    const keys = shouldRememberUnderLoggedName(loggedKey, correctedKey) ? [loggedKey, correctedKey] : [correctedKey];
    for (const key of keys) {
      if (key && !learned.has(key)) learned.set(key, { matchKey: key, ...remembered });
    }
  });

  return [...learned.values()];
}

/**
 * A remembered key scoped to one brand: "mcd chicken sandwich" and "chicken sandwich" from
 * McDonald's both become "mcdonalds chicken sandwich", so a Chick-fil-A answer can't overwrite it.
 */
export function brandScopedMatchKey(name: string, brand: string) {
  const entry = detectBrands(brand)[0] ?? detectBrands(name)[0];
  let text = normalizeBrandText(name);
  for (const alias of entry ? [entry.canonical, ...entry.aliases] : [brand]) text = text.split(` ${normalizeBrandText(alias).trim()} `).join(' ');
  return learnedFoodMatchKey(`${entry?.canonical ?? brand} ${text}`);
}

export function findLearnedFood(item: LearnedFoodLookupItem, learnedFoods: LearnedFood[] | undefined) {
  if (!learnedFoods?.length) return null;
  const brand = item.brand?.trim();
  const compact = (text: string) => text.toLowerCase().replace(/[’']s\b/g, '').replace(/[^a-z0-9]+/g, '');
  // A named brand or restaurant means a specific product, which the databases cover, unless this person
  // told us which one they meant: then the remembered food must carry that same brand.
  const key = learnedFoodMatchKey(brand ? item.name.replace(new RegExp(`\\b${brand.replace(/[^a-z0-9 ]/gi, '.?')}s?\\b`, 'i'), ' ') : item.name);
  if (!key) return null;
  if (brand) {
    const scoped = brandScopedMatchKey(item.name, brand);
    return learnedFoods.find((food) => (food.matchKey === scoped || food.matchKey === key) && compact(food.foodName).includes(compact(brand)) && isPlausibleLearnedFood(food)) ?? null;
  }
  // Rows saved before the plausibility check existed are skipped here, so the normal lookup runs.
  return learnedFoods.find((food) => food.matchKey === key && isPlausibleLearnedFood(food)) ?? null;
}

/** How many of the remembered portions this mention is, or null when the amounts can't be compared. */
function portionFactor(item: LearnedFoodLookupItem, learned: LearnedFood) {
  const quantity = item.quantity > 0 ? item.quantity : 1;
  const itemUnit = unitKey(item.unit);
  const learnedUnit = unitKey(learned.unit);
  if (itemUnit === learnedUnit) return quantity / learned.quantity;
  // "2 of my smoothies" counts remembered portions.
  if (genericUnits.has(itemUnit)) return genericUnits.has(learnedUnit) ? quantity / learned.quantity : quantity;
  return null;
}

/**
 * The remembered food for this mention, scaled to the amount they named. Returns null when nothing is
 * remembered under this name, or when they named an amount in a unit that can't be compared with the
 * remembered one ("200 g rice" against a remembered cup), so the normal lookup handles it.
 */
export function buildLearnedFoodItem(item: LearnedFoodLookupItem, learnedFoods: LearnedFood[] | undefined): ParsedFoodItem | null {
  const learned = findLearnedFood(item, learnedFoods);
  if (!learned) return null;
  const factor = portionFactor(item, learned);
  if (factor === null || !(factor > 0)) return null;
  const scale = (value: number) => roundOne(value * factor);
  const sameAsRemembered = Math.abs(factor - 1) < 1e-6;
  return {
    food_name: learned.foodName,
    quantity: roundOne(learned.quantity * factor),
    unit: learned.unit,
    calories: scale(learned.calories),
    protein: scale(learned.protein),
    carbs: scale(learned.carbs),
    fat: scale(learned.fat),
    fiber: scale(learned.fiber),
    sugar: scale(learned.sugar),
    sodium: scale(learned.sodium),
    notes: learned.own ? 'Using the food you added.' : sameAsRemembered
      ? 'Using the version you corrected before.'
      : `Using the version you corrected before, scaled to ${roundOne(learned.quantity * factor)} ${learned.unit}.`,
    is_trusted: true,
    source_type: 'GENERIC_REFERENCE',
    source_name: learnedFoodSourceName,
    confidence_label: 'Matched',
    match_type: 'verified_database',
    matched_query: item.name,
    original_user_text: null,
    provider_used: learnedFoodProvider,
    used_ai_fallback: false,
    catalog_food_id: null,
    confidence: 0.9,
  };
}

export function isLearnedFoodItem(item: Pick<ParsedFoodItem, 'provider_used'>) {
  return item.provider_used === learnedFoodProvider;
}
