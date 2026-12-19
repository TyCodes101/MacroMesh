// Small, deterministic fixes to a chat message before the meal pipeline reads it.

import { expandPortionWords } from '@/lib/nutrition/trust/portionWords';
import { getCatalogFoods } from '@/lib/nutrition/catalog';

// Food emoji and the words they stand for. Counts use the unit people mean
// ("🍕🍕" is two slices, not two pizzas).
const foodEmoji: Record<string, { one: string; many: string }> = {
  '🍕': { one: 'slice of pizza', many: 'slices of pizza' },
  '🍔': { one: 'hamburger', many: 'hamburgers' },
  '🌭': { one: 'hot dog', many: 'hot dogs' },
  '🌮': { one: 'taco', many: 'tacos' },
  '🌯': { one: 'burrito', many: 'burritos' },
  '🍟': { one: 'serving of french fries', many: 'servings of french fries' },
  '🥚': { one: 'egg', many: 'eggs' },
  '🍳': { one: 'fried egg', many: 'fried eggs' },
  '🥓': { one: 'slice of bacon', many: 'slices of bacon' },
  '🍌': { one: 'banana', many: 'bananas' },
  '🍎': { one: 'apple', many: 'apples' },
  '🍏': { one: 'green apple', many: 'green apples' },
  '🍊': { one: 'orange', many: 'oranges' },
  '🍐': { one: 'pear', many: 'pears' },
  '🍑': { one: 'peach', many: 'peaches' },
  '🍓': { one: 'strawberry', many: 'strawberries' },
  '🍇': { one: 'cup of grapes', many: 'cups of grapes' },
  '🥑': { one: 'avocado', many: 'avocados' },
  '🥐': { one: 'croissant', many: 'croissants' },
  '🥯': { one: 'bagel', many: 'bagels' },
  '🍩': { one: 'donut', many: 'donuts' },
  '🍪': { one: 'cookie', many: 'cookies' },
  '🧁': { one: 'cupcake', many: 'cupcakes' },
  '🍰': { one: 'slice of cake', many: 'slices of cake' },
  '🥧': { one: 'slice of pie', many: 'slices of pie' },
  '🍦': { one: 'soft serve ice cream cone', many: 'soft serve ice cream cones' },
  '🍫': { one: 'chocolate bar', many: 'chocolate bars' },
  '🥤': { one: 'soda', many: 'sodas' },
  '🍺': { one: 'beer', many: 'beers' },
  '🍷': { one: 'glass of wine', many: 'glasses of wine' },
  '☕': { one: 'cup of coffee', many: 'cups of coffee' },
  '🥛': { one: 'glass of milk', many: 'glasses of milk' },
  '🍣': { one: 'piece of sushi', many: 'pieces of sushi' },
  '🍙': { one: 'rice ball', many: 'rice balls' },
  '🥟': { one: 'dumpling', many: 'dumplings' },
  '🥨': { one: 'soft pretzel', many: 'soft pretzels' },
  '🧇': { one: 'waffle', many: 'waffles' },
  '🥞': { one: 'pancake', many: 'pancakes' },
};

const variationSelector = /️/g;
const numberWords: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

// "🍕🍕" -> "2 slices of pizza", "3 🥚" -> "3 eggs", "x2 🌮" stays a count of two.
export function expandFoodEmoji(message: string) {
  if (!/\p{Extended_Pictographic}/u.test(message)) return message;
  const text = message.replace(variationSelector, '');
  const keys = Object.keys(foodEmoji).map((key) => key.replace(variationSelector, ''));
  const run = new RegExp(`(?:(\\d+|${Object.keys(numberWords).join('|')})\\s*x?\\s*)?((?:${keys.join('|')})(?:\\s*(?:${keys.join('|')}))*)(?:\\s*x\\s*(\\d+))?`, 'giu');

  const expanded = text.replace(run, (match, leadingCount: string | undefined, emojiRun: string, trailingCount: string | undefined, offset: number) => {
    const symbols = Array.from(emojiRun.replace(/\s+/g, ''));
    // One decorative repeat of a named food isn't a second serving.
    // Keep explicit counts, separate additions and runs of symbols.
    if (symbols.length === 1 && !leadingCount && !trailingCount) {
      const name = foodEmoji[symbols[0]]?.one.split(' ').at(-1);
      const before = text.slice(0, offset).trim().toLowerCase();
      if (name && !/(?:[,;+]|\b(?:and|plus|with|add))$/.test(before) &&
          before.split(/[,;+]|\b(?:and|plus|with)\b/).at(-1)?.trim().split(/\s+/).includes(name)) return ' ';
    }
    const groups: Array<{ symbol: string; count: number }> = [];
    for (const symbol of symbols) {
      const last = groups.at(-1);
      if (last?.symbol === symbol) last.count += 1;
      else groups.push({ symbol, count: 1 });
    }
    const explicit = Number(trailingCount ?? (leadingCount ? (numberWords[leadingCount.toLowerCase()] ?? leadingCount) : NaN));
    const phrases = groups.map(({ symbol, count }) => {
      const names = foodEmoji[symbol] ?? foodEmoji[`${symbol}️`];
      if (!names) return symbol;
      // An explicit number applies when one kind of emoji is written once ("3 🥚", "🌮 x2").
      const total = groups.length === 1 && count === 1 && Number.isFinite(explicit) && explicit > 0 ? explicit : count;
      return `${total} ${total === 1 ? names.one : names.many}`;
    });
    const joined = phrases.length > 1 ? `${phrases.slice(0, -1).join(', ')} and ${phrases.at(-1)}` : phrases[0];
    return ` ${joined} `;
  });

  return expanded.replace(/\s+/g, ' ').replace(/\s+([,.!?])/g, '$1').trim();
}

