import type { ParsedFoodItem } from '@/lib/ai/types';
import { piecesPerOrder } from '../orderPieces';
import { readWeight } from '../weighedFood';
import { sourcePortion } from '@/lib/nutrition/scaling';

/**
 * Verified and Matched need evidence for the amount, not only for the food. Every other amount check
 * looks for a known way the amount went wrong ("venti" logged as grande, a stated weight logged as one
 * serving) and stays quiet when it can't tell, so an unfamiliar phrasing ("My order was 3 ...") let a
 * count of 3 leave as 1 serving, still Verified.
 *
 * This check works the other way round. Each amount the person typed in this message must be used by
 * some row of the meal: as a row's quantity, its weight, or a number in its name or unit ("6-inch",
 * "10 piece"). When an amount is left over, no row can show it was honoured, so every trusted row whose
 * own amount isn't one the person typed loses its label. The food may be right; the number isn't proven.
 */

type EvidenceItem = Partial<Pick<ParsedFoodItem, 'food_name' | 'quantity' | 'unit' | 'normalizedGrams' | 'nutrition_basis' | 'catalog_food_id'>>;

export const unusedAmountReason = "Part of the amount you typed isn't in this meal. Check the amounts before saving.";

const words: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12 };
const weightUnits: Record<string, number> = { g: 1, gram: 1, grams: 1, gm: 1, kg: 1000, oz: 28.35, ounce: 28.35, ounces: 28.35, lb: 453.6, lbs: 453.6, pound: 453.6, pounds: 453.6 };
const volumeUnits: Record<string, number> = { ml: 1, milliliter: 1, milliliters: 1, l: 1000, liter: 1000, liters: 1000, cup: 240, cups: 240, tbsp: 15, tablespoon: 15, tablespoons: 15, tsp: 5, teaspoon: 5, teaspoons: 5, 'fl oz': 29.57 };

// A relative correction ("subtract 86g", "2 more") names a change, not the row's new amount.
const relative = /\b(?:subtract|minus|remove|take (?:off|away)|less|more|another|extra|add(?:ed)?|plus|double|triple|half of|again|instead of|not)\b/i;

type Stated = { value: number; unit: string | null };

/** Amounts the person typed. Times, percentages, ratios ("80/20"), ordinals and stated label numbers are not amounts. */
export function statedAmounts(message: string): Stated[] {
  const glyphs: Record<string, number> = { '¼': 0.25, '½': 0.5, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };
  const text = ` ${message.toLowerCase().replace(/[’']/g, "'")} `
    .replace(/(\d*)\s*([¼½¾⅓⅔⅛])/g, (_, whole: string, glyph: string) => ` ${(Number(whole || 0) + glyphs[glyph]!).toFixed(4)} `)
    .replace(/\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/g, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*%/g, ' ')
    .replace(/\b\d+\s*\/\s*\d+\b/g, (ratio) => {
      const [a, b] = ratio.split('/').map(Number);
      return a! < b! && b! <= 16 ? ` ${(a! / b!).toFixed(4)} ` : ' ';
    })
    .replace(/\b\d+(?:st|nd|rd|th)\b/g, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*(?:k?cals?|kcal|calories)\b/g, ' ')
    .replace(/\b\d+(?:\.\d+)?\s*g(?:rams?)?\s+(?:of\s+)?(?:protein|carbs?|fat|fiber|sugars?)\b/g, ' ');
  const out: Stated[] = [];
  const unitPattern = String.raw`(fl\.?\s*oz|fluid ounces?|${[...Object.keys(weightUnits), ...Object.keys(volumeUnits)].filter((u) => u !== 'fl oz').sort((a, b) => b.length - a.length).join('|')})\b`;
  const number = new RegExp(String.raw`(?<![\w.])(\d+(?:\.\d+)?(?:\s+0\.\d+)?|${Object.keys(words).join('|')})(?:\s*-?\s*${unitPattern})?`, 'g');
  for (const match of text.matchAll(number)) {
    const raw = match[1]!;
    const parts = raw.split(/\s+/);
    const value = words[raw] ?? parts.reduce((sum, part) => sum + Number(part), 0);
    if (!(value > 0)) continue;
    const unit = match[2] ? match[2].replace(/\./g, '').replace(/fluid ounces?|fl\s*oz/, 'fl oz') : null;
    out.push({ value, unit });
  }
  return out;
}

function gramsOf(item: EvidenceItem) {
  const grams = Number(item.normalizedGrams ?? 0);
  if (grams > 0) return grams;
  const basis = item.nutrition_basis;
  if (basis?.provider_weight_grams && basis.scale_factor > 0) return basis.provider_weight_grams * basis.scale_factor;
  if (item.quantity && item.unit) {
    const weight = readWeight(`${item.quantity} ${item.unit}`);
    if (weight) return weight.grams;
    const portion = sourcePortion(item as Partial<ParsedFoodItem>);
    if (portion?.grams) return portion.grams;
  }
  return null;
}

function millilitersOf(item: EvidenceItem) {
  const unit = (item.unit ?? '').toLowerCase().replace(/\./g, '').replace(/fluid ounces?|fl\s*oz/, 'fl oz');
  const per = volumeUnits[unit] ?? volumeUnits[unit.replace(/s$/, '')];
  return per && Number(item.quantity) > 0 ? Number(item.quantity) * per : null;
}

const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1e-3, Math.abs(b) * 0.03);

