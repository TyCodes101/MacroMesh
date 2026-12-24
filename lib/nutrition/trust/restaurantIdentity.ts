import { piecesPerOrder } from '@/lib/nutrition/orderPieces';
import { dishWords, isFoodNoun, splitFoods } from './foodVocabulary';
import { mealDescription } from '../weighedFood';
import { stripCountedLogFraming } from '../quantityText';
import { cleanMealFrame } from '@/lib/ai/mealFraming';
import { splitFoodMentionClauses } from '@/lib/ai/foodMentions';
import catalogData from '@/data/nutrition-catalog.json';
import { brandLexicon, normalizeBrandText, oneChainName } from '@/lib/nutrition/trust/brandLexicon';

/**
 * Exit check for chain items: a restaurant record is only trusted when the person named that item.
 * "mcdonalds quarter pounder with cheese" must not leave as a Verified McDonald's Cheeseburger, and
 * "2 mcdonalds hash browns" must not leave as a McDouble. Also catches a stated piece count that the
 * record's size disagrees with ("6 count nuggets" logged as the 10 piece).
 *
 * Only the record's own item words count: chain names are removed first, and weak words that many
 * menu items share (chicken, cheese, spicy...) can't carry the match alone.
 */

const brandPhrases = [...new Set(brandLexicon.flatMap((entry) => [entry.canonical, ...entry.aliases]))]
  .map((phrase) => normalizeBrandText(phrase).trim())
  .filter(Boolean)
  .sort((a, b) => b.length - a.length);
const restaurantPhrases = [...new Set(brandLexicon.filter((entry) => entry.kind === 'restaurant').flatMap((entry) => [entry.canonical, ...entry.aliases]))]
  .map((phrase) => normalizeBrandText(phrase).trim())
  .filter(Boolean)
  .sort((a, b) => b.length - a.length);

const fillerWords = new Set([
  'with', 'and', 'the', 'a', 'an', 'of', 'no', 'w', 'in', 'on', 'or', 'oz', 'fl', 'g', 'piece', 'pieces', 'pc', 'pcs', 'count', 'ct',
  'order', 'small', 'medium', 'large', 'regular', 'kids', 'kid', 'meal', 'combo', 'size', 'tall', 'grande', 'venti', 'trenta',
  'snack', 'value', 'item', 'menu', 'restaurant', 's', 'inch', 'footlong',
]);
const weakWords = new Set([
  'chicken', 'beef', 'pork', 'turkey', 'fish', 'cheese', 'bacon', 'egg', 'eggs', 'sauce', 'spicy', 'grilled', 'crispy', 'classic',
  'original', 'double', 'triple', 'single', 'deluxe', 'plain', 'fried', 'sweet', 'hot', 'mini', 'iced', 'cold', 'big', 'little',
  'jr', 'junior', 'sandwich', 'burger', 'premium', 'signature', 'homestyle', 'style', 'fresh', 'famous',
]);

const genericWords = new Set(['fries', 'fry', 'drink', 'soft', 'soda', 'nuggets', 'nugget', 'shake', 'coffee', 'salad', 'wrap']);

const numberWords: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  fifteen: 15, sixteen: 16, twenty: 20, thirty: 30, forty: 40, fifty: 50,
};
const countNouns = '(?:pieces?|pcs?|count|ct|nuggets?|mcnuggets?|wings?|strips?|tenders?|fingers?|bites?)';

/** Catalog aliases by id and by name: "coke" names McDonald's Soft Drink, "bmt" names the Italian B.M.T. */
const menuByName = new Map<string, string>();
const official = new Set(catalogData.sources.filter(s => s.sourceType === 'OFFICIAL_RESTAURANT').map(s => s.id));
for (const food of catalogData.foods) {
  if (official.has(food.sourceId)) menuByName.set(normalizeBrandText(food.canonicalName), food.id);
}

