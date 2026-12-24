import { nameWords, matchRow } from '@/lib/ai/removeFood';
import type { ParsedFoodItem } from '@/lib/ai/types';

/**
 * Follow-ups that say more about a food already on the card. They change that row. They never add a
 * second one, and they never touch another food.
 */

const weighed = /^(?:g|grams?|oz|ounces?)$/i;
const unsized = /^(?:servings?|portions?|orders?)$/i;
const opener = String.raw`(?:(?:it was|i had|i ate|there were|like|about|around|maybe)\s+)*`;

/**
 * "23 of them" for 28 g of almonds is 23 almonds, and "1/4 cup hummus" for a serving of hummus is that hummus.
 * The row can't be scaled to either, so the food is looked up again at the stated amount.
 */
export function restatedAmount(message: string, rows: ParsedFoodItem[]): { index: number; food: string } | null {
  const text = message.trim().replace(/[.!]+$/, '');
  const pieces = text.match(new RegExp(`^${opener}(\\d{1,3}) of (?:them|those|these)$`, 'i'));
  // "2 of those" is two servings. A larger count means single pieces.
  if (pieces && rows.length === 1 && weighed.test(rows[0]!.unit ?? '') && Number(pieces[1]) >= 5) return { index: 0, food: `${pieces[1]} ${rows[0]!.food_name}` };
  // A handful has no weight on file, so "it was a full cup" can't be scaled from it.
  const cup = rows.length === 1 && /^handfuls?$/i.test(rows[0]!.unit ?? '')
    ? text.match(/^(?:(?:no|oh|actually|it was|more like|make it|about)[\s,]+)*(an?|half an?|\d+(?:[./]\d+)?)\s*(?:(?:full|whole)\s+)?(cups?|tbsps?|oz|ounces?|g|grams?)$/i) : null;
  if (cup) return { index: 0, food: `${/^an?$/i.test(cup[1]!) ? '1' : cup[1]} ${cup[2]} ${rows[0]!.food_name.toLowerCase()}` };
  // "Make the chicken 6 oz" when it was logged as a serving.
  const set = text.match(/^(?:make|change) the ([a-z][a-z' -]+?) (?:to )?(\d+(?:\.\d+)?)\s*(cups?|tbsps?|tsps?|oz|ounces?|g|grams?)$/i);
  const target = set ? matchRow(set[1]!, rows) : null;
  if (set && target?.kind === 'one' && unsized.test(rows[target.index]!.unit ?? '')) return { index: target.index, food: `${set[2]} ${set[3]} ${set[1]}` };
  const measured = text.match(new RegExp(`^${opener}((?:\\d+\\s+)?\\d+(?:[./]\\d+)?|half an?|an?)\\s*(cups?|tbsps?|tablespoons?|tsps?|teaspoons?|oz|ounces?|g|grams?)\\s+(?:of\\s+)?(?:the\\s+)?([a-z][a-z' -]+)$`, 'i'));
  if (!measured || rows.length < 2 || /\b(?:and|with|plus|more|extra|instead)\b/i.test(measured[3]!)) return null;
  const match = matchRow(measured[3]!, rows);
  return match.kind === 'one' && unsized.test(rows[match.index]!.unit ?? '') ? { index: match.index, food: `${measured[1]} ${measured[2]} ${measured[3]}` } : null;
}

/**
 * "Muffin", then "banana nut from starbucks", came back as two muffins. The second message never says
 * "muffin", so it can only describe the first one. Returns the row it replaces.
 */
export function describedRow(message: string, before: ParsedFoodItem[], after: ParsedFoodItem[]): number | null {
  if (after.length !== before.length + 1 || /\b(?:add|added|also|and|plus|another|with|more|then|extra|too)\b|[+&,]/i.test(message)) return null;
  if (!before.every((row, index) => row.food_name === after[index]!.food_name)) return null;
  const said = new Set(nameWords(message));
  const added = new Set(nameWords(after.at(-1)!.food_name));
  const matches = before.flatMap((row, index) => {
    const name = nameWords(row.food_name);
    return name.length === 1 && added.size > 1 && added.has(name[0]!) && !said.has(name[0]!) ? [index] : [];
  });
  return matches.length === 1 ? matches[0]! : null;
}

/** "Burrito", a question about it, then "it had 850 calories": the food from the first message with the number from the second. */
export function foodThenCalories(message: string, previous: string | null | undefined): string | null {
  const calories = message.trim().match(/^(?:it|that|they|the label|the package)\s+(?:had|has|was|were|is|says?|said)\s+(?:(?:about|around|like)\s+)?(\d{2,4})\s*(?:k?cals?|calories)[.!]?$/i)?.[1];
  const food = previous?.trim().replace(/^(?:i\s+)?(?:just\s+)?(?:had|ate)\s+/i, '').replace(/[.!]+$/, '');
  return calories && food && /^[a-z][a-z' -]*$/i.test(food) && nameWords(food).length > 0 && nameWords(food).length <= 4 && !/\b(?:and|with|or)\b/i.test(food)
    ? `${food}, ${calories} calories` : null;
}