/** True when this row's own amount is one the person typed. */
function pinned(item: EvidenceItem, stated: Stated[]) {
  const quantity = Number(item.quantity);
  const grams = gramsOf(item);
  const ml = millilitersOf(item);
  return stated.some(({ value, unit }) => {
    if (unit && unit in weightUnits) return grams !== null && near(grams, value * weightUnits[unit]!);
    if (unit && unit in volumeUnits) return (ml !== null && near(ml, value * volumeUnits[unit]!)) || near(quantity, value);
    // "3 rangoons" is the 3 pieces in one order.
    return near(quantity, value) || quantity * (piecesPerOrder(item.catalog_food_id, item.unit) ?? 0) === value;
  });
}

/** True when some row in the meal uses this amount. */
function used(amount: Stated, items: EvidenceItem[]) {
  return items.some((item) => {
    if (pinned(item, [amount])) return true;
    // A size inside a name or unit: "6-inch sub", "10 piece", "12 fl oz can", "Five Guys".
    const label = ` ${[item.food_name, item.unit].filter(Boolean).join(' ').toLowerCase()} `;
    const token = String(amount.value);
    if (new RegExp(String.raw`(?<![\d.])${token.replace('.', '\\.')}(?![\d.])`).test(label)) return true;
    if (Object.entries(words).some(([word, value]) => value === amount.value && label.includes(` ${word} `))) return true;
    // A container size with its own count ("two 12 oz cans"): the size describes each container.
    return false;
  });
}

/**
 * True when this trusted row should lose its label: the message has an amount no row uses, and this
 * row's own amount isn't one the person typed. Quiet for relative corrections and when there is no message.
 */
export function unusedAmountMiss(item: EvidenceItem, message: string | null | undefined, siblings: EvidenceItem[] = []) {
  if (!message || relative.test(message)) return false;
  const stated = statedAmounts(message);
  if (!stated.length || pinned(item, stated)) return false;
  const meal = [item, ...siblings];
  return stated.some((amount) => !used(amount, meal));
}

export const assumedAmountReason = "You didn't say how much, so this is a usual amount. Change it if you had more or less.";
const anyAmount = /\d|[¼½¾⅓⅔⅛]|\b(?:an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half|quarter|couple|few|dozen|whole|double|triple|small|medium|large|regular|usual|same)\b|\b(?:cups?|tbsps?|tablespoons?|tsps?|teaspoons?|pints?|cans?|bottles?|packets?|scoops?|slices?|sticks?|oz|ounces?|grams?|lbs?|pounds?)\b/i;

/**
 * "Soup and bread" names no amount at all, so one slice of bread is a guess however sure the food is.
 * The same goes for the jelly in "1 cup of oats, plus jelly": each food is read in its own part of
 * the message. `said` is every message of this meal; the row's own `original_user_text` can't stand
 * in for it, because readers fill that with the amount they assumed ("1 cup Rice" for "rice").
 */
export function amountAssumed(item: Partial<ParsedFoodItem>, message: string | null | undefined, said: string | null | undefined = message) {
  if (item.source_type !== 'GENERIC_REFERENCE' || !said) return false;
  // "How many calories are in the apple?" asks about a row, it doesn't describe one.
  if (/\?|^\s*(?:how|what|why|is|are|does|did)\b/i.test(message ?? '')) return false;
  const words = (item.food_name ?? '').toLowerCase().split(/[^a-z]+/).filter(word => word.length > 2);
  const parts = said.toLowerCase().split(/[,;+&\n]|\.\s|\b(?:and|with|w|plus|then|over)\b/);
  // An amount with no food beside it ("rice, 1 cup") could belong to any of them.
  const named = parts.filter(part => words.some(word => ` ${part.replace(/[^a-z]+/g, ' ')} `.includes(` ${word}`)));
  if (!named.length || named.some(part => anyAmount.test(part))) return false;
  return !parts.some(part => !named.includes(part) && anyAmount.test(part) && !foodBeside(part));
}

const amountWords = new Set([...Object.keys(words), ...Object.keys(weightUnits), ...Object.keys(volumeUnits), 'a', 'an', 'one', 'of', 'half', 'about', 'like', 'maybe', 'make', 'it', 'that', 'the', 'each', 'both', 'slice', 'slices', 'piece', 'pieces', 'serving', 'servings', 'small', 'medium', 'large', 'regular', 'same', 'double', 'whole', 'was', 'were', 'actually', 'just', 'had', 'i']);
const foodBeside = (part: string) => (part.match(/[a-z]+/g) ?? []).some(word => !amountWords.has(word));

export const referenceAmountReason = "The source only lists this per 100 g. Set how much you had before saving.";

/** "A payday" logged as 100 g: the source's per-100 g row stood in for a serving nobody weighed. */
export function referenceAmountUsed(item: Partial<ParsedFoodItem>, said: string | null | undefined) {
  return item.nutrition_basis?.type === 'per_100g' && item.nutrition_basis.scale_factor === 1
    && Number(item.quantity) === 100 && /^(?:g|grams?)$/i.test(item.unit ?? '')
    && Boolean(said) && !/\b(?:100|hundred)\b|\b100\s*g|\d\s*(?:g|grams?|oz|ounces?|lbs?|pounds?|kg)\b/i.test(said!);
}

export const sliceCutReason = 'Counted as regular slices. Change it if yours were thicker or thinner.';

/** "2 thick slices": the count is right, but a regular slice is only near the real weight. */
export const sliceCutAssumed = (item: Partial<ParsedFoodItem>, message: string | null | undefined) =>
  /\bslices?\b/i.test(item.unit ?? '') && /\b(?:thick|thin)(?:[- ]cut)?\s+slices?\b/i.test(message ?? '');
