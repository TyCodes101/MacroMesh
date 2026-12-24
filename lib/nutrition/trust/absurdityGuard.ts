import { pieceLimit, piecesPerServing } from '../countSanity';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { deterministicParse } from '@/lib/nutrition/ir/deterministicParse';
import { irItemFor } from '@/lib/nutrition/ir/matchItem';

/**
 * Exit check for amounts nobody said. One logged item above these limits is a unit blow-up (an
 * 11,400 kcal Quest bar from a follow-up), unless the person stated a matching amount ("a whole
 * large pizza", "1 kg", "30 eggs"). Unstated blow-ups are recomputed from the record's own default
 * serving and marked Needs Review; stated ones are left alone for the implausible-amount check.
 */
export const ABSURD_ITEM_CALORIES = 3_000;
export const ABSURD_ITEM_GRAMS = 2_000;
export const ABSURD_ITEM_SERVINGS = 24;

export const absurdReason = "That amount looked far too large, so it's logged as one serving. Check the amount before saving.";

type GuardItem = Partial<Pick<ParsedFoodItem,
  'food_name' | 'quantity' | 'unit' | 'fiber' | 'sugar' | 'sodium' | 'original_user_text' | 'userTextSpan' | 'userQuantity'
  | 'normalizedGrams' | 'normalizedOunces' | 'nutrition_basis' | 'is_trusted'>>
  & Pick<ParsedFoodItem, 'calories' | 'protein' | 'carbs' | 'fat' | 'confidence_label' | 'review_status' | 'notes'>;

const gramsPer: Record<string, number> = { g: 1, kg: 1000, oz: 28.35, lb: 453.6, ml: 1, l: 1000, 'fl oz': 29.57 };

function impliedServings(item: GuardItem) {
  const basis = item.nutrition_basis;
  if (basis && (basis.type === 'per_serving' || basis.type === 'per_unit')) return basis.scale_factor;
  return null;
}

export type AbsurdityKind = 'calories' | 'grams' | 'servings';

export function absurdityOf(item: GuardItem): AbsurdityKind | null {
  if (Number(item.calories) > ABSURD_ITEM_CALORIES) return 'calories';
  if (Number(item.normalizedGrams ?? 0) > ABSURD_ITEM_GRAMS) return 'grams';
  const servings = impliedServings(item);
  if (servings !== null && servings > ABSURD_ITEM_SERVINGS) return 'servings';
  return null;
}

/**
 * True when the person's own words (`said`, the message they typed) state an amount at least this
 * large. Never the item's own text fields: those are rebuilt from the AI's quantity ("60 bars").
 */
export function statedAmountAllows(item: GuardItem, said?: string | null) {
  if (!said?.trim()) return false;
  const all = deterministicParse(said);
  const matched = irItemFor({ food_name: item.food_name ?? '' }, all) ?? (all.length === 1 ? all[0]! : null);
  const parsed = matched ? [matched] : [];
  const grams = Number(item.normalizedGrams ?? 0);
  const servings = impliedServings(item) ?? 0;
  for (const ir of parsed) {
    if (ir.wholeItem?.value) return true;
    if (ir.size?.value === 'family') return true;
    const amount = ir.amount?.value;
    if (amount && gramsPer[amount.unit] && grams > 0 && amount.qty * gramsPer[amount.unit]! >= grams * 0.8) return true;
    const count = ir.count?.value ?? (amount && !gramsPer[amount.unit] ? amount.qty : null);
    if (count && count >= 2 && (servings === 0 || count >= servings * 0.8) && Number(item.calories) / count <= ABSURD_ITEM_CALORIES) return true;
  }
  // Doubling 10 cans of coke is 20 cans. The card said 1 can while the reply said 20.
  const times = /\b(?:double|twice|2x)\b/i.test(said) ? 2 : /\b(?:triple|three times|3x)\b/i.test(said) ? 3 : 0;
  if (times && Number(item.calories) <= ABSURD_ITEM_CALORIES * times) return true;
  // "Make it 1000" states the count without the food.
  const set = said.match(/\b(?:make|change) (?:it|that) (?:to )?(\d+)(?=\s*(?:[.!,]|$))/i);
  return Boolean(set && Number(set[1]) >= 2 && Number(set[1]) === item.quantity && Number(item.calories) / item.quantity <= ABSURD_ITEM_CALORIES);
}

