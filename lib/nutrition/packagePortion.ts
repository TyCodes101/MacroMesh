import type { ParsedFoodItem } from '@/lib/ai/types';
import { scaleCatalogFood, snackLabel } from './catalog';
import { parseCount } from './quantityText';
import { detectBrands } from './trust/brandLexicon';
import { splitFoods } from './trust/foodVocabulary';
import { usdaTableItem } from './providers/usdaTable';
import { findUsdaRow, foodWords, usdaRowById, type UsdaRow } from './usdaTable';
import { mealDescription } from './weighedFood';

/**
 * "A bag of popcorn", "2 boxes of Milk Duds": nobody knows the printed weight, so use the size USDA or the
 * label lists as the usual one, say which size was assumed, and mark it Estimated so it is easy to change.
 */
const packageText = /^(?:(\d+(?:\.\d+)?|an?|one|two|three|four|five|six|seven|eight|nine|ten|half an?|half) (?:of )?)?(?:(?:whole|entire|full|normal|normal[- ]sized?|regular|regular[- ]sized?|standard|average) )?(?:(\d+(?:\.\d+)?) ?-?(oz|ounces?|g|grams?) )?(?:(small|medium|large|big|mini|snack|single serving|snack[- ]size|individual) )?(bag|box|pack|packet|package)(?:e?s)? of (.+)$/;

const foodJoiner = /\s*(?:,|\s(?:and|&|\+|w\/|with|plus|then)\s)\s*(?:and\s+)?/i;

// "Chips" with no other word asks which ones; a bag of them is an ordinary bag of potato chips.
const plainChips = 2709421;

function packagePortions(row: UsdaRow, container: string) {
  // A theater sells popcorn by the order; people call that a bag.
  const word = container === 'box' ? /\bbox\b/i : /\b(?:bag|package|pouch|order)\b/i;
  return row.m.map(([text, grams]) => ({ text: String(text), grams: Number(grams) }))
    .filter(portion => /^1 /.test(portion.text) && word.test(portion.text) && portion.grams > 0 && !/100 calorie|cracker jack|juice/i.test(portion.text));
}

function usualPortion(row: UsdaRow, container: string, size: string | null) {
  const portions = packagePortions(row, container);
  if (!portions.length) return null;
  if (size) {
    const wanted = /^(?:mini|snack|individual|single serving)/.test(size) ? /\b(?:mini|snack|small|miniature)\b/i : size === 'big' ? /\blarge\b/i : new RegExp(`\\b${size}\\b`, 'i');
    const small = size === 'small' ? portions.find(portion => /\bsmall single serving\b/i.test(portion.text)) : null;
    return small ?? portions.find(portion => wanted.test(portion.text)) ?? null;
  }
  const typical = Number(row.m.find(([text]) => /^Quantity not specified/i.test(String(text)))?.[1] ?? 0);
  return portions.find(portion => /\bregular\b/i.test(portion.text))
    ?? portions.find(portion => /\b(?:NFS|NS as to size)\b/.test(portion.text))
    ?? [...portions].sort((a, b) => Math.abs(a.grams - typical) - Math.abs(b.grams - typical))[0]!;
}

