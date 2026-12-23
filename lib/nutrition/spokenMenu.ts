import type { ParsedFoodItem } from '@/lib/ai/types';
import { getCatalogFoods, getNutritionSourceById, queryNamesChain, scaleCatalogFood, type CatalogFoodRecord } from '@/lib/nutrition/catalog';
import { usdaTableItem } from '@/lib/nutrition/providers/usdaTable';
import { brandLexicon, detectBrands, normalizeBrandText, oneChainName, type BrandEntry } from '@/lib/nutrition/trust/brandLexicon';
import { isFoodWord, splitFoods } from '@/lib/nutrition/trust/foodVocabulary';
import { everydayFoodWords } from '@/lib/nutrition/unknownFood';
import { foodWords, readAmount, usdaPortion, usdaRows, type UsdaRow } from '@/lib/nutrition/usdaTable';

/**
 * Reads a chain order for when no AI model named the foods: "big mac and medium fries from
 * mcdonalds". An item is only read when its whole name is one menu item of that chain, in the size
 * said. The chain's published numbers come first, then USDA's own older measurement of the item.
 */

const SIZES = ['kids', 'small', 'medium', 'large', 'tall', 'grande', 'venti', 'trenta', 'cup', 'bowl', 'bread bowl', '6 inch', 'footlong'];
const sizePattern = new RegExp(`\\b(bread bowl|${SIZES.filter(size => size !== 'bread bowl').join('|')})s?\\b`, 'g');
const countPattern = /\b(\d+)\s*(?:pieces?|pcs?|count|ct)\b/;
const NOT_THE_ITEM = new Set(['order', 'side', 'serving', 'piece', 'pc', 'count', 'ct', 'french', 'potato', 'the', 'from', 'at', 'a', 'an', 'of', 'in', 'my', 'their', 'some', 'size', 'sized', 'item', 'meal']);

type Name = { words: string; size: string | null; count: number | null };
type MenuItem = { food: CatalogFoodRecord; names: Name[]; size: string | null; count: number | null };

const chainPhrases = (chain: BrandEntry) => [chain.canonical, ...chain.aliases].map(name => normalizeBrandText(name).trim()).sort((a, b) => b.length - a.length);

function readName(text: string, chain: BrandEntry): Name {
  let rest = normalizeBrandText(text);
  for (const phrase of chainPhrases(chain)) rest = rest.replaceAll(` ${phrase} `, ' ');
  const count = rest.match(countPattern)?.[1];
  rest = rest.replace(countPattern, ' ');
  const size = rest.match(sizePattern)?.at(-1)?.replace(/s$/, '') ?? null;
  const words = foodWords(rest.replace(sizePattern, ' ')).filter(word => !NOT_THE_ITEM.has(word) && !/^\d+$/.test(word) && !/^(?:one|two|three|four|five|six|seven|eight|nine|ten|twelve|half)$/.test(word));
  return { words: [...new Set(words)].sort().join(' '), size: size === 'kid' ? 'kids' : size, count: count ? Number(count) : null };
}

const menus = new Map<string, MenuItem[]>();
function menuOf(chain: BrandEntry) {
  const known = menus.get(chain.canonical);
  if (known) return known;
  const items = getCatalogFoods()
    .filter(food => food.brand && getNutritionSourceById(food.sourceId)?.sourceType === 'OFFICIAL_RESTAURANT' && queryNamesChain(food.brand, chain.canonical))
    .map(food => {
      const itself = readName(`${food.canonicalName} ${food.servingUnit}`, chain);
      // "4 mcnuggets" names the 4 piece order as surely as "4 piece mcnuggets" does.
      const names = [food.canonicalName, ...food.aliases].map(name => readName(name, chain))
        .map((name, i) => !name.count && itself.count && new RegExp(`(?:^|\\s)${itself.count}\\s`).test(i ? food.aliases[i - 1]! : food.canonicalName) ? { ...name, count: itself.count } : name);
      return { food, names, size: itself.size, count: itself.count };
    });
  menus.set(chain.canonical, items);
  return items;
}