function round(value: number, places = 0) {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}

/**
 * Returns the item unchanged when it's within limits or the person stated the amount. Otherwise
 * returns it at the record's default serving (basis scale 1), or per one unit when there is no basis.
 */
export function guardAbsurdAmount<T extends GuardItem>(item: T, said?: string | null): T {
  const limit = pieceLimit(item.food_name ?? '');
  const count = item.quantity ?? 0;
  if (limit && count > 1 && piecesPerServing(1, item.unit) && item.calories / count > limit) {
    const source = item.nutrition_basis;
    const pieces = source && piecesPerServing(source.provider_quantity, source.provider_unit);
    if (source && pieces && source.type === 'per_serving' &&
        source.base_nutrition.calories / pieces <= limit && source.scale_factor === count) {
      const factor = count / pieces;
      const n = source.base_nutrition;
      const grams = source.provider_weight_grams;
      return { ...item, calories: round(n.calories * factor), protein: round(n.protein * factor, 1),
        carbs: round(n.carbs * factor, 1), fat: round(n.fat * factor, 1), fiber: round(n.fiber * factor, 1),
        sugar: round(n.sugar * factor, 1), sodium: round(n.sodium * factor),
        normalizedGrams: grams ? grams * factor : null, normalizedOunces: grams ? grams * factor / 28.35 : null,
        nutrition_basis: { ...source, scale_factor: factor }, is_trusted: false,
        confidence_label: item.confidence_label === 'Needs Review' ? 'Needs Review' : 'Estimated',
        notes: 'Scaled from ' + pieces + ' pieces per serving. Check the portion.' };
    }
    return { ...item, confidence_label: 'Needs Review', review_status: 'required', is_trusted: false,
      notes: 'The calories look too high per piece. Check pieces per serving before saving.' };
  }
  const kind = absurdityOf(item);
  if (!kind || statedAmountAllows(item, said)) return item;
  const notes = [item.notes, absurdReason].filter(Boolean).join(' ');
  const flagged = { confidence_label: 'Needs Review' as const, review_status: 'required' as const, is_trusted: false, notes };
  const basis = item.nutrition_basis;
  if (basis) {
    const base = basis.base_nutrition;
    return {
      ...item,
      ...flagged,
      quantity: basis.provider_quantity,
      unit: basis.provider_unit,
      calories: round(base.calories),
      protein: round(base.protein, 1),
      carbs: round(base.carbs, 1),
      fat: round(base.fat, 1),
      fiber: round(base.fiber, 1),
      sugar: round(base.sugar, 1),
      sodium: round(base.sodium),
      normalizedGrams: basis.provider_weight_grams ?? null,
      normalizedOunces: basis.provider_weight_grams ? round(basis.provider_weight_grams / 28.35, 2) : null,
      nutrition_basis: { ...basis, scale_factor: 1 },
    };
  }
  // No record basis: fall back to one unit of what was logged.
  const quantity = Number(item.quantity ?? 1);
  const divisor = quantity > 1 ? quantity : 1;
  const scale = (value: number | undefined, places = 1) => (typeof value === 'number' ? round(value / divisor, places) : value);
  return {
    ...item,
    ...flagged,
    quantity: divisor > 1 ? 1 : item.quantity,
    calories: round(item.calories / divisor),
    protein: round(item.protein / divisor, 1),
    carbs: round(item.carbs / divisor, 1),
    fat: round(item.fat / divisor, 1),
    fiber: scale(item.fiber),
    sugar: scale(item.sugar),
    sodium: scale(item.sodium, 0),
    normalizedGrams: typeof item.normalizedGrams === 'number' ? round(item.normalizedGrams / divisor) : item.normalizedGrams,
    normalizedOunces: typeof item.normalizedOunces === 'number' ? round(item.normalizedOunces / divisor, 2) : item.normalizedOunces,
  };
}
