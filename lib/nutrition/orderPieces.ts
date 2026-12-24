import type { ParsedFoodItem } from '@/lib/ai/types';
import { getCatalogFoods, scaleParsedFoodItem } from '@/lib/nutrition/catalog';
import { parseCount } from '@/lib/nutrition/quantityText';

/** "4 Count", "(2 Pack)" or "3 Piece" in the menu name, or the count the chain gives beside it. */
export function piecesPerOrder(catalogId: string | null | undefined, unit: string | null | undefined) {
  if (!catalogId || !/^orders?$/.test(unit ?? '')) return null;
  const food = getCatalogFoods().find(row => row.id === catalogId);
  if (!food || food.servingQuantity !== 1 || food.servingUnit !== 'order') return null;
  if ('servingPieces' in food) return Number(food.servingPieces);
  return Number(food.canonicalName.match(/\b(\d+)[- ]?(?:count|pack|piece)\b/i)?.[1] ?? 0) || null;
}

const orderWords = /\b(?:orders?|servings?|sides?|packs?|boxe?s?|(?:\d+|two|three|four|five|six|eight|ten|twenty)[- ]?(?:pieces?|pcs?|pc|counts?|ct))\b/i;

/**
 * "3 rangoons" are the 3 pieces in one order, not 3 orders. A count that fills whole orders keeps the
 * menu's numbers. Any other count is a share of an order, so it is an estimate.
 */
export function countPiecesNotOrders(item: ParsedFoodItem, message: string): ParsedFoodItem {
  const perOrder = piecesPerOrder(item.catalog_food_id, item.unit);
  if (!perOrder || perOrder < 2) return item;
  const said = item.userTextSpan || item.original_user_text || message;
  if (orderWords.test(said) || orderWords.test(message)) return item;
  const counts = [...message.matchAll(/(?<![\d.])(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+[a-z]/gi)].map(match => parseCount(match[1]!));
  if (!counts.includes(item.quantity)) return item;
  const orders = item.quantity / perOrder;
  const row = scaleParsedFoodItem(item, 1 / perOrder);
  if (Number.isInteger(orders)) return { ...row, quantity: orders };
  return {
    ...row, quantity: item.quantity, unit: 'piece', is_trusted: false, confidence_label: 'Estimated',
    notes: [item.notes, `One order is ${perOrder} pieces, so this is a share of it.`].filter(Boolean).join(' '),
  };
}