function readPublished(text: string, chain: BrandEntry): ParsedFoodItem | null {
  const { amount, name } = readAmount(text);
  const said = readName(text, chain);
  if (!said.words || !(amount.quantity > 0)) return null;
  const named = menuOf(chain).filter(item => item.names.some(each => sameItem(each.words, said.words)));
  const sized = named.filter(item => !said.size || !item.size || item.size === said.size);
  if (!sized.length) return null;
  // With no size said, the item a bare name stands for is the chain's usual one, and the row says it is an estimate.
  const usual = sized.filter(item => item.names.some(each => sameItem(each.words, said.words) && !each.size && !each.count));
  // "6 mcnuggets" is the 6 piece order when the chain sells one.
  const counted = !said.count && amount.stated ? sized.filter(item => item.count === amount.quantity) : [];
  const best = sized.length === 1 ? sized : counted.length === 1 ? counted : usual.length === 1 ? usual : [];
  const item = best[0];
  if (!item || (said.size && !item.size && !readName(name, chain).size)) return null;
  // "9 pieces of popcorn chicken" is not one order of a row that gives no piece count.
  if (said.count && !item.count && !/^(?:piece|pieces|pc)$/i.test(item.food.servingUnit)) return null;
  // "10 mcnuggets" and "10 piece mcnuggets" are one 10 piece order. "6" of it is part of that order.
  const pieces = item.count ? said.count ?? (amount.stated && (amount.quantity > 1 || (/[a-rt-z]$/.test(name) && !/\borders?\b/.test(text))) ? amount.quantity : null) : null;
  const orders = pieces ? pieces / item.count! * (said.count && amount.stated && amount.quantity !== said.count ? amount.quantity : 1) : amount.quantity;
  // A row kept per piece ("12 count") scales by pieces, not by orders.
  const perPiece = /^(?:count|ct|pieces?|pcs?|nuggets?)$/i.test(item.food.servingUnit);
  const row = { ...scaleCatalogFood(item.food, perPiece ? orders * item.food.servingQuantity : orders), original_user_text: text, userTextSpan: text };
  const assumed = (item.size && !said.size && named.length > 1) || (said.size && !item.size) || (pieces && pieces % item.count!) || (item.count && !pieces && !amount.stated);
  return assumed ? { ...row, is_trusted: false, confidence_label: 'Estimated', notes: `${row.notes}. The size wasn't clear, so check it.` } : row;
}

/** The record may add only the kind of food: "classic roast beef" for the Classic Roast Beef Sandwich. */
function sameItem(record: string, said: string) {
  if (record === said) return true;
  const had = said.split(' ');
  const extra = record.split(' ').filter(word => !had.includes(word));
  return had.every(word => record.split(' ').includes(word)) && extra.length === 1 && /^(?:sandwich|soup|burger)$/.test(extra[0]!) && had.length > 1;
}