const catalogAliases = new Map<string, string[]>();
for (const food of (catalogData as { foods: Array<{ id: string; canonicalName: string; aliases?: string[] }> }).foods) {
  // A brand-less generic alias ("chicken sandwich", "fries", "drink") can't vouch for one chain's item.
  const aliases = [food.canonicalName, ...(food.aliases ?? [])].map((alias) => normalizeBrandText(alias).trim())
    .filter((alias) => {
      if (alias.length < 3) return false;
      const rest = stripBrands(` ${alias} `, restaurantPhrases).trim();
      // "mcdonalds chicken sandwich" names the chain, so it vouches; bare "chicken sandwich" doesn't.
      if (rest !== alias && rest) return true;
      return rest.split(' ').some((word) => word.length >= 2 && !fillerWords.has(word) && !weakWords.has(word) && !genericWords.has(word));
    });
  catalogAliases.set(`id:${food.id}`, aliases);
  catalogAliases.set(`name:${normalizeBrandText(food.canonicalName).trim()}`, aliases);
}

/** Every phrase of the restaurant a phrase belongs to: "mcd" and "mcdonalds" are one chain. */
const restaurantFamilies = brandLexicon.filter((entry) => entry.kind === 'restaurant')
  .map((entry) => [entry.canonical, ...entry.aliases].map((phrase) => normalizeBrandText(phrase).trim()).filter(Boolean));

function chainNamedIn(alias: string, saidNormalized: string) {
  const family = restaurantFamilies.find((phrases) => phrases.some((phrase) => alias.includes(` ${phrase} `)));
  return Boolean(family?.some((phrase) => saidNormalized.includes(` ${phrase} `)));
}

function aliasNamed(recordName: string, catalogId: string | null | undefined, saidNormalized: string) {
  const aliases = (catalogId ? catalogAliases.get(`id:${catalogId}`) : undefined) ?? catalogAliases.get(`name:${normalizeBrandText(recordName).trim()}`);
  if (!aliases) return false;
  if (aliases.some((alias) => saidNormalized.includes(` ${alias} `))) return true;
  // "chicken sandwich from mcdonalds" or "mcd chicken sandwich" names "mcdonalds chicken sandwich": the
  // chain (any of its spellings) and the item words, in any order.
  const saidItem = ` ${stripBrands(saidNormalized, restaurantPhrases).trim()} `;
  return aliases.some((alias) => {
    const padded = ` ${alias} `;
    const item = stripBrands(padded, restaurantPhrases).trim();
    return item !== alias.trim() && item.length >= 3 && saidItem.includes(` ${item} `) && chainNamedIn(padded, saidNormalized);
  });
}

function stripBrands(normalized: string, phrases = brandPhrases) {
  let text = normalized;
  // Nearly every phrase is absent, and this runs several times per food checked, so look before splitting.
  for (const phrase of phrases) {
    if (text.includes(phrase)) text = text.split(` ${phrase} `).join(' ');
  }
  return text;
}

const singular = (word: string) => (word.length > 4 && word.endsWith('es') && /(?:ches|shes|sses|xes)$/.test(word) ? word.slice(0, -2)
  : word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);

/** Word forms that count as naming it: plural, and McNugget as nugget. */
function forms(word: string) {
  const base = singular(word);
  const out = new Set([word, base]);
  // "fry" and "fries" name each other, as do "berry" and "berries".
  if (/[^aeiou]y$/.test(base)) out.add(`${base.slice(0, -1)}ies`);
  if (/[^aeiou]ies$/.test(word)) out.add(`${word.slice(0, -3)}y`);
  // McNugget is named by "nugget", but McChicken is not named by "chicken" (every chain has one).
  if (/^mc[a-z]{4,}/.test(base) && !weakWords.has(base.slice(2))) out.add(base.slice(2));
  return [...out].filter((form) => form.length >= 3);
}