export function packagePortion(message: string): ParsedFoodItem | null {
  if (message.length > 120 || /[?;+,]/.test(message)) return null;
  const match = mealDescription(message).replace(/\s+/g, ' ').match(packageText);
  if (!match) return null;
  const [, countText, weight, weightUnit, size = null, container, rawName] = match as unknown as [string, string?, string?, string?, string?, string?, string?];
  if (!container || !rawName) return null;
  const name = rawName.trim();
  const quantity = !countText ? 1 : /^half/.test(countText) ? 0.5 : /^\d/.test(countText) ? Number(countText) : parseCount(countText);
  if (!(quantity > 0 && quantity <= 20)) return null;
  const said = { original_user_text: message, userTextSpan: message };
  const plural = quantity === 1 ? container : container === 'box' ? 'boxes' : `${container}s`;

  // "A 3 oz bag of popcorn" states the weight, so nothing about the size is assumed.
  const statedGrams = weight ? Number(weight) * (weightUnit!.startsWith('g') ? 1 : 28.3495) : 0;
  const label = snackLabel(name);
  if (label && label.servingUnit === container && !size && !statedGrams) {
    const item = scaleCatalogFood(label, label.servingQuantity * quantity, label.servingUnit);
    return { ...item, ...said, is_trusted: false, confidence_label: 'Estimated',
      notes: `Label nutrition for the usual size: ${label.canonicalName}. Change the amount if yours was bigger or smaller.` };
  }
  if (label || detectBrands(name).length) return null;

  const row = name === 'chips' ? usdaRowById(plainChips) : findUsdaRow(name);
  // USDA's bag of raw apple is a pouch of slices; a bag of apples is groceries.
  const produce = row && /,\s*raw\b/i.test(row.n) && !statedGrams;
  const portion = !row || produce ? null : statedGrams ? { text: `${weight} ${weightUnit} ${container}`, grams: statedGrams } : usualPortion(row, container, size);
  if (!row || !portion) return null;
  const grams = portion.grams * quantity;
  const item = usdaTableItem({ row, grams, quantity, unit: container, portionText: portion.text, typicalAmount: false }, message, name);
  return {
    ...item, ...said, is_trusted: false, confidence_label: 'Estimated',
    notes: statedGrams
      ? `${quantity} ${plural} at the ${weight} ${weightUnit} you gave. ${item.notes.split(' USDA portion:')[0]}`
      : `Assumed ${quantity} ${plural} at USDA's size for a ${portion.text.replace(/^1 /, '').replace(/,? (?:NFS|NS as to size)$/, '')} (${Math.round(portion.grams)} g each). Change it if yours was bigger or smaller. ${item.notes.split(' USDA portion:')[0]}`,
  };
}

/** Every food in the message is a package with a known usual size, so the whole meal is ready to review. */
export function packagedFoods(message: string): ParsedFoodItem[] | null {
  if (/[?;+]/.test(message)) return null;
  const single = packagePortion(message);
  if (single) return [single];
  const parts = splitFoods(mealDescription(message), foodJoiner).map(part => part.trim()).filter(Boolean);
  const items = parts.map(packagePortion);
  return items.length && items.every((item): item is ParsedFoodItem => Boolean(item)) ? items : null;
}

/** A meal of packages and other foods, split so the packages keep their own size and the rest is read on its own. */
export function packagesInMeal(message: string) {
  if (/[?;+\n]|\b(?:no|not|without|instead|except|didn'?t|shared|split|from|at)\b/i.test(message)) return null;
  const parts = splitFoods(mealDescription(message), foodJoiner).map(part => part.trim()).filter(Boolean);
  const read = parts.map(part => ({ part, item: packagePortion(part) }));
  const items = read.flatMap(({ item }) => item ?? []);
  const rest = read.filter(({ item }) => !item).map(({ part }) => part);
  return items.length && rest.length ? { items, rest: rest.join(' and '), first: Boolean(read[0]!.item) } : null;
}

/** The package the person named for this one food in a longer meal ("eggs, toast and a bag of popcorn"). */
export function packageNamedFor(name: string, quantity: number, message: string): ParsedFoodItem | null {
  // Sharing a word isn't enough: a baked potato is not the bag of potato chips.
  const words = foodWords(name);
  const sameFood = (said: string) => {
    const named = foodWords(said);
    return words.length > 0 && words.at(-1) === named.at(-1) && words.every(word => named.includes(word));
  };
  const found = splitFoods(message, foodJoiner).map(part => packagePortion(part.trim()))
    .filter((item): item is ParsedFoodItem => Boolean(item))
    .filter(item => item.quantity === quantity && sameFood(item.userTextSpan ?? ''));
  return found.length === 1 ? found[0]! : null;
}
