import { detectBrands, normalizeBrandText } from '@/lib/nutrition/trust/brandLexicon';
import { getCatalogFoods, scaleCatalogFood } from '@/lib/nutrition/catalog';
import type { ParsedFoodItem } from '@/lib/ai/types';

const numbers = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const countToken = `(\\d{1,2}|${numbers.join('|')})`;
const namedPieces = new RegExp(`^(?:it was |that was |i had )?(?:(?:just|only) )?${countToken} ([a-z0-9 '-]+)$`);
const namedPack = new RegExp(`^(?:the )?([a-z0-9 '-]+?) (?:was|were) (?:the )?${countToken}[- ]count$`);
const explicitCount = new RegExp(`^(?:keep [a-z0-9 ’'-]+? and )?(?:change|set|make) (?:the )?([a-z0-9 ’'-]+?) (?:to )?${countToken}$`);
const containerPrefix = /^(?:orders?|servings?|portions?|pieces?|slices?) of\s+/;

export function countCorrectionWordMatches(word: string, hint: string, explicit: boolean) {
  const singular = (token: string) => token.replace(/(ch|sh|x)es$/, '$1').replace(/([^s])s$/, '$1');
  return word === hint || (explicit && singular(word) === singular(hint));
}

export function parseNamedCountCorrection(message: string) {
  const text = message.trim().toLowerCase().replace(/[.!]$/, '');
  const rest = text.replace(/^(?:(?:actually|sorry|oops|wait|correction|i meant)[, ]+)+/, '');
  const explicit = rest.match(explicitCount);
  if (explicit && !/\b(?:and|or|with|without|except|instead|not)\b/.test(explicit[1])) {
    const target = explicit[1].replace(containerPrefix, '');
    if (/^(?:that|those|this|them|these|it|the same)$/i.test(target)) return null;
    const count = /^\d/.test(explicit[2]) ? Number(explicit[2]) : numbers.indexOf(explicit[2]) + 1;
    return count > 0 && count <= 24 ? { target, count, pack: false, explicit: true } : null;
  }
  if (rest === text || /\b(?:and|or|with|without|instead|not|plus|except|for|of)\b/.test(rest)) return null;
  const pack = rest.match(namedPack);
  const pieces = pack ? null : rest.match(namedPieces);
  if (!pack && !pieces) return null;
  const word = pack?.[2] ?? pieces![1];
  const target = (pack?.[1] ?? pieces![2]).trim();
  if (!target || /^(?:order|orders|pack|packs|box|boxes|serving|servings|total|count)$/.test(target)) return null;
  // "5 oz chicken breast" is a weight, not five of something.
  if (/^(?:g|grams?|kg|oz|ounces?|fl oz|lbs?|pounds?|ml|l|lit(?:er|re)s?|cups?|tbsps?|tablespoons?|tsps?|teaspoons?)\b/.test(target)) return null;
  const count = /^\d/.test(word) ? Number(word) : numbers.indexOf(word) + 1;
  return count > 0 && count <= 24 ? { target, count, pack: Boolean(pack), explicit: false } : null;
}

export function replaceCountedMenuSize(item: ParsedFoodItem, count: number, message: string): ParsedFoodItem | null {
  if (item.source_type !== 'OFFICIAL_RESTAURANT' || item.unit !== 'count' || !item.catalog_food_id
      || (item.confidence_label !== 'Verified' && item.confidence_label !== 'Matched')
      || item.modifiers?.length || item.requested_modifiers?.length) return null;
  const packageName = /\s+\d+\s+count$/i;
  const rows = getCatalogFoods();
  const current = rows.find(row => row.id === item.catalog_food_id);
  if (!current || !packageName.test(current.canonicalName)) return null;
  const family = current.canonicalName.replace(packageName, '');
  const matches = rows.filter(row => row.active && row.sourceId === current.sourceId && row.servingUnit === 'count'
    && row.servingQuantity === count && packageName.test(row.canonicalName)
    && row.canonicalName.replace(packageName, '') === family);
  if (matches.length !== 1) return null;
  return {
    ...scaleCatalogFood(matches[0], count, 'count'),
    original_user_text: message, userTextSpan: message, matched_query: message,
  };
}