function itemWords(recordName: string) {
  // The item is what comes before "with", a comma or a bracket: "Quarter Pounder with Cheese" is a Quarter Pounder.
  const lead = recordName.split(/\s+with\s+|[,(]/i)[0] ?? recordName;
  const words = (text: string) => stripBrands(normalizeBrandText(text)).trim().split(' ')
    .filter((word) => word && !/^\d+$/.test(word) && !fillerWords.has(word));
  return { all: words(recordName), lead: words(lead) };
}

function namedInSaid(word: string, saidCompact: string, saidWords: string[]) {
  if (forms(word).some((form) => saidCompact.includes(form))) return true;
  // A compound head named by its last part: "burger" for a hamburger, "wrap" for a crunchwrap is not enough (5+ letters).
  if (saidWords.some((said) => said.length >= 5 && !weakWords.has(said) && word.length > said.length && singular(word).endsWith(singular(said)))) return true;
  // One typo away ("whpper" for whopper) still names it.
  return saidWords.some((said) => !weakWords.has(said) && forms(word).some((form) => nearlySame(singular(said), form)));
}

/** Menu shorthand people type. */
const shorthand: Array<[RegExp, string]> = [[/ qpcs? /g, ' quarter pounder with cheese '], [/ jbcs? /g, ' junior bacon cheeseburger '], [/ mcd?nuggs? /g, ' mcnuggets ']];

export function partialDish(recordName: string, said: string, catalogId?: string | null) {
  const record = normalizeBrandText(recordName);
  const part = partsNaming(recordName, said, catalogId)[0];
  const scope = part ?? (!separators.test(said) ? normalizeBrandText(said) : null);
  if (!scope) return false;
  // In a build-your-own meal the named component is not the enclosing dish.
  const component = scope.split(/\b(?:bowl|burrito|salad|wrap) with\b/).at(-1)!;
  const requested = stripBrands(component, restaurantPhrases)
    .replace(/^\s*double (?=\w+\s*$)/, match => dishWords(record).length ? match : ' ')
    .replace(/\b(?:for|at) breakfast\b/g, ' ').replace(/^\s*breakfast (?:was|is) /, ' ');
  const stated = dishWords(requested);
  if (!stated.length) return false;
  const covered = new Set(dishWords(record));
  // Product aliases may imply a generic noun, but cannot replace another dish.
  const aliases = catalogAliases.get('id:' + catalogId) ?? catalogAliases.get('name:' + record.trim()) ?? [];
  for (const alias of aliases) {
    for (const word of dishWords(alias)) {
      if (word === 'sandwich' || scope.includes(' ' + alias + ' ')) covered.add(word);
    }
  }
  if (record.includes('mcnugget')) covered.add('nugget');
  return stated.some(word => !covered.has(word) &&
    !(word === 'burger' && /\b(?:hamburger|cheeseburger|whopper|big mac)\b/.test(record)));
}

export function restaurantItemMiss(recordName: string, said: string, catalogId?: string | null): boolean {
  const saidNormalized = shorthand.reduce((text, [pattern, full]) => text.replace(pattern, full), normalizeBrandText(said));
  const expected = menuByName.get(saidNormalized);
  const actual = catalogId ?? menuByName.get(normalizeBrandText(recordName));
  if (expected && actual && expected !== actual) return true;
  if ((catalogId || !actual || chainNamedIn(normalizeBrandText(recordName), saidNormalized)) && partialDish(recordName, said, catalogId)) return true;
  if (aliasNamed(recordName, catalogId, saidNormalized)) return false;
  // The chain's own name can't name the item: "taco bell bean burrito" does not say "taco".
  const saidWords = stripBrands(saidNormalized).trim().split(' ').filter(Boolean);
  const saidCompact = saidWords.join('');
  const { all: every, lead: named } = itemWords(recordName);
  const all = every.length > 1 ? every.filter((word) => !servedAs.has(word)) : every;
  if (!all.length) return false;
  // "Soup, Cup" and "Pizza Slice" end in how it's served, not in the item.
  const lead = named.length > 1 && servedAs.has(named.at(-1)!) ? named.slice(0, -1) : named;
  const head = lead.at(-1);
  if (onlyKindNamed(lead, saidCompact, saidWords)) return true;
  if (head && namedInSaid(head, saidCompact, saidWords)) return false;
  // A flavor or style word alone ("caramel") can't name the item when the person named another
  // product noun: a "caramel frappuccino" is not the Caramel Macchiato.
  if (head && !weakWords.has(head) && otherProductNoun(saidWords, all)) return true;
  return !all.some((word) => !weakWords.has(word) && namedInSaid(word, saidCompact, saidWords));
}

const servedAs = new Set(['cup', 'slice', 'small', 'medium', 'large']);

/** Kinds a menu has several of. "Panera soup" names the kind, not the Broccoli Cheddar. */
const menuKinds = new Set(['soup', 'salad', 'sandwich', 'sub', 'burrito', 'taco', 'bowl', 'pizza', 'burger', 'cookie', 'donut', 'doughnut', 'muffin', 'bagel', 'cheesecake',
  'cake', 'pie', 'smoothie', 'shake', 'wrap', 'pasta', 'wings', 'biscuit', 'quesadilla', 'chicken', 'nachos']);

/** True when the person said only the kind of food, and the record's name says which one. */
function onlyKindNamed(lead: string[], saidCompact: string, saidWords: string[]) {
  const head = lead.at(-1);
  if (!head || !menuKinds.has(singular(head)) || !namedInSaid(head, saidCompact, saidWords)) return false;
  const which = lead.slice(0, -1).filter((word) => !weakWords.has(word) && !genericWords.has(word));
  return which.length > 0 && !which.some((word) => namedInSaid(word, saidCompact, saidWords));
}

/** Words that only say when, where or how it went, never which item. */
const chatter = new Set(['today', 'yesterday', 'tonight', 'earlier', 'lunch', 'dinner', 'breakfast', 'brunch', 'snack', 'lol', 'lmao', 'pls', 'please',
  'btw', 'rn', 'drive', 'thru', 'through', 'way', 'home', 'work', 'school', 'class', 'mall', 'quick', 'real', 'morning', 'night', 'noon', 'after', 'before',
  'off', 'out', 'myself', 'grabbed', 'ate', 'had', 'got', 'get', 'from', 'at', 'for', 'to', 'my', 'i', 'it', 'just', 'some', 'this', 'that', 'the', 'was']);

/** Words inside chain names ("taco" in Taco Bell, "burger" in Burger King): a misspelled chain leaves them behind. */
const chainWords = new Set(restaurantPhrases.flatMap((phrase) => phrase.split(' ')));

/** A word the person said that is a food noun of its own (not the record's, not filler or chatter). */
function otherProductNoun(saidWords: string[], recordWords: string[]) {
  const record = new Set(recordWords.flatMap(forms));
  return saidWords.some((word) => word.length >= 4 && !fillerWords.has(word) && !weakWords.has(word) && !chatter.has(word)
    && !notModifiers.has(word) && !neutralModifiers.has(word) && readCount(word) === null && !chainWords.has(word)
    && !forms(word).some((form) => record.has(form)) && isFoodNoun(word) && !dishWords(` ${word} `).length);
}

function readCount(token: string) {
  return /^\d+$/.test(token) ? Number(token) : numberWords[token] ?? null;
}

/** A piece count in the record ("10 Piece") that the person contradicted ("6 count", "six nuggets"). */
export function countMiss(recordName: string, said: string): boolean {
  const record = normalizeBrandText(recordName);
  const recordCount = record.match(new RegExp(`\\b(\\d+)\\s*${countNouns}\\b`))?.[1];
  if (!recordCount) return false;
  const saidText = normalizeBrandText(said);
  const recordForms = new Set(itemWords(recordName).all.flatMap(forms));
  const namesRecord = (word: string) => forms(word).some((form) => recordForms.has(form));
  const foodNoun = /^(?:nuggets?|mcnuggets?|wings?|strips?|tenders?|fingers?|bites?)$/;
  // Each count belongs to the food it counts: "six wings" says nothing about the nuggets, and
  // "6 count mcdonalds nuggets" counts the nuggets (the food word follows a generic "count").
  const saidCounts = [...saidText.matchAll(new RegExp(`\\b(\\d+|${Object.keys(numberWords).join('|')})\\s+(?:([a-z]+)\\s+)?(${countNouns})\\b((?:\\s+[a-z]+){0,3})`, 'g'))]
    .filter((match) => {
      const noun = match[3]!;
      if (foodNoun.test(noun)) return namesRecord(noun);
      const nearby = [match[2], ...(match[4] ?? '').trim().split(/\s+/)].filter((word): word is string => Boolean(word));
      const counted = nearby.filter((word) => foodNoun.test(word));
      return !counted.length || counted.some(namesRecord);
    })
    .map((match) => readCount(match[1]!))
    .filter((value): value is number => value !== null);
  return saidCounts.length > 0 && !saidCounts.includes(Number(recordCount));
}

export const restaurantMissReason = "This doesn't look like the item you named. Pick the right one before saving.";
export const countMissReason = "The piece count doesn't match what you said. Check it before saving.";

/**
 * Sizes on one menu scale. A record whose name or unit carries one size ("Caramel Macchiato Grande",
 * a "medium order") can't be trusted for a phrase that names another size of the same scale.
 */
const sizeScales: string[][] = [
  ['short', 'tall', 'grande', 'venti', 'trenta'],
  ['kids', 'small', 'medium', 'large'],
  ['6 inch', 'footlong'],
  ['mini', 'regular', 'giant'],
  ['cup', 'bowl', 'breadbowl'],
];
const sizeAliases: Array<[RegExp, string]> = [[/\bbread bowl\b/g, 'breadbowl'], [/\b(?:six|6)\s*(?:inch|in)\b/g, '6 inch'], [/\bfoot\s*long\b|\b12\s*(?:inch|in)\b/g, 'footlong'], [/\bkid s\b|\bkid\b|\bhappy meal\b/g, 'kids']];

function sizesIn(normalized: string) {
  const text = sizeAliases.reduce((value, [pattern, size]) => value.replace(pattern, ` ${size} `), normalized);
  return sizeScales.flatMap((scale) => scale.filter((size) => text.includes(` ${size} `)).map((size) => ({ scale, size })));
}

const separators = /\s*(?:,|;|\+|&|\band then\b|\band\b|\bplus\b|\balso\b)\s*/;

/**
 * The parts of what the person said that name this record's item, newest first: sizes and
 * modifiers are read only from the words about this food, not from the rest of the meal.
 */
function partsNaming(recordName: string, said: string, catalogId?: string | null, sizeOnly = false) {
  const { lead } = itemWords(recordName);
  const head = lead.at(-1);
  if (!head) return [];
  // "Hotcakes and Sausage" is one menu item: when the whole message names it, the "and" doesn't split it.
  const whole = normalizeBrandText(compounds(oneChainName(said)));
  if (/\s(?:and|&)\s/i.test(recordName) && aliasNamed(recordName, catalogId, whole)) return [whole];
  return splitFoods(oneChainName(said), separators).map((part) => normalizeBrandText(compounds(part))).filter((part) => {
    const words = stripBrands(part).trim().split(' ').filter(Boolean);
    if (namedInSaid(head, words.join(''), words) || aliasNamed(recordName, catalogId, part)) return true;
    // A follow-up that only names a size ("make it a tall", "oops, small not medium") is about the item.
    // Product brands are foods here ("a small coke"): only chain names are set aside.
    const plainWords = stripBrands(part, restaurantPhrases).trim().split(' ').filter(Boolean);
    return sizeOnly && sizesIn(part).length > 0 && plainWords.every((word) => isFiller(word) || notModifiers.has(word) || sizesIn(` ${word} `).length > 0);
  }).reverse();
}

/** Menu phrases that name one thing: a "burrito bowl" is a bowl. */
const compounds = (text: string) => text.replace(/\bburrito\s+bowl/gi, 'bowl');
const isFiller = (word: string) => fillerWords.has(word) || /^p+i+e+c+e*s?$|^pcs?$/.test(word) || /^\d+$/.test(word) || readCount(word) !== null;
/** "small not medium", "venti instead of grande": the size after "not" is the one being replaced. */
const replacedSize = /\b(?:not|instead of|rather than)\s+(?:a\s+|an\s+|the\s+)?[a-z0-9]+(?:\s+inch)?/g;

/** A size the person named for this item that the record's own size contradicts ("venti" logged as the Grande). */
export function sizeMiss(recordName: string, recordUnit: string | null | undefined, said: string, catalogId?: string | null, message?: string | null): boolean {
  const recordSizes = sizesIn(normalizeBrandText(`${recordName} ${recordUnit ?? ''}`));
  if (!recordSizes.length) return false;
  // This message is the newest word on the size; earlier turns only count when it names none.
  const sized = (text: string) => partsNaming(recordName, text, catalogId, true).find((part) => sizesIn(part.replace(replacedSize, ' ')).length);
  const part = (message ? sized(message) : undefined) ?? sized(said);
  if (!part) return false;
  const saidSizes = sizesIn(part.replace(replacedSize, ' '));
  return recordSizes.some(({ scale, size }) => {
    const stated = saidSizes.filter((entry) => entry.scale === scale).map((entry) => entry.size);
    return stated.length > 0 && !stated.includes(size);
  });
}

export const unsizedReason = "The menu record doesn't say which size it is, so check it against the size you had.";

/** "Large orange chicken" on a record that comes in one unnamed size: the food is right, the amount is a guess. */
export function sizeUnproven(recordName: string, recordUnit: string | null | undefined, said: string, catalogId?: string | null) {
  if (sizesIn(normalizeBrandText(`${recordName} ${recordUnit ?? ''}`)).length) return false;
  const part = partsNaming(recordName, said, catalogId)[0];
  return Boolean(part && /\b(?:kids|small|medium|large)\b/.test(part));
}

/** Words that describe how a menu item is usually named, not which item it is. */
const neutralModifiers = new Set(['french', 'potato', 'potatoes', 'regular', 'normal', 'standard', 'usual', 'favorite', 'favourite']);

/** One typo apart ("cunchy" for crunchy), only for words long enough that this can't join two foods. */
function nearlySame(a: string, b: string) {
  if (a.length < 5 || b.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else { i += 1; j += 1; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

const notModifiers = new Set(['i', 'it', 'was', 'had', 'ate', 'my', 'from', 'at', 'for', 'to', 'got', 'get', 'log', 'just', 'oops', 'actually', 'make', 'that', 'this', 'one', 'some', 'like', 'more', 'less', 'extra', 'light', 'not', 'instead', 'their', 'usual', 'same']);

/**
 * A word the person put in front of the item's head word that the record doesn't carry: a
 * "pumpkin spice latte" is not the Caffe Latte, a "bean burrito" is not a Crunchy Taco.
 * Weak words (spicy, grilled, iced...) and sizes don't count.
 */
// Check customization before the alias shortcut. A menu alias proves the base
// item, not a removal or an add-on. Keep other dishes out of the comparison.
/** The chain's own row already includes it: In-N-Out publishes its burgers "with onion". */
const publishedWith = (catalogId: string | null | undefined, ingredient: string) =>
  Boolean(catalogId && catalogAliases.get(`id:${catalogId}`)?.some((alias) => ` ${alias} `.includes(` with ${ingredient} `)));

export function customizationMiss(recordName: string, said: string, catalogId?: string | null) {
  if (!/\b(?:without|no|hold|extra|with|add)\b/i.test(said)) return false;
  const named = normalizeBrandText(recordName).replace(/\bmayonnaise\b/g, 'mayo');
  for (const part of partsNaming(recordName, said.replace(/,\s*(?=(?:no|without|hold|extra|add)\b)/gi, ' '), catalogId)) {
    const changes = part.replace(/\bmayonnaise\b/g, 'mayo').matchAll(
      /\b(without|no|hold|extra|with|add) (?:the )?(?:(?:big mac|tartar|special) )?(mayo|cheese|sauce|bacon|onions?|pickles?|ketchup|mustard|egg|lettuce|tomato(?:es)?|butter)\b/g);
    for (const [, action, ingredient] of changes) {
      const omitted = new RegExp('\\b(?:no|without) (?:[a-z]+ ){0,2}' + ingredient + '\\b').test(named);
      if (/^(?:without|no|hold)$/.test(action)) {
        if (!omitted) return true;
      } else if (action === 'with' && publishedWith(catalogId, ingredient!)) {
        continue;
      } else if (omitted || !new RegExp('\\b' + (action === 'extra' ? 'extra ' : '') + ingredient + '\\b').test(named)) return true;
    }
  }
  return false;
}

// A catalog alias can name the base product while omitting its variant.
// Scope checks to the matching dish, never a different item in the same meal.
export function variantMiss(recordName: string, said: string, catalogId?: string | null) {
  const record = normalizeBrandText(recordName);
  const part = partsNaming(recordName, said.replace(/\bthin (?:and|&) crispy\b/gi, 'thin crispy'), catalogId)[0];
  if (!part) return false;
  if (/\b(?:cheeseburger|hamburger|burger|whopper|quarter pounder)s?\b/.test(record)) {
    const size = part.match(/\b(single|double|triple|quadruple)\s+(?:(?:bacon|classic|cheese) )?(?:cheeseburger|hamburger|burger|whopper|quarter pounder)s?\b/);
    if (size && !record.includes(' ' + size[1] + ' ')) return true;
  }
  if (/\bchicken (?:fillet )?sandwich\b/.test(record)) {
    const style = part.match(/\b(homestyle|spicy|grilled) chicken (?:fillet )?sandwich(?:es)?\b/);
    if (style && !record.includes(' ' + style[1] + ' ')) return true;
  }
  if (/\b(?:sundae|mcflurry|shake|ice cream)\b/.test(record)) {
    for (const flavor of part.match(/\b(?:oreo|strawberry|chocolate|vanilla|caramel|fudge|mint|banana)\b/g) ?? []) {
      if (!record.includes(' ' + flavor + ' ')) return true;
    }
  }
  if (/\bpizza\b/.test(record) && /\b(?:pizza|slices?)\b/.test(part)) {
    const toppings = /\b(?:pepperoni|sausage|veggie|supreme|hawaiian|meat lovers)\b/g;
    if (/\b(?:plain|cheese)\s+pizza\b/.test(part) && !part.match(toppings) && record.match(toppings)) return true;
    for (const modifier of part.match(/\b(?:pepperoni|sausage|veggie|supreme|hawaiian|thin|pan|stuffed|deep dish|hand tossed|\d+ inch)\b/g) ?? []) {
      if (!record.includes(' ' + modifier + ' ')) return true;
    }
  }
  return false;
}

/** Words after a menu item's name that make it another item on the same menu. */
const variantSuffixes = new Set(['jr', 'junior', 'mini', 'minis', 'xl', 'king', 'deluxe', 'melt', 'stacker', 'bites', 'snack']);

export function modifierMiss(recordName: string, said: string, catalogId?: string | null): boolean {
  const { all, lead } = itemWords(recordName);
  const head = lead.at(-1);
  if (!head) return false;
  const aliases = (catalogId ? catalogAliases.get(`id:${catalogId}`) : undefined) ?? catalogAliases.get(`name:${normalizeBrandText(recordName).trim()}`) ?? [];
  const recordForms = new Set([...all, ...normalizeBrandText(recordName).trim().split(' '), ...aliases.flatMap((alias) => alias.split(' '))].flatMap(forms));
  const part = partsNaming(recordName, said, catalogId)[0];
  if (!part) return false;
  const words = stripBrands(part).trim().split(' ').filter(Boolean);
  const at = words.findIndex((word) => forms(head).includes(singular(word)) || forms(word).includes(singular(head)));
  // A version word after the item ("whopper jr", "big mac minis") names a different menu item, even when an alias names the base item.
  const after = at >= 0 ? words[at + 1] : undefined;
  if (after && variantSuffixes.has(after) && !recordForms.has(after) && !(after === 'junior' && recordForms.has('jr')) && !(after === 'jr' && recordForms.has('junior'))) return true;
  if (at <= 0 || aliasNamed(recordName, catalogId, part)) return false;
  const before: string[] = [];
  for (let index = at - 1; index >= 0; index -= 1) {
    const word = words[index]!;
    if (isFiller(word) || notModifiers.has(word)) break;
    before.push(word);
  }
  return before.some((word) => word.length >= 3 && !weakWords.has(word) && !neutralModifiers.has(word)
    && ![...neutralModifiers].some((neutral) => nearlySame(word, neutral))
    && !forms(word).some((form) => recordForms.has(form) || [...recordForms].some((known) => nearlySame(form, known))));
}

export const sizeMissReason = "That's a different size from the one you named. Check it before saving.";

const servingUnits = /^(?:tall|grande|venti|trenta|sandwich|sandwiches|taco|tacos|burrito|burritos|burger|burgers|sub|subs|side|sides|bowl|bowls|order|orders|entree|entrees|serving|servings|item|items|each|wrap|wraps|donut|donuts|doughnut|doughnuts|biscuit|biscuits|muffin|muffins|cookie|cookies|pie|pies|hash brown|hash browns|drink|drinks|shake|shakes|cup|cups|bottle|bottles|can|cans|slice|slices|small order|medium order|large order)$/i;
const pieceUnits = /^(?:pieces?|pcs?|count|ct|nuggets?|mcnuggets?|wings?|strips?|tenders?|fingers?|bites?)$/i;
const leadingCount = new RegExp(`^(?:(?:i |log |ate |had |got |for \\w+ i had |dinner |lunch |breakfast |snack )*)(\\d+(?:\\.\\d+)?|${Object.keys(numberWords).join('|')}|a couple of|a couple|couple of|half an?|half of an?|half|an?)\\s+(?!(?:inch|in(?! (?:n|and) out\\b)|oz|ounces?|fl|g|grams?|ml|lbs?|cups?|c|tbsp|tsp|foot|ft)\\b)(?:(${countNouns})\\s+)?`);

/**
 * A count the person typed for this chain item ("2 chick fil a sandwiches", "12 count nuggets",
 * "two crunchy tacos") that the logged count contradicts, or a count that bled onto it from a
 * neighbor ("three slices of pizza + side of chow mein" logged as 3 chow mein). Only this message
 * counts, and only the words about this item.
 */
export function statedCountMiss(recordName: string, quantity: number | null | undefined, unit: string | null | undefined, message: string | null | undefined, catalogId?: string | null): boolean {
  if (!message || !(Number(quantity) > 0)) return false;
  const loggedUnit = (unit ?? '').toLowerCase().trim();
  const pieces = pieceUnits.test(loggedUnit);
  if (!pieces && !servingUnits.test(loggedUnit) && !/^(?:sliders?|(?:6-inch|footlong) subs?)$/.test(loggedUnit)) return false;
  const parts = partsNaming(recordName, stripCountedLogFraming(cleanMealFrame(message, true)), catalogId);
  if (parts.length !== 1) return false;
  const part = parts[0]!.replace(/^\s+/, '').replace(/^(?:for |at )?(?:breakfast|lunch|dinner|brunch|snack)\s+(?:was |is |i had |i ate )?/, '');
  const match = mealDescription(part).match(leadingCount);
  const word = match?.[1];
  const stated = !word ? 1 : /^an?$/.test(word) ? 1 : /couple/.test(word) ? 2 : /^half/.test(word) ? 0.5 : readCount(word) ?? Number(word);
  const pieceCount = Boolean(match?.[2]);
  // "12 count nuggets" counts pieces; "2 orders of nuggets" counts orders. A logged piece unit is
  // only compared with a stated piece count, a serving unit only with a serving count.
  if (pieces) {
    if (!pieceCount) return false;
    const recordPieces = Number(normalizeBrandText(recordName).match(new RegExp(`\\b(\\d+)\\s*${countNouns}\\b`))?.[1] ?? 0);
    const logged = recordPieces && !pieceUnits.test(loggedUnit) ? Number(quantity) * recordPieces : Number(quantity);
    return Math.abs(logged - stated) > 1e-9;
  }
  if (pieceCount) return false;
  // "4 chick-n-minis" logged as one order of 4 is the count they said.
  if (stated > 1 && Number(quantity) * (piecesPerOrder(catalogId, loggedUnit) ?? 0) === stated && !/\borders?\b/i.test(message)) return false;
  return Math.abs(Number(quantity) - stated) > 1e-9;
}

export const statedCountMissReason = "That's a different count from the one you said. Check it before saving.";

/** A measured side's grams cannot satisfy an explicit count for a named chain item. */
export function restaurantCountBecameWeight(recordName: string, message: string, catalogId?: string | null) {
  const raw = cleanMealFrame(message, true);
  const parts = splitFoodMentionClauses(raw);
  if (parts.length < 2) return false;
  const named = parts.filter(part => partsNaming(recordName, part, catalogId).length);
  if (named.length !== 1) return false;
  const phrase = mealDescription(named[0]);
  const stated = phrase.match(leadingCount)?.[1];
  return Boolean(stated && !/\b\d+(?:\.\d+)?\s*(?:g|grams?|kg|oz|ounces?|lb|pounds?)\b/i.test(phrase));
}