const chainRows = new Map<string, UsdaRow[]>();
/** USDA files a chain's food as "BURGER KING, Onion Rings". */
function measuredRows(chain: BrandEntry) {
  const known = chainRows.get(chain.canonical);
  if (known) return known;
  const rows = usdaRows().filter(row => /^(?:Mc)?[A-Z][A-Z'.\- ]{3,},/.test(row.n) && queryNamesChain(row.n.split(',')[0]!, chain.canonical));
  chainRows.set(chain.canonical, rows);
  return rows;
}

function readMeasured(text: string, chain: BrandEntry): ParsedFoodItem | null {
  const { amount } = readAmount(text);
  const said = readName(text, chain);
  if (!said.words || !(amount.quantity > 0)) return null;
  const rows = measuredRows(chain).filter(row => sameItem(readName(row.n, chain).words, said.words));
  if (rows.length !== 1) return null;
  const row = rows[0]!;
  const size = said.size;
  const one = usdaPortion(row, { ...amount, size, unit: size ? null : amount.quantity > 1 || said.count ? 'piece' : null, quantity: said.count ?? amount.quantity, stated: true })
    ?? wholeItem(row, amount.quantity);
  if (!one) return null;
  const item = usdaTableItem({ row, ...one, unit: queryNamesChain(one.unit, chain.canonical) ? 'order' : one.unit }, text, '');
  return { ...item, food_name: `${chain.canonical} ${item.food_name.split(', ').slice(1).join(', ')}`, userTextSpan: text, is_trusted: false, confidence_label: 'Estimated',
    notes: `${item.notes} USDA measured this menu item some years ago, so check the menu if it changed.` };
}

/** USDA's one portion of a menu item: "1 sandwich", "1 item 7.6 oz". Several portions are a question of size. */
function wholeItem(row: UsdaRow, quantity: number) {
  if (row.m.length !== 1 || !/^1 (?:item|sandwich|burger|wrap|burrito|taco|biscuit|serving)\b/.test(row.m[0]![0])) return null;
  const [portionText, grams] = row.m[0]!;
  return { grams: grams * quantity, quantity, unit: portionText.split(' ')[1]!, portionText, typicalAmount: false };
}

const separator = /\s*(?:[,;]|\s(?:and|&|\+|with|plus)\s)\s*/i;

/** The chain item someone named in a size its menu record doesn't cover: "a cup of Panera mac and cheese" when only the bowl is on file. */
export function sizeNotOnFile(message: string) {
  const chains = detectBrands(message).filter(brand => brand.kind === 'restaurant');
  if (chains.length !== 1) return null;
  const said = readName(message, chains[0]!);
  if (!said.size || !said.words) return null;
  const named = menuOf(chains[0]!).filter(item => item.names.some(name => name.words === said.words));
  return named.length && named.every(item => item.size && item.size !== said.size) ? { size: said.size, food: named[0]!.food } : null;
}

/** A name only one chain uses ("mcnuggets", "whopper") names the chain too. */
function chainByProduct(text: string) {
  const ordinary = everydayFoodWords();
  const chains = brandLexicon.filter(chain => chain.kind === 'restaurant' && menuOf(chain).some(item => {
    const said = readName(text, chain);
    return said.words.split(' ').some(word => word && !isFoodWord(word) && !ordinary.has(word)) && item.names.some(name => name.words === said.words);
  }));
  return chains.length === 1 ? chains[0]! : null;
}

/** Every item of a one-chain order, or null when any part isn't clearly one menu item. */
export function readSpokenOrder(message: string): ParsedFoodItem[] | null {
  const lower = message.toLowerCase().replace(/^(.+[a-z]),\s*(\d+|two|three|four|five|six) of (?:them|those|these)\b/, '$2 $1').replace(/^(?:i\s+)?(?:had|ate|got|ordered)\s+/, '').replace(/[.!]+$/, '').trim();
  const brands = detectBrands(lower).filter(brand => brand.kind === 'restaurant');
  if (brands.length > 1) return null;
  const chain = brands[0] ?? chainByProduct(lower);
  if (!chain) return null;
  // The "and" in "in and out burger" joins the chain's name, not two foods.
  const text = oneChainName(lower);
  const read = (part: string) => readPublished(part, chain) ?? readMeasured(part, chain);
  // "1 big mac and 2 big macs" is two orders; "broccoli soup, a cup" is one. "Mac and cheese" and "whopper with cheese" are one name.
  const whole = splitFoods(text, separator).slice(1).some(part => { const { amount, name } = readAmount(part.trim()); return amount.stated && name; }) ? null : read(text);
  if (whole) return [whole];
  // "Mac and cheese and an apple": the first "and" is inside the item's name.
  const items = splitFoods(text, separator).map(part => part.trim()).filter(Boolean).map(read);
  return items.length > 1 && items.every((item): item is ParsedFoodItem => item !== null) ? items : null;
}

/** True when two rows share a word of the item itself, chain names aside. */
export function sharesItemName(one: string, other: string) {
  const chains = detectBrands(other).filter(brand => brand.kind === 'restaurant');
  const words = (name: string) => chains.reduce((left, chain) => left.filter(word => !foodWords(chain.canonical).includes(word)), foodWords(name));
  const own = words(other);
  return words(one).some(word => own.some(each => each.includes(word) || word.includes(each)));
}
