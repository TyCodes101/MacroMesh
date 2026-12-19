import type { ParsedFoodItem } from '@/lib/ai/types';
import { weighedFood } from '../weighedFood';
import { deterministicParse } from '@/lib/nutrition/ir/deterministicParse';

/**
 * The amount the person typed for a food is a fact, not a hint. "1/2 c rice" logged as 1 cup, or
 * "600 grams of butter" logged as 1 tbsp, has the right food and the wrong number, so it can't be
 * shown as Verified or Matched. This reads the amount from the person's own message (never the
 * model's rebuilt text) and compares it with the logged amount when both are in units that can be
 * compared: weight with weight, volume with volume, or a stated weight with the item's gram weight.
 *
 * It stays quiet whenever it can't be sure which words belong to which item: two items with the
 * same head word, a food named twice, "another"/"more" (a second serving), or a unit it can't
 * convert (a "grande" coffee, a "bowl").
 */

type AmountItem = Partial<Pick<ParsedFoodItem, 'food_name' | 'matched_query' | 'quantity' | 'unit' | 'normalizedGrams' | 'nutrition_basis'>>;

export const statedAmountMissReason = "This doesn't match the amount you said. Check the amount before saving.";

const gramsPer: Record<string, number> = { g: 1, kg: 1000, oz: 28.35, lb: 453.6 };
const mlPer: Record<string, number> = { ml: 1, l: 1000, cup: 240, tbsp: 15, tsp: 5, 'fl oz': 29.57 };

/** Drink containers a reference serving is often written in. */
const containerMl: Record<string, number> = { glass: 240, can: 355, mug: 240 };

const unitAliases: Record<string, string> = {
  g: 'g', gram: 'g', grams: 'g', gm: 'g', kg: 'kg', kgs: 'kg', oz: 'oz', ounce: 'oz', ounces: 'oz', lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb',
  ml: 'ml', l: 'l', liter: 'l', liters: 'l', cup: 'cup', cups: 'cup', c: 'cup', tbsp: 'tbsp', tbsps: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp',
  tsp: 'tsp', tsps: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp', 'fl oz': 'fl oz', floz: 'fl oz', 'fluid ounce': 'fl oz', 'fluid ounces': 'fl oz',
};

const secondServing = /\b(?:another|more|extra|again|second|seconds|refill|other)\b/;
const genericWords = new Set(['cooked', 'raw', 'plain', 'whole', 'fresh', 'grilled', 'baked', 'boiled', 'steamed', 'white', 'brown', 'large', 'small', 'medium', 'serving', 'regular', 'generic']);

function canonicalUnit(unit: string | null | undefined) {
  const key = (unit ?? '').toLowerCase().replace(/[^a-z\s]/g, '').replace(/\s+/g, ' ').trim();
  return unitAliases[key] ?? null;
}

function singular(word: string) {
  if (/(?:ies)$/.test(word)) return `${word.slice(0, -3)}y`;
  if (/(?:oes|ches|shes)$/.test(word)) return word.slice(0, -2);
  if (/[^s]s$/.test(word)) return word.slice(0, -1);
  return word;
}

