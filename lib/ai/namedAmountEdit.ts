import { nameWords, matchRow } from '@/lib/ai/removeFood';
import { normalizeQuantityNotation } from '@/lib/nutrition/quantityText';

/**
 * "Only ate half the chicken", "cut the rice in half", "it was 6 oz of chicken", "there were 3 eggs":
 * a new amount for one food that is already on the card. The food keeps its own numbers and is scaled.
 * Anything that doesn't clearly name one row, or needs a lookup to convert, returns null and the
 * assistant handles it as before.
 */

type Row = { food_name: string; userTextSpan?: string | null; quantity: number; unit?: string | null };
export type NamedAmountEdit = { index: number; change: { factor: number } | { count: number } };

const fractions: [RegExp, number][] = [
  [/^(?:(?:a |one )?half|0\.5)$/, 1 / 2],
  [/^(?:(?:a |one )?third|0\.333)$/, 1 / 3],
  [/^(?:two[ -]thirds|0\.667)$/, 2 / 3],
  [/^(?:(?:a |one )?quarter|0\.25)$/, 1 / 4],
  [/^(?:three[ -]quarters|0\.75)$/, 3 / 4],
];
const fraction = String.raw`((?:a |one )?half|(?:a |one )?third|two[ -]thirds|(?:a |one )?quarter|three[ -]quarters|0\.(?:5|333|667|25|75))`;
const lead = /^(?:(?:no|nah|oh|wait|actually|sorry|oops|ok|okay|btw|and|but|nvm|correction|i meant)[\s,]+)+/;
const tail = /[\s,]+(?:actually|pls|please|lol|sorry|btw|tho|though|tbh|not (?:\d+(?:\.\d+)?|one|two|three|four|five|six))$/;
const hedge = String.raw`(?:(?:only|just|about|like|maybe|really|around|actually|more like|closer to)\s+)*`;
const ate = String.raw`(?:had|have|ate|eat|eaten|finished|drank|got through|used)`;
const owned = String.raw`(?:of\s+)?(?:the|my|that|those)\s+`;

const words: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, 'a couple': 2, 'a couple of': 2, half: 0.5, 'half a': 0.5, 'half an': 0.5, 'a half': 0.5, 'a quarter': 0.25 };
const number = String.raw`(\d+(?:\.\d+)?|a couple of|a couple|half an?|a half|half|a quarter|an?|${'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve'})`;
const grams: Record<string, number> = { g: 1, gram: 1, kg: 1000, oz: 28.3495, ounce: 28.3495, lb: 453.592, pound: 453.592 };
const milliliters: Record<string, number> = { ml: 1, l: 1000, liter: 1000, litre: 1000, cup: 236.588, tbsp: 14.7868, tablespoon: 14.7868, tsp: 4.92892, teaspoon: 4.92892, 'fl oz': 29.5735, 'fluid ounce': 29.5735 };
const counted = ['slice', 'piece', 'can', 'bottle', 'glass', 'scoop', 'bowl', 'serving', 'bar', 'stick', 'packet', 'pack', 'bag', 'box'];
const unitWords = [...Object.keys(grams), ...Object.keys(milliliters), ...counted].sort((a, b) => b.length - a.length);
const unit = String.raw`(strip|rasher|${unitWords.join('|')})(?:e?s)?`;

const singularUnit = (value: string) => {
  const text = value.trim().toLowerCase().replace(/^(?:strip|rasher)(s?)$/, 'slice$1');
  return unitWords.find((word) => text === word || text === `${word}s` || text === `${word}es`) ?? text;
};

/** How many times the logged amount the stated one is, or null when only a lookup could tell. */
function amountFactor(row: Row, amount: number, stated: string | null): number | null {
  const logged = singularUnit(row.unit ?? '');
  if (!(row.quantity > 0) || !(amount > 0)) return null;
  if (!stated) return grams[logged] || milliliters[logged] ? null : amount / row.quantity;
  if (stated === logged) return amount / row.quantity;
  const [from, to] = grams[stated] ? [grams[stated], grams[logged]] : [milliliters[stated], milliliters[logged]];
  return from && to ? (amount * from) / (row.quantity * to) : null;
}

/** The one row these words name. A word the row doesn't have ("brown" for white rice) is a different food. */
function namedRow(target: string, rows: Row[]) {
  const match = matchRow(target, rows);
  if (match.kind !== 'one') return -1;
  const row = rows[match.index]!;
  const known = new Set([...nameWords(row.food_name), ...nameWords(row.userTextSpan ?? '')]);
  const wanted = nameWords(target);
  return wanted.length === 1 || wanted.every((word) => known.has(word)) ? match.index : -1;
}

