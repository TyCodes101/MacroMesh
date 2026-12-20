import { findUsdaRowChoice, usdaPortion, type UsdaRow } from '@/lib/nutrition/usdaTable';
import { usdaDisplayName } from '@/lib/nutrition/providers/usdaTable';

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

export function usdaDensityEstimate(input: {
  name: string;
  brand?: string | null;
  quantity: number;
  unit?: string | null;
  modelGrams?: number | null;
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
  if (/(?:^|,\s*)(?:nfs|ns as to [^,]+|fat added)(?:,|$)/i.test(choice.row.n)) return null;
  const kcalPer100 = (row: UsdaRow) => row.p[0];
  const mine = kcalPer100(choice.row);
  if (choice.rivals.some(rival => Math.max(kcalPer100(rival), mine) > RIVAL_RATIO * Math.min(kcalPer100(rival), mine) + 10)) return null;

  const unit = input.unit?.trim().toLowerCase() || null;
  const sized = unit && /^(?:small|medium|large|extra large|jumbo)$/.test(unit) ? unit.replace('extra large', 'extra') : null;
  const portion = unit && !/^(?:servings?|portions?|bowls?|plates?|orders?|whole)$/.test(unit)
    ? usdaPortion(choice.row, { quantity: input.quantity, unit: sized ? null : unit, size: sized, stated: true, name: input.name })
    : null;
  const grams = portion && !portion.typicalAmount ? portion.grams : input.modelGrams ?? null;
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
    gramsFrom: portion && !portion.typicalAmount ? 'usda_portion' : 'model',
    portionText: portion && !portion.typicalAmount ? portion.portionText : null,
  };
}
