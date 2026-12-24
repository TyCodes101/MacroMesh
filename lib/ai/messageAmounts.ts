// Small, deterministic fixes to a chat message before the meal pipeline reads it.

import { expandPortionWords } from '@/lib/nutrition/trust/portionWords';
import { getCatalogFoods } from '@/lib/nutrition/catalog';
import { stripCountedLogFraming } from '@/lib/nutrition/quantityText';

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

const smallNumbers = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];

/** "roast beef x2" is "2 roast beef". A size after the x ("10x12", "x 3 oz") is not a count. */
export function countFirst(message: string) {
  return message.split(/([,;])/).map(part => part.replace(/^(\s*)(?!(?:make|change|do|set|just|it|that|this|them|those)\b)([a-z][a-z'’ .&-]*[a-z])\s+x\s?([1-9]\d?)\s*$/i, '$1$3 $2')).join('');
}

// A negative or zero amount in front of a food can't be logged as written.
// Returns the question to ask, or null when every amount looks usable.
export function invalidAmountQuestion(message: string): string | null {
  const text = message.toLowerCase().replace(/[−–—]/g, '-')
    .replace(/(^|[,;]\s*|\b(?:and|had|ate)\s+)(?:negative|minus)\s+(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\b/g, (_, before: string, count: string) => `${before}-${smallNumbers.indexOf(count) + 1 || count}`);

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

  // "0g chicken" and "chicken 0g" were logged as a full serving.
  const weightless = text.match(/(?:^|[\s,])0+(?:\.0+)?\s*(?:g|grams?|oz|ounces?|ml|cups?)\s+(?:of\s+)?([a-z][a-z\s]{0,30})$/) ?? text.match(/^([a-z][a-z\s]{1,30}?),?\s+0+(?:\.0+)?\s*(?:g|grams?|oz|ounces?|ml|cups?)$/);
  if (weightless && !/^(?:(?:of\s+)?(?:sugar|fat|carbs?|protein|net|added|trans)\b)|\b(?:make|change|has|have|had|is|was)\b/.test(weightless[1]!)) return `I can't log zero ${weightless[1]!.trim()}. How much did you have?`;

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

const dozenWords: Record<string, number> = { half: 0.5, a: 1, an: 1, one: 1, two: 2, three: 3, four: 4 };
const dozenCount = (count: string) => {
  const [top, bottom] = count.split('/').map(Number);
  return dozenWords[count] ?? (bottom ? top! / bottom : top!);
};
/** "Two dozen wings" is 24 of them, not 2 servings. A range or a mixed number ("1 1/2 dozen") stays as it was said. */
export const countDozens = (text: string) => text.replace(
  /(?<![\d./½¼¾⅓⅔-]\s*|\b(?:or|to|and)\s+)\b(?:(?:(one|two|three|four|\d{1,2})\s+and\s+)?(?:a\s+)?(half)(?:\s+an?)?|(an?|one|two|three|four|\d{1,2}(?:\.\d+)?|\d\/\d))\s+dozen\s+(?:of\s+(?:the\s+)?)?(?=[a-z])(?!or\b|and\b)/gi,
  (said, whole?: string, half?: string, count?: string) => {
    const pieces = (half ? (whole ? dozenCount(whole.toLowerCase()) : 0) + 0.5 : dozenCount(count!.toLowerCase())) * 12;
    return pieces > 0 && Number.isInteger(pieces) ? `${pieces} ` : said;
  },
);

// A food said by its plain name as one part of a message, with no amount: "soup and crackers", "had nachos".
const aloneBefore = String.raw`(?<lead>^\s*|[,&+]\s*|\b(?:and|with|plus|had|ate|add|log|some|just|a side of)\s+)`;
// "Macaroni and cheese and crackers": the cheese belongs to the dish, so only a message that opens with cheese splits.
const opening = String.raw`(?<lead>^\s*(?:(?:i\s+)?(?:just\s+)?(?:had|ate|add|log|also)\s+)*)`;
const aloneAfter = String.raw`(?=\s*(?:$|[,.!&+]|(?:and|with|plus|for|today|tonight|earlier)\b))`;
const alone = (food: string, before = aloneBefore) => new RegExp(before + food + aloneAfter, 'gi');
const notLogging = /\?|\b(?:remove|delete|drop|take|change|swap|replace|instead|no|not|without|didn'?t|wasn'?t|make|how|actually)\b/i;
const namedCounts: Array<[RegExp, string]> = [
  // "chicken nuggets 4 piece": the count belongs to the nuggets.
  [/\b((?:chicken\s+)?(?:nuggets|tenders|wings))\s+(\d{1,2})[\s-]?(?:pieces?|pcs?|count|ct)\b/gi, '$2 piece $1'],
  // The shake is made of what follows, so its parts are the food.
  [/\b(?:an?\s+|my\s+)?protein shake\s+(?:made\s+)?with\s+(?=[^.]*\bwhey\b)/gi, ''],
  // USDA's typical amount of crackers is 18 g, six of its 3 g crackers.
  [alone(String.raw`(?:some\s+)?cheese\s+(?:and|&|n)\s+crackers`, opening), '$<lead>1 slice of cheese and 6 crackers'],
  [alone('crackers'), '$<lead>6 crackers'],
  // Ten wings to an order, the same as the restaurant portions.
  [alone(String.raw`(?:an?\s+(?:plate|order|basket)\s+of\s+)?(?:chicken\s+)?wings`), '$<lead>10 chicken wings'],
  [alone(String.raw`an?\s+(?:plate|order|basket)\s+of\s+nachos`), '$<lead>1 nachos'],
  [alone('nachos'), '$<lead>1 serving of nachos'],
];
/** Amounts said in words, and the usual amount of a food named without one, before anything reads the message. */
export function plainAmounts(message: string, mealOpen = false) {
  const counted = countDozens(message);
  // On an open meal a bare "crackers" may answer or correct something, so only "add crackers" gets an amount.
  const adding = !mealOpen || /^\s*(?:please\s+)?(?:add|and|plus|also|i also)\b/i.test(counted);
  return !adding || notLogging.test(counted) ? counted : namedCounts.reduce((text, [pattern, phrase]) => text.replace(pattern, phrase), counted);
}

export function expandFoodShorthand(message: string) {
  let expanded = expandPortionWords(message);
  for (const [pattern, phrase] of foodShorthand) expanded = expanded.replace(pattern, phrase);
  return expandBareProductName(expanded);
}

// A food log said the way people talk ("my portion of cooked tempeh was 112g", "had six corn tortillas with
// dinner", "2¾ ounces of tuna") reaches the parser in the order it reads best: amount, then food. Only
// wording around the food changes; the food words and every amount stay as written.
const fractionGlyphs: Record<string, number> = { '¼': 0.25, '½': 0.5, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };
const decimal = (value: number) => String(Math.round(value * 1000) / 1000);
const countWords: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const amountPattern = String.raw`\d+(?:\.\d+)?(?:\s+\d\/\d)?\s*(?:g|grams?|oz|ounces?|ml|lbs?|pounds?|kg)`;
// Context that says when or why, not what: dropped. A meal name ("dinner") is kept, since it sets the meal.
const sideContext = String.raw`(?:dessert|a snack|snack|my snack|training|class|practice|the gym|work|my workout|a workout)`;
const mealNames = String.raw`(?:breakfast|brunch|lunch|dinner|supper)`;
// "dinner was 2 eggs" -> "2 eggs for dinner"; the meal name moves behind the food, where it is read as the meal.
const mealLeadIn = new RegExp(String.raw`^(?:for\s+)?(?:my\s+|the\s+)?(${mealNames.slice(3, -1)})\s+(?:was|were|is)\s+(.+)$`, 'i');
// Leading words that only say "I ate this", or name the role a food played ("side was", "my dressing was").
const leadIn = new RegExp(String.raw`^(?:(?:for\s+)?(?:my\s+|the\s+)?(?:(?:movie|afternoon|late night|post[- ]workout|post dinner)\s+)?(?:${sideContext.slice(3, -1)}|side|dressing|drink|topping)\s+(?:was|were|is)\s+|(?:i\s+)?just\s+(?:snacked on|had|ate)\s+|(?:i\s+)?(?:ate|had|snacked on|finished)\s+(?=\d|(?:one|two|three)\s+and\s+a\s+(?:half|quarter)\b))`, 'i');
const trailingContext = new RegExp(String.raw`\s+(?:(?:for|with|after|at|before)\s+${sideContext}|to my day|today)\s*[.!]?$`, 'i');

function numberWordFor(word: string, next: string) {
  // "Five Guys" and "7 Up" are names: keep a number word that starts a known product name.
  const phrase = `${word} ${next}`.toLowerCase();
  return getCatalogFoods().some((food) => [food.canonicalName, ...food.aliases].some((name) => name.toLowerCase().includes(phrase)))
    ? null : countWords[word.toLowerCase()];
}

export function normalizeMealPhrasing(message: string) {
  let text = stripCountedLogFraming(message.trim())
    // "2¾ oz", "2½oz", "½ cup": one decimal amount, so a unit written right after it still reads as the unit.
    .replace(/(\d+)\s*([¼½¾⅓⅔⅛])/g, (_, whole: string, glyph: string) => decimal(Number(whole) + fractionGlyphs[glyph]!))
    .replace(/[¼½¾⅓⅔⅛]/g, (glyph) => decimal(fractionGlyphs[glyph]!))
    .replace(/[ \t]+\+[ \t]+/g, ' and ');
  // "one and a quarter cups" -> "1.25 cups"; "six corn tortillas" -> "6 corn tortillas". The mixed-number
  // reader already keeps "two and a half cups" next to its own food, and "three quarters" is a fraction.
  text = text.replace(/\bone\s+and\s+a\s+(half|quarter)\b/gi, (_, part: string) => (part.toLowerCase() === 'half' ? '1.5' : '1.25'));
  text = text.replace(/\b(two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+(?!and\b|quarters?\b|halves\b|thirds?\b|of\b)([a-z]+)/gi, (match, word: string, next: string) => {
    const count = numberWordFor(word, next);
    return count ? `${count} ${next}` : match;
  });
  // Only a food log loses its lead-in and meal context; a question or a request for ideas keeps every word.
  if (/\d|\b(?:one|two|three) and a (?:half|quarter)\b/i.test(text) && !text.includes('?')) {
    text = text.replace(mealLeadIn, (_, meal: string, food: string) => `${food} for ${meal.toLowerCase()}`).replace(leadIn, '').replace(trailingContext, '')
      // "with dinner" reads as a food named "dinner"; "for dinner" is the meal.
      .replace(new RegExp(String.raw`\s+(?:with|at|during|alongside)\s+(?:my\s+)?${mealNames}\s*[.!]?$`, 'i'), (match) => ` for ${match.trim().split(/\s+/).pop()!.replace(/[.!]$/, '').toLowerCase()}`);
  }
  // "my portion of cooked tempeh was 112g", "smoked salmon, weighed 3.25 oz", "buckwheat groats — 183 g".
  const moved = text.match(new RegExp(String.raw`^(?:my\s+)?(?:portion|serving|plate|bowl)\s+of\s+([a-z][a-z ,'-]*?)\s+(?:was|weighed)\s+(${amountPattern})\.?$`, 'i'))
    ?? text.match(new RegExp(String.raw`^([a-z][a-z '-]*?)\s*(?:,\s*|\s+)(?:weighed|weighing)\s+(${amountPattern})\.?$`, 'i'))
    ?? text.match(new RegExp(String.raw`^([a-z][a-z '-]*?)\s*[—–]\s*(${amountPattern})\.?$`, 'i'));
  // Only a plain food name moves; a sentence ("i ate milky way weighed 18 g") is left to the weighed-food reader.
  if (moved && moved[1].trim().split(/\s+/).length <= 4 && !/\b(?:a|an|one|the|of|i|my|me|we|had|ate|log|please|was|out|break|portion)\b/i.test(moved[1])) {
    text = `${moved[2]} ${moved[1].trim()}`;
  }
  // "chicken breast without skin" -> "skinless chicken breast"; "85 g chickpeas cooked" -> "85 g cooked chickpeas".
  // "Baked" and "roasted" stay put: they end product names ("Cheetos Baked").
  text = text.replace(/\b((?:chicken|turkey)\s+(?:breast|thighs?|legs?|drumsticks?))\s+without\s+(?:the\s+)?skin\b/gi, 'skinless $1')
    .replace(new RegExp(String.raw`(${amountPattern}\s+)(?!of\b)([a-z]+)\s+(cooked|raw|boiled|steamed)(?=\s*(?:,|\band\b|\bwith\b|$))`, 'gi'), '$1$3 $2');
  // Newlines separate foods ("100g tempeh\n90g beets"), so only spaces collapse.
  return text.split(/\r?\n/).map(line => line.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n');
}
