import { findUsdaRowChoice, foodWords, singular, usdaPortion, type UsdaRow } from '@/lib/nutrition/usdaTable';
import { usdaDisplayName } from '@/lib/nutrition/providers/usdaTable';
import { preparationSensitive } from '@/lib/nutrition/trust/identityGate';

/**
 * When no record fits and the app falls back to the model's estimate, the model has still named the
 * food and its grams. If that name is exactly one bundled USDA row, USDA supplies the nutrients
 * (decision 0001: the AI names the food and grams, the database supplies the numbers). The grams
 * come from USDA's own household portion for the stated unit when it has one, otherwise from the
 * model. The row stays Estimated: the amount is still a guess.
 */
export type UsdaDensityEstimate = {
  grams: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  sugar: number;
  sodium: number;
  fdcId: number;
  rowName: string;
  gramsFrom: 'usda_portion' | 'model';
  portionText: string | null;
};

const round = (value: number) => Math.round(value * 10) / 10;

// Readings of the same words that disagree by more than this per 100 g are a different food, not a rounding difference.
const RIVAL_RATIO = 1.15;

const uncookedWords = /\b(?:raw|dry|uncooked|unprepared)\b/i;
const cookingWords = /\b(?:cooked|scrambled|fried|boiled|hard[- ]boiled|poached|grilled|baked|roasted|steamed|sauteed|sautéed|broiled|toasted|omelet(?:te)?)\b/i;

/**
 * "3 eggs scrambled" came back from the parser named "Egg, whole, raw", and the raw row's numbers were
 * logged for cooked eggs. A raw or dry row only stands when the person said so: never against a
 * cooking word, and never for a food that is normally eaten cooked (eggs, meat, rice, pasta).
 */
function uncookedRowForCookedFood(rowName: string, name: string, modifiers: string[]) {
  if (!uncookedWords.test(rowName)) return false;
  const notes = modifiers.join(' ');
  if (uncookedWords.test(notes)) return false;
  if (cookingWords.test(`${name} ${notes}`)) return true;
  const words = name.toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean);
  return words.some((word) => preparationSensitive.has(word) || preparationSensitive.has(word.replace(/s$/, '')));
}

/**
 * The display name without a "raw" the person never said ("Egg, whole, raw" for scrambled eggs),
 * with the cooking method from the parser's notes when it gave one.
 */
export function withoutUnsaidRaw(name: string, modifiers: string[] = []) {
  if (!/\b(?:raw|uncooked)\b/i.test(name) || /\b(?:raw|uncooked)\b/i.test(modifiers.join(' '))) return name;
  if (!uncookedRowForCookedFood(name, name.replace(/\b(?:raw|uncooked)\b/gi, ' '), modifiers)) return name;
  const method = modifiers.join(' ').match(cookingWords)?.[0]?.toLowerCase();
  const bare = name.replace(/,?\s*\b(?:raw|uncooked)\b/gi, '').replace(/\s+,/g, ',').replace(/,\s*$/, '').trim();
  return method && !new RegExp(`\\b${method}\\b`, 'i').test(bare) ? `${bare}, ${method}` : bare;
}

// Per 100 g, the model's guess and USDA's default row this far apart (either way) means the guess is wrong.
const FAR_RATIO = 1.4;

function modelFarFromRow(row: UsdaRow, calories?: number | null, grams?: number | null) {
  if (!calories || !grams || !(calories > 0) || !(grams > 0)) return false;
  const model = (calories / grams) * 100;
  const usda = row.p[0];
  return usda > 20 && Math.max(model, usda) > FAR_RATIO * Math.min(model, usda);
}