// Words after a zero that describe a product, not an amount ("0 calorie", "zero sugar").
const zeroDescriptor = /^(?:%|percent|cal\b|cals?\b|calories?|kcal|sugar|carbs?|net|fat|g\b|grams?\s+(?:of\s+)?(?:sugar|fat|carbs?)|added)/;

// A negative or zero amount in front of a food can't be logged as written.
// Returns the question to ask, or null when every amount looks usable.
export function invalidAmountQuestion(message: string): string | null {
  const text = message.toLowerCase().replace(/[−–—]/g, '-');

  // A dash after a number is a range ("2 - 3 eggs"), not a sign.
  const negative = text.match(/(?<!\d\s*)(?:^|[\s,(:;])-\s*(\d+(?:\.\d+)?)\s*([a-z][a-z\s]{0,30})/);
  // "barley - 157g" is a trailing weight. Keep "-157g barley" invalid.
  const trailingWeight = /^[a-z][a-z' ]+ - \d+(?:\.\d+)?\s*(?:g|grams?|oz)(?: total)?$/.test(text.trim());
  if (negative && !trailingWeight) {
    const amount = negative[1];
    const food = negative[2].trim().split(/\s+(?:and|with|plus|,)\s+/)[0].trim();
    return `I can't log a negative amount. Did you mean ${amount} ${food}?`;
  }

  // The word "zero" is an amount only right after a verb ("had zero cookies"); elsewhere it is
  // usually part of a name ("Coke Zero and fries").
  for (const match of text.matchAll(/(?:(?:^|[\s,(:;])(0+(?:\.0+)?)|(?:^|\b(?:had|ate|drank|eat|eaten)\s+)(zero))\s+([a-z][a-z\s]{0,30})/g)) {
    const rest = match[3].trim();
    if (zeroDescriptor.test(rest) || /^(?:and|with|or|plus)\b/.test(rest)) continue;
    const food = rest.split(/\s+(?:and|with|plus|,)\s+/)[0].trim();
    return `I can't log zero ${food}. How much did you have?`;
  }

  return null;
}

// Food shorthand the parser sometimes asks about instead of logging ("oj" -> "did you mean orange juice?").
// Only unambiguous food abbreviations, as whole words.
const foodShorthand: Array<[RegExp, string]> = [
  [/\boj\b/gi, 'orange juice'],
  [/\b(?:pb\s*(?:&|and|n)\s*j|pbj)\s+sandwich(es)?\b/gi, 'peanut butter and jelly sandwich$1'],
  [/\b(?:pb\s*(?:&|and|n)\s*j|pbj)'?s\b/gi, 'peanut butter and jelly sandwiches'],
  [/\bpb\s*(?:&|and|n)\s*j\b|\bpbj\b/gi, 'peanut butter and jelly sandwich'],
];

// A message that is only a brand ("celsius", "ensure max protein") reads to the parser like a word, not
// a food, and it asks what was meant. When the whole message is a known product's name, say what it is.
function expandBareProductName(message: string) {
  // "-1 celsius" must reach the invalid-amount question, not become one can.
  if (/(?:^|\s)[-−]\s*\d/.test(message)) return message;
  const bare = message.toLowerCase().replace(/[^a-z0-9&' ]+/g, ' ').replace(/^\s*(?:a|an|one|1|had|drank|ate)\s+/, '').replace(/\s+/g, ' ').trim();
  if (!bare || bare.split(' ').length > 4) return message;
  // Only names that carry the brand itself; "fries" or "protein shake" stay generic.
  const food = getCatalogFoods().find((candidate) => candidate.brand
    && ` ${bare.replace(/[^a-z0-9]+/g, ' ')} `.includes(` ${candidate.brand.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `)
    && candidate.aliases.some((alias) => alias.toLowerCase() === bare));
  if (!food || food.canonicalName.toLowerCase() === bare) return message;
  return `1 ${food.servingUnit} of ${food.canonicalName}`;
}

/** Only the nicknames ("pb and j", "oj"), so every path reads the same food, including ones that see the raw message. */
export function expandFoodNicknames(message: string) {
  // "Uncrustables PB&J grape" is a product name the catalog matches as written.
  if (/\buncrustables?\b/i.test(message)) return message;
  return foodShorthand.reduce((text, [pattern, phrase]) => text.replace(pattern, phrase), message);
}

export function expandFoodShorthand(message: string) {
  let expanded = expandPortionWords(message);
  for (const [pattern, phrase] of foodShorthand) expanded = expanded.replace(pattern, phrase);
  return expandBareProductName(expanded);
}
