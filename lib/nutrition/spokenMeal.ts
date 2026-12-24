import type { ParsedFoodItem } from '@/lib/ai/types';
import { respellings } from '@/lib/nutrition/foodSpelling';
import { usdaTableItem } from '@/lib/nutrition/providers/usdaTable';
import { normalizeQuantityUnit } from '@/lib/nutrition/quantityText';
import { matchUsdaLoosely, namesAFood } from '@/lib/nutrition/usdaLoose';
import { foodWords, matchUsdaTable, readAmount, singular } from '@/lib/nutrition/usdaTable';
import { mealDescription } from '@/lib/nutrition/weighedFood';

/** Starts the note on a row whose name was a typo, so the person can see what it was read as. */
export const respelledNote = 'Read "';

/**
 * Reads a meal straight from the bundled USDA table, for when no AI model named the foods.
 * The chat fallback used to answer "1 cup miso soup" with a flat 300 kcal guess while USDA's
 * record for it sat unused. Every number here comes from a USDA row and one of its portions.
 */
function readFood(typed: string): ParsedFoodItem | null {
  const text = plainWords(typed);
  const food = readPlainFood(text);
  return food && text !== typed ? readAs(food, typed) : food;
}

const readAs = (food: ParsedFoodItem, typed: string): ParsedFoodItem => ({
  ...food, original_user_text: typed, userTextSpan: typed, notes: `${respelledNote}${typed}" as ${food.food_name.toLowerCase()}. ${food.notes}`,
});

/** "A bag of chips" could be 1 oz or 10: the size is a question, not something to read off a table. */
const unknownSize = /^(?:an?|one|two|three|\d+)?\s*(?:bag|box|package|pack|container|jar|tub|plate|bowl|order)s?\b/;

