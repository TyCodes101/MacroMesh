import type { ParsedFoodItem } from '@/lib/ai/types';
import { usdaTableItem } from '@/lib/nutrition/providers/usdaTable';
import { matchUsdaTable, readAmount } from '@/lib/nutrition/usdaTable';
import { mealDescription } from '@/lib/nutrition/weighedFood';

/**
 * Reads a meal straight from the bundled USDA table, for when no AI model named the foods.
 * The chat fallback used to answer "1 cup miso soup" with a flat 300 kcal guess while USDA's
 * record for it sat unused. Every number here comes from a USDA row and one of its portions.
 */
function readFood(text: string): ParsedFoodItem | null {
  // "gyro sandwich" is one sandwich. A food USDA doesn't count ("hummus") has no amount to read.
  const stated = readAmount(text).amount.stated ? text : `1 ${text}`;
  const match = matchUsdaTable(stated);
  return match && !match.typicalAmount ? usdaTableItem(match, text, readAmount(text).name) : null;
}

/** The foods in the message, or null when any part of it can't be read from USDA. */
export function readSpokenMeal(message: string): ParsedFoodItem[] | null {
  const food = readFood(mealDescription(message));
  return food ? [food] : null;
}