export function usdaDensityEstimate(input: {
  name: string;
  brand?: string | null;
  quantity: number;
  unit?: string | null;
  modelGrams?: number | null;
  /** The model's own calories for the item, to tell a rough guess from a wrong one. */
  modelCalories?: number | null;
  /** The parser's notes on the item ("preparation: scrambled"). */
  modifiers?: string[] | null;
}): UsdaDensityEstimate | null {
  if (input.brand?.trim()) return null;
  if (!(input.quantity > 0) || !Number.isFinite(input.quantity)) return null;
  const unitText = input.unit?.trim().toLowerCase() ?? '';
  // A weighed amount already has its own USDA path (SR rows bound to the stated grams).
  if (/^(?:g|grams?|kg|oz|ounces?|lbs?|pounds?|ml|l|fl oz)$/.test(unitText)) return null;
  const choice = findUsdaRowChoice(input.name);
  if (!choice) return null;
  // USDA's default rows ("Sweet potato, NFS", "NS as to fat") assume a preparation, often added fat,
  // that the person never said. They are not a safer number than the model's own.
  // Unless the model's own number is far from USDA's for that food: "1.5 cups chili" at 240 kcal
  // is 63 kcal/100 g against USDA's 119 for chili, which is a wrong guess, not a preparation choice.
  // The same goes when the plain row stands in for a default that adds fat.
  const defaultRow = Boolean(choice.withFat) || /(?:^|,\s*)(?:nfs|ns as to [^,]+|fat added)(?:,|$)/i.test(choice.row.n);
  if (defaultRow && !modelFarFromRow(choice.row, input.modelCalories, input.modelGrams)) return null;
  if (uncookedRowForCookedFood(choice.row.n, input.name, input.modifiers ?? [])) return null;
  const kcalPer100 = (row: UsdaRow) => row.p[0];
  const mine = kcalPer100(choice.row);
  if (choice.rivals.some(rival => Math.max(kcalPer100(rival), mine) > RIVAL_RATIO * Math.min(kcalPer100(rival), mine) + 10)) return null;

  const unit = input.unit?.trim().toLowerCase() || null;
  const sized = unit && /^(?:small|medium|large|extra large|jumbo)$/.test(unit) ? unit.replace('extra large', 'extra') : null;
  const portion = unit && !/^(?:servings?|portions?|bowls?|plates?|orders?|whole)$/.test(unit)
    ? usdaPortion(choice.row, { quantity: input.quantity, unit: sized ? null : unit, size: sized, stated: true, name: input.name })
    : null;
  // USDA's "slice" of banana is 9 g. A portion 4x off the parser's weight measures something else.
  // A sleeve is one size, and the parser took a whole sleeve of saltines for five crackers.
  const otherPiece = portion && !/^sleeves?$/.test(unitText) && input.modelGrams && Math.max(portion.grams, input.modelGrams) > 4 * Math.min(portion.grams, input.modelGrams);
  const usdaGrams = portion && !portion.typicalAmount && !otherPiece ? portion : null;
  // On USDA's default row the guess was far off, and either its grams or its calories may be the wrong half
  // ("hot dog on a bun", 150 g at 300 kcal). Only USDA's own amount is safe there: a measure the person
  // gave, or one of the food as USDA counts it ("1 sandwich").
  const counted = defaultRow && !usdaGrams && (!unit || /^(?:servings?|portions?|whole|each|items?)$/.test(unit) || foodWords(input.name).includes(singular(unit)))
    ? usdaPortion(choice.row, { quantity: input.quantity, unit: null, size: null, stated: true, name: input.name })
    : null;
  const fromUsda = usdaGrams ?? (counted && !counted.typicalAmount ? counted : null);
  if (defaultRow && !fromUsda) return null;
  const grams = fromUsda ? fromUsda.grams : input.modelGrams ?? null;
  if (!grams || !(grams > 0) || grams > 3000) return null;

  const [calories, protein, fat, carbs, fiber, sugar, sodium] = choice.row.p;
  const scale = grams / 100;
  return {
    grams: Math.round(grams),
    calories: Math.round(calories * scale),
    protein: round(protein * scale),
    carbs: round(carbs * scale),
    fat: round(fat * scale),
    fiber: round(fiber * scale),
    sugar: round(sugar * scale),
    sodium: Math.round(sodium * scale),
    fdcId: choice.row.f,
    rowName: usdaDisplayName(choice.row.n),
    gramsFrom: fromUsda ? 'usda_portion' : 'model',
    portionText: fromUsda ? fromUsda.portionText : null,
  };
}