/** "A bowl of congee, 2 cups": the measure after the container is the amount. */
const containerThenMeasure = /^(?:(?:an?|one|1) )?(?:bowl|plate|can|tin|glass|mug|bag|box|container|tub) of ([a-z' ]+?),? (?:about |around |roughly )?(\d+(?:\.\d+)?|an?|one|half a|two|three)\s?(cups?|tbsp|tablespoons?|g|grams?|oz|ounces?|ml)$/;

function readPlainFood(typed: string): ParsedFoodItem | null {
  const text = typed.replace(containerThenMeasure, '$2 $3 $1');
  if (unknownSize.test(text) || !namesAFood(readAmount(text).name)) return null;
  const exact = readName(text) ?? readLoosely(text);
  if (exact || !readAmount(text).amount.stated) return exact;
  // Spelling is only guessed when exactly one USDA food comes out of it, and the row says so.
  const fixed = respellings(text).flatMap(spelling => readName(spelling) ?? []);
  const item = fixed[0];
  if (!item || new Set(fixed.map(option => option.sourceId)).size > 1) return null;
  return { ...readAs(item, text), is_trusted: false, confidence_label: 'Estimated' };
}

/** "Ritz crackers" with no number is a serving of them: one 3 g cracker is a small part of what people have. "Tacos" may be one. */
const TINY = 0.4;
function namesSeveral(text: string) {
  const { name, amount } = readAmount(text);
  const last = name.split(' ').at(-1) ?? '';
  return !amount.stated && !amount.unit && singular(last) !== last;
}

function readLoosely(text: string): ParsedFoodItem | null {
  const one = matchUsdaLoosely(text);
  const usual = one && namesSeveral(text) ? matchUsdaLoosely(`1 serving ${text}`) : null;
  const match = usual && usual.row === one!.row && one!.grams < TINY * usual.grams ? usual : one;
  return match && { ...usdaTableItem(match, text, readAmount(text).name), userTextSpan: text, is_trusted: false, confidence_label: 'Estimated' };
}

function readName(text: string): ParsedFoodItem | null {
  // "gyro sandwich" is one sandwich. A food USDA doesn't count ("hummus") has no amount to read.
  const match = matchUsdaTable(readAmount(text).amount.stated ? text : `1 ${text}`);
  const usual = namesSeveral(text) ? matchUsdaTable(`1 serving ${text}`) : null;
  if (usual && (!match || match.grams < TINY * usual.grams)) return { ...usdaTableItem(usual, text, readAmount(text).name), userTextSpan: text };
  // "A serving of nachos" is USDA's typical amount; a food with no amount at all is still a question.
  return match && (!match.typicalAmount || /^(?:an?|one|1) serving of /.test(text)) ? { ...usdaTableItem(match, text, readAmount(text).name), userTextSpan: text } : null;
}

const separator = /\s*(?:[,;]|\s(?:and|&|\+|w\/|with|plus)\s)\s*/gi;

/** "3 slices of bacon with a bagel" matched USDA's "Egg sandwich on bagel, with bacon". Two foods with their own amounts aren't a dish nobody named. */
function namesAnotherDish(row: ParsedFoodItem, text: string) {
  const side = text.match(/\swith\s+(?:an?|\d+(?:\.\d+)?)\s+(.+)$/i)?.[1];
  if (!side || /^(?:(?:hot dog|hamburger|burger) )?(?:bun|roll)s?$/i.test(side)) return false;
  const said = foodWords(text);
  const dish = foodWords((row.matched_query ?? '').split(',')[0]!);
  return dish.some((word) => !said.includes(word)) || !foodWords(side).some((word) => foodWords(row.matched_query ?? '').includes(word));
}

/**
 * Reads the text as one food first, then as two parts at each place it could be split, so
 * "macaroni and cheese" stays whole and "rice, beans and salsa" does not. Every part must be read.
 */
function readFoods(text: string, parts = 6): ParsedFoodItem[] | null {
  const whole = readFood(text);
  if (whole && !namesAnotherDish(whole, text)) return [whole];
  if (parts < 2) return whole && [whole];
  for (const cut of text.matchAll(separator)) {
    const first = readFood(text.slice(0, cut.index).trim());
    if (!first) continue;
    const rest = readFoods(text.slice(cut.index + cut[0].length).trim(), parts - 1);
    if (rest) return [first, ...rest];
  }
  return whole && [whole];
}

/** Everyday words for a food USDA files under another name. */
const slang: Array<[RegExp, string]> = [
  [/\bcups? of joe\b/g, 'cup of coffee'],
  [/\bguac\b/g, 'guacamole'],
  [/\bmayo\b/g, 'mayonnaise'],
  [/\bnugg?(?:ie)?s\b/g, 'nuggets'],
  [/\bavo\b/g, 'avocado'],
  [/\blox\b/g, 'smoked salmon'],
  [/\bout of the (?:pod|shell)\b/g, ''],
  [/^(\d+(?:\.\d+)?\s*(?:g|oz|grams?|ounces?|lbs?)) (?:of )?(.+?),? (cooked|raw) weight$/g, '$1 $3 $2'],
  [/^(?:an?|one|1) (?:whole|entire) (?!wheat|grain|milk|egg)/g, '1 '],
  [/^(?:whole|entire) (?!wheat|grain|milk|egg)/g, '1 '],
  [/\bveggies\b/g, 'vegetables'],
  [/\bmarg\b/g, 'margarita'],
  [/\b(?:spag|spaghet)\b/g, 'spaghetti'],
  [/\bparm\b/g, 'parmesan'],
  [/\bmozz\b/g, 'mozzarella'],
  [/\b(?:tater|spud)(s?)\b/g, 'potato$1'],
  [/\bcuke(s?)\b/g, 'cucumber$1'],
];
const plainWords = (text: string) => slang.reduce((said, [pattern, name]) => said.replace(pattern, name).trim(), text);

const dozens: Record<string, number> = { half: 0.5, a: 1, one: 1, two: 2, three: 3 };
const countDozens = (text: string) => text.replace(/\b(?:(half)\s+an?|(an?|one|two|three|\d))\s+dozen\s+(?:of\s+)?/g,
  (_, half?: string, count?: string) => `${(half ? 0.5 : dozens[count!] ?? Number(count)) * 12} `);

const timeTail = /\s+(?:(?:earlier|today|tonight|yesterday|lol|lmao|haha)|(?:for|at) (?:breakfast|lunch|dinner|supper|brunch)|to my (?:snack|breakfast|lunch|dinner))\s*[.!]*$/i;

/** The foods in the message, or null when any part of it can't be read from USDA. */
export function readSpokenMeal(message: string): ParsedFoodItem[] | null {
  return readFoods(countDozens(mealDescription(message.replace(timeTail, '')).replace(/^.*\bnothing but\s+/, '')));
}

const measured = /^(?:cups?|tbsp|tsp|fl oz|ml|l)$/;
const massInGrams: Record<string, number> = { g: 1, kg: 1000, oz: 28.3495, lb: 453.592 };

/** True when a row the app already has is the same food at the same amount as this reading. */
export function answersSpokenFood(row: ParsedFoodItem, reading: ParsedFoodItem) {
  const words = new Set(foodWords(reading.food_name));
  if (!foodWords(row.food_name).some(word => words.has(word))) return false;
  // One grape doesn't answer "grapes".
  if (namesSeveral(reading.original_user_text ?? '') && reading.unit === 'serving') return row.quantity !== 1 || row.calories >= TINY * reading.calories;
  const [had, read] = [row, reading].map(item => normalizeQuantityUnit(item.unit) ?? item.unit.toLowerCase()) as [string, string];
  if (massInGrams[had] && massInGrams[read]) {
    return Math.abs(row.quantity * massInGrams[had] - reading.quantity * massInGrams[read]) < 1;
  }
  if (row.quantity !== reading.quantity) return false;
  return had === read || !(measured.test(had) || measured.test(read));
}