export function namedAmountEdit(message: string, rows: Row[]): NamedAmountEdit | null {
  if (!rows.length || /[?\n]/.test(message)) return null;
  const typed = normalizeQuantityNotation(message).toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, ' ').trim().replace(/[.!]+$/, '');
  // "Half the rice and all the eggs": everything else stays as it is.
  const single = typed.replace(/\s+(?:and|but) (?:all|everything else|the rest)\b.*$/, '');
  // Adding, swapping and combined requests belong to the general editor.
  if (/\b(?:also|add|added|another|extra|more (?!like)|and (?!a half)|with|without|instead|swap|replace|remove|save|calories|cals?|kcal|protein|carbs|fat|except|then)\b/.test(single.replace(lead, ''))) return null;
  let text = single.replace(lead, '').trim();
  const corrected = text !== single;
  while (tail.test(text)) text = text.replace(tail, '');

  const share = (value: string) => fractions.find(([pattern]) => pattern.test(value))?.[1] ?? null;
  const scaled = (target: string, factor: number | null): NamedAmountEdit | null => {
    const index = factor ? namedRow(target, rows) : -1;
    return index >= 0 ? { index, change: { factor: factor! } } : null;
  };

  const eaten = text.match(new RegExp(`^(?:(?:i|we)\\s+)?${hedge}(?:${ate}\\s+)?${hedge}${fraction}\\s+${owned}(.+)$`));
  if (eaten) return scaled(eaten[2]!, share(eaten[1]!));
  const left = text.match(new RegExp(`^(?:(?:i|we)\\s+)?(?:left|threw (?:away|out)|tossed|(?:didn'?t|did not) (?:eat|finish|drink|have))\\s+${hedge}${fraction}\\s+${owned}(.+)$`));
  if (left) return scaled(left[2]!, 1 - share(left[1]!)!);
  const halved = text.match(/^(?:cut|split|slice|chop)\s+(?:the|my|that)\s+(.+?)\s+(?:in|by)\s+half$/) ?? text.match(/^halve\s+(?:the|my|that)\s+(.+)$/);
  if (halved) return scaled(halved[1]!, 0.5);
  const doubled = text.match(new RegExp(`^(?:make (?:it|that)\\s+)?(?:(?:i|we)\\s+)?${hedge}(?:${ate}\\s+)?(double|twice|triple|2x|3x)\\s+(?:the amount of\\s+(?:the\\s+)?|(?:as much|as many|the|my|that|of the)\\s+(?:of\\s+)?(?:the\\s+)?)(.+)$`));
  if (doubled) return scaled(doubled[2]!, /triple|3x/.test(doubled[1]!) ? 3 : 2);

  const restate = (target: string, amount: string, stated: string | undefined) => {
    const index = namedRow(target, rows);
    if (index < 0) return null;
    const count = words[amount] ?? Number(amount);
    // A drink is logged by its size, so "only 1 coke" counts cans, not fluid ounces.
    if (!stated && /^(?:fl oz|ml)$/.test(rows[index]!.unit ?? '')) return count > 0 && count <= 24 ? { index, change: { count } } : null;
    const factor = amountFactor(rows[index]!, count, stated ? singularUnit(stated) : null);
    return factor && factor >= 0.02 && factor <= 50 ? { index, change: { factor } } : null;
  };
  // "The rice was only half a cup", "make the chicken 6 oz", "eggs were 3".
  const about = text.match(new RegExp(`^(?:the |my )?(.+?) (?:was|were|is|should be|should have been) ${hedge}${number}(?:\\s*${unit})?$`))
    ?? text.match(new RegExp(`^(?:make|cut|reduce|lower|bring|drop|bump) (?:the|my) (.+?) (?:(?:down |up )?to )?${hedge}${number}(?:\\s*${unit})?$`));
  if (about && !/^(?:it|that|this|there|those|they|these)\b/.test(about[1]!)) return restate(about[1]!, about[2]!, about[3]);
  // "It was 6 oz of chicken", "actually 5 oz chicken breast", "there were 3 eggs", "more like 1.5 cups of rice".
  const opener = text.match(/^(?:it was|it's|that was|there were|there was|they were|make (?:it|that)|more like|closer to|should be|i (?:only|just) (?:had|ate|drank)|only|just)\s+/);
  if (!opener && !corrected) return null;
  const rest = text.slice(opener?.[0].length ?? 0).replace(/^i (?:had|ate|drank)\s+/, '');
  const amount = rest.match(new RegExp(`^${hedge}${number}(?:\\s*${unit}(?=\\s))?\\s+(?:of\\s+)?(?:the\\s+|my\\s+)?(.+)$`));
  // "Actually a banana" names a food, not an amount.
  if (!amount || (/^an?$/.test(amount[1]!) && !amount[2])) return null;
  return restate(amount[3]!, amount[1]!, amount[2]);
}