function words(text: string | null | undefined) {
  return (text ?? '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(Boolean).map(singular);
}

/** The word that says what the food is: the last non-generic word of its name ("grilled chicken breast" -> breast). */
export function headWordOf(item: AmountItem) {
  const name = words((item.food_name ?? '').replace(/\(.*?\)|,.*$/g, ' ')).filter((word) => !genericWords.has(word));
  return name.at(-1) ?? null;
}

function gramsOf(item: AmountItem) {
  const grams = Number(item.normalizedGrams ?? 0);
  if (grams > 0) return grams;
  const basis = item.nutrition_basis;
  if (basis?.provider_weight_grams && basis.scale_factor > 0) return basis.provider_weight_grams * basis.scale_factor;
  return null;
}

export type StatedAmount = { qty: number; unit: string };

/** The one amount the person stated for this item in `message`, or null when there isn't exactly one. */
export function statedAmountFor(item: AmountItem, message: string | null | undefined): StatedAmount | null {
  if (!message || secondServing.test(message.toLowerCase())) return null;
  const head = headWordOf(item);
  if (!head) return null;
  // A trailing weight can follow a comma or a compound product name.
  // Bind it only to the full identity, never to a neighboring ingredient.
  const explicit = weighedFood(message);
  if (explicit && words(explicit.name).join(' ') === words(item.food_name).join(' ')) {
    return { qty: explicit.quantity, unit: explicit.unit };
  }
  const pieces = deterministicParse(message).filter((piece) => words(piece.food?.value ?? piece.text).includes(head));
  if (pieces.length !== 1) return null;
  // "2 cups rice with broccoli": one amount, two foods. Only judge a piece that names this one food.
  const pieceFood = pieces[0]!.food?.value ?? pieces[0]!.text;
  if (/\b(?:with|and|plus|alongside|on|in|over|topped)\b|[&+,]/i.test(pieceFood) || headWordOf({ food_name: pieceFood }) !== head) return null;
  const amount = pieces[0]!.amount?.value;
  const unit = canonicalUnit(amount?.unit);
  if (!amount || !unit || !(amount.qty > 0)) return null;
  // "half a cup of rice": a cup, halved.
  const fraction = pieces[0]!.fraction?.value;
  const qty = fraction && fraction > 0 && fraction < 1 ? amount.qty * fraction : amount.qty;
  // "two 2 oz steaks", "2 16 oz coffees": a count of containers, each that size. Not a total.
  const count = pieces[0]!.count?.value;
  if (count && count > 1) return null;
  return { qty, unit };
}

/** How far the logged amount is from the stated one (1 = same), or null when they can't be compared. */
export function statedAmountRatio(item: AmountItem, stated: StatedAmount): number | null {
  const loggedUnit = canonicalUnit(item.unit);
  const quantity = Number(item.quantity ?? 0);
  if (stated.unit in gramsPer) {
    const statedGrams = stated.qty * gramsPer[stated.unit]!;
    if (loggedUnit && loggedUnit in gramsPer && quantity > 0) return (quantity * gramsPer[loggedUnit]!) / statedGrams;
    const grams = gramsOf(item);
    if (grams) return grams / statedGrams;
    // A stated weight logged as spoons, cups or "1 serving" with no weight behind it was never
    // scaled to what the person said, so it can't be confirmed.
    return Number.POSITIVE_INFINITY;
  }
  if (stated.unit in mlPer) {
    if (loggedUnit && loggedUnit in mlPer && quantity > 0) return (quantity * mlPer[loggedUnit]!) / (stated.qty * mlPer[stated.unit]!);
    return null;
  }
  return null;
}

/**
 * True when the item's amount clearly differs from what the person said for it. `siblings` are the
 * other items in the same meal: an item that shares its head word with another is never judged.
 */
export function statedAmountMiss(item: AmountItem, message: string | null | undefined, siblings: AmountItem[] = []): boolean {
  const head = headWordOf(item);
  if (!head || siblings.filter((other) => other !== item && headWordOf(other) === head).length) return false;
  const stated = statedAmountFor(item, message);
  if (!stated) return false;
  const ratio = statedAmountRatio(item, stated);
  if (ratio === null) return false;
  if (stated.unit in gramsPer) {
    const grams = stated.qty * gramsPer[stated.unit];
    return Math.abs(1 - ratio) * grams > Math.max(0.51, grams * 0.01);
  }
  return ratio < 0.85 || ratio > 1.18;
}

/** Scales a fixed-serving estimate to the amount the person said, when the units are the same. */
export function scaleToStatedAmount<T extends AmountItem & Pick<ParsedFoodItem, 'calories' | 'protein' | 'carbs' | 'fat'> & Partial<Pick<ParsedFoodItem, 'fiber' | 'sugar' | 'sodium'>>>(item: T, message: string | null | undefined): T {
  const stated = statedAmountFor(item, message);
  if (!stated) return item;
  const quantity = Number(item.quantity ?? 0);
  if (!(quantity > 0)) return item;
  const loggedUnit = canonicalUnit(item.unit);
  // "300 ml milk" against a 1 cup reference, "500 ml coke" against a 12 fl oz can: same kind of
  // amount, so the reference scales to what was said.
  const loggedMl = loggedUnit && loggedUnit in mlPer ? mlPer[loggedUnit]! : containerMl[(item.unit ?? '').toLowerCase().replace(/(?:es|s)$/, '')];
  const volumeFactor = stated.unit in mlPer && loggedUnit !== stated.unit && loggedMl
    ? (stated.qty * mlPer[stated.unit]!) / (quantity * loggedMl)
    : null;
  if (!volumeFactor && (loggedUnit !== stated.unit || Math.abs(quantity - stated.qty) < 1e-9)) return item;
  const factor = volumeFactor ?? stated.qty / quantity;
  const scale = (value: number | null | undefined) => (value == null ? value : Number((Number(value) * factor).toFixed(1)));
  return {
    ...item,
    quantity: stated.qty,
    ...(volumeFactor ? { unit: stated.unit } : {}),
    calories: scale(item.calories) as number,
    protein: scale(item.protein) as number,
    carbs: scale(item.carbs) as number,
    fat: scale(item.fat) as number,
    ...(item.fiber != null ? { fiber: scale(item.fiber) } : {}),
    ...(item.sugar != null ? { sugar: scale(item.sugar) } : {}),
    ...(item.sodium != null ? { sodium: scale(item.sodium) } : {}),
  };
}