/**
 * Two follow-ups that change what the logged food is without naming a new food:
 * - a brand reveal: "a chocolate protein shake" then "it was a premier protein";
 * - a cooking method: "chicken breast" then "it was fried".
 * Both used to fall through to handlers that kept the old record (and its Verified/Matched label),
 * so a fried breast stayed at grilled calories. Pure parsing only; the meal assistant does the lookup.
 */

const lead = String.raw`^(?:(?:no|nah|oh|wait|actually|sorry|oops|ok|okay)[\s,]+)*(?:it was|it's|its|it is|that was|that's|thats|they were|i had|i got)\s+(?:actually\s+)?`;
const trail = String.raw`(?:\s+(?:one|brand|kind|actually|though))?\s*[.!]?$`;

/** Words a brand reveal may carry besides the brand: articles and words already in the logged name. */
const revealFiller = new Set(['a', 'an', 'the', 'from', 'by', 'made', 'one', 'brand']);

export type BrandReveal = { brand: string; extraWords: string[] };

/**
 * "it was a premier protein", "it's fairlife", "it was the core power one". The brand must be the
 * whole answer apart from filler and food words that the logged item already has (`itemName`).
 */
export function parseBrandReveal(message: string, itemName: string): BrandReveal | null {
  const text = message.toLowerCase().replace(/[^a-z0-9'&\s,.!]+/g, ' ').replace(/\s+/g, ' ').trim();
  const match = text.match(new RegExp(`${lead}(.{2,48}?)${trail}`));
  if (!match) return null;
  const phrase = match[1]!.trim();
  const brands = detectBrands(phrase);
  if (brands.length !== 1) return null;
  const brand = brands[0]!.canonical;
  // A logged item that already carries a brand is a swap between products, handled elsewhere.
  if (detectBrands(itemName).length) return null;
  const entry = brands[0]!;
  const brandWords = new Set([entry.canonical, ...entry.aliases].flatMap((name) => normalizeBrandText(name).trim().split(' ')));
  const itemWords = new Set(normalizeBrandText(itemName).trim().split(' ').flatMap((word) => [word, word.replace(/s$/, '')]));
  const leftover = normalizeBrandText(phrase).trim().split(' ').filter((word) => word && !brandWords.has(word) && !revealFiller.has(word));
  // Words that aren't in the logged name ("premier protein bar" for a shake) name a different food.
  const extraWords = leftover.filter((word) => !itemWords.has(word) && !itemWords.has(word.replace(/s$/, '')));
  if (extraWords.length) return null;
  return { brand, extraWords: leftover };
}

const prepWords = ['deep fried', 'pan fried', 'air fried', 'stir fried', 'chicken fried', 'fried', 'breaded', 'battered', 'crispy', 'grilled', 'baked', 'roasted', 'broiled', 'sauteed', 'steamed', 'boiled', 'poached', 'smoked', 'blackened', 'raw'];
const prepPattern = prepWords.map((word) => word.replace(' ', '[ -]')).join('|');
/** Methods that add cooking fat or breading: the logged numbers can't stay as they were. */
export const fatAddingPrep = /\b(?:fried|breaded|battered|crispy)\b/;

/** "it was fried", "they were breaded actually", "no it was grilled". Returns the method. */
export function parsePrepCorrection(message: string): string | null {
  const text = message.toLowerCase().replace(/[^a-z\s,.!'-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const match = text.match(new RegExp(`${lead}(?:(?:a|an)\\s+)?(${prepPattern})(?:\\s+(?:not\\s+(?:${prepPattern})))?${trail}`));
  if (!match) return null;
  return match[1]!.replace('-', ' ');
}

/** The logged name with its cooking method replaced: "Grilled chicken breast" -> "fried chicken breast". */
export function withPrep(foodName: string, prep: string) {
  const stripped = foodName
    .replace(new RegExp(`\\b(?:${prepPattern})\\b`, 'gi'), ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[\s,]+|[\s,]+$/g, '');
  return `${prep} ${stripped}`.trim();
}
