import { detectBrands } from '@/lib/nutrition/trust/brandLexicon';
import { findUsdaRowChoice, foodWords, portionsOf, readAmount, usdaPortion, usdaRows, withoutUnsaidFat, type Portion, type UsdaAmount, type UsdaRow, type UsdaTableMatch } from '@/lib/nutrition/usdaTable';

/**
 * A second, looser reading of a food name against the USDA table, for when no exact name fits and no
 * model is there to ask. People leave out the kind USDA files a food under ("swiss" for "Cheese,
 * Swiss", "saltines" for "Crackers, saltine") and use their own word for a detail ("no frosting" for
 * "without icing"). Every word the person said must be in the row. When the closest rows disagree
 * about the calories the name is ambiguous, and there is no answer. Callers mark the row Estimated.
 */

const SAME_WORD: Record<string, string> = {
  frosting: 'icing', toasted: 'toast', homemade: 'home', veggie: 'vegetable', leave: 'leaf', nuts: 'nut',
};
const canonical = (word: string) => SAME_WORD[word] ?? word;
/** The words of a name. "No bun" becomes one word, so a row without a bun never answers for a bun. */
const nameWords = (text: string) => foodWords(text.replace(/\b(low|non|full)[- ]?fat\b/gi, '$1 fat').replace(/\bpercent\b/gi, ' ')
  .replace(/\b(?:no|without)\s+([a-z]+)/gi, (_, word: string) => `no0${canonical(foodWords(word)[0] ?? word)}`)).map(canonical);

/** Said about any food without choosing a different USDA row. */
const PREPARATION = new Set(['steamed', 'fresh', 'home', 'mini', 'hot', 'warm', 'cold', 'leftover', 'dry', 'cooked', 'canned']);
/** Cooked without added fat or water: USDA's plain cooked row still fits. "Fried" is not here, because frying adds calories. */
const DRY_HEAT = new Set(['grilled', 'baked', 'roasted', 'broiled', 'smoked', 'seared']);
/** Words that say how a food was made. On their own ("grilled") they name no food. */
const HOW_MADE = new Set([...DRY_HEAT, ...PREPARATION, 'fried', 'poached', 'sauteed', 'scrambled', 'chopped', 'sliced', 'diced', 'minced', 'crispy', 'homemade', 'frozen']);
/** Extra USDA words that don't change which food it is. */
const NEUTRAL = new Set(['raw', 'cooked', 'plain', 'regular', 'filled', 'fresh', 'white', 'meat', 'fat', 'lean', 'separable', 'drained', 'solid', 'boiled', 'no', 'added', 'salt', 'from', 'dried', 'made', 'as', 'to', 'canned']);
/** "Celery juice" is not celery: a row about one of these is only an answer when the person said the word. */
const OTHER_FOOD = new Set(['juice', 'pie', 'mix', 'sauce', 'soup', 'salad', 'sandwich', 'cake', 'bread', 'bar', 'drink', 'powder', 'dip', 'dressing', 'flavored',
  'roll', 'dessert', 'candy', 'baby', 'infant', 'syrup', 'butter', 'oil', 'flour', 'replacement', 'substitute', 'nonalcoholic', 'topping', 'gravy', 'casserole', 'spread', 'rice', 'cookie', 'wrap', 'burger', 'pizza', 'taco', 'burrito', 'omelet', 'stew', 'yogurt', 'milk', 'cereal', 'pudding', 'muffin', 'chip', 'steak', 'wine', 'leaf', 'reduced', 'imitation', 'diet', 'sprouted', 'condensed', 'unprepared']);

const MEATS = new Set(['beef', 'chicken', 'pork', 'turkey', 'lamb']);
/** Cuts people name without "steak". */
const CUTS = /^(?:(?:grilled|cooked) )?(ribeye|rib eye|sirloin|filet mignon|flank|skirt|t-bone|porterhouse|new york strip)$/;

type Indexed = { row: UsdaRow; words: Set<string>; head: Set<string> };
let indexed: { source: readonly UsdaRow[]; byWord: Map<string, Indexed[]> } | null = null;

function rowsWith(word: string) {
  const source = usdaRows();
  if (indexed?.source !== source) {
    const byWord = new Map<string, Indexed[]>();
    for (const row of source) {
      const name = row.n.replace(/\(includes[^)]*\)|\bNFS\b|,\s*NS as to [^,]+/gi, '');
      const entry = { row, words: new Set(nameWords(name)), head: new Set(name.includes(',') ? nameWords(name.split(',')[0]!) : []) };
      for (const each of entry.words) byWord.set(each, [...(byWord.get(each) ?? []), entry]);
    }
    indexed = { source, byWord };
  }
  return indexed.byWord.get(word) ?? [];
}

/** How far the row's name goes past what was said, or null when it names something else. */
function distance(entry: Indexed, said: Set<string>) {
  let total = 0;
  for (const word of entry.words) {
    if (said.has(word) || /^\d+$/.test(word)) continue;
    // The kind a food is filed under ("Cookie, brownie") is not a different food.
    if (/^(?:baby|infant|toddler)$/.test(word)) return null;
    if (entry.head.has(word)) total += 0.5;
    // "Part skim ricotta" is filed as "Cheese, ricotta, part skim milk".
    else if (word === 'milk' && (entry.head.has('cheese') || entry.head.has('yogurt'))) total += 0.5;
    else if (OTHER_FOOD.has(word)) return null;
    else total += NEUTRAL.has(word) || word.startsWith('no0') ? 0.5 : 1;
  }
  return total;
}

const SPREAD = 1.25;

/** A menu item's row ("Hamburger (Burger King)") answers only for that restaurant. */
const isBranded = (row: UsdaRow) => /\b[A-Z]{4,}\b/.test(row.n) || detectBrands(row.n).length > 0;

const namesFood = (word: string) => !(HOW_MADE.has(word) || NEUTRAL.has(word));
/** False for "grilled" or "cooked, plain", which describe a food without naming one. */
export const namesAFood = (text: string) => nameWords(text).some(namesFood);

type Found = { row: UsdaRow; /** The person didn't say raw or cooked, and it matters. */ assumedRaw?: boolean; withFat?: UsdaRow };

/** 100 g of dry pasta has over twice the calories of cooked, so a state that was said has to be the row's. */
function stateFits(row: UsdaRow, said: Set<string>) {
  const uncooked = /\b(?:raw|dry|uncooked|unprepared)\b/i.test(row.n) && !/\bcooked\b/i.test(row.n);
  if (said.has('raw') || said.has('uncooked')) return uncooked;
  // Boxed cereal is always dry. Pasta and rice without a state are filed as eaten, so cooked.
  if (said.has('dry')) return uncooked || (!/\b(?:cooked|prepared|boiled)\b/i.test(row.n) && (row.t === 'S' || /^cereal\b/i.test(row.n)));
  return !said.has('cooked') || !uncooked;
}

const isRaw = (row: UsdaRow) => /, raw$/.test(row.n);

function findRow(said: Set<string>): Found | null {
  // "Cooked, meat only" describes a food; it doesn't name one.
  if (![...said].some(namesFood)) return null;
  const plain = [...said].filter(word => !PREPARATION.has(word));
  // USDA files "vegetable lo mein" as "Lo mein, meatless".
  const meatless = plain.includes('vegetable') && plain.length > 1 ? plain.map(word => (word === 'vegetable' ? 'meatless' : word)) : [];
  // USDA files "pho with beef" as "Soup, pho, with meat".
  const anyMeat = plain.length > 1 && plain.some(word => MEATS.has(word)) ? plain.map(word => (MEATS.has(word) ? 'meat' : word)) : [];
  const attempts = [said, new Set(plain), new Set(meatless), new Set(anyMeat)].filter(set => set.size);
  const plainCooked = new Set(plain.filter(word => !DRY_HEAT.has(word)));
  // FNDDS is food as people eat it. SR Legacy is ingredient data, so it answers only when FNDDS doesn't.
  for (const [words, dataset] of [...[...attempts, ...(plainCooked.size < plain.length ? [plainCooked] : [])].map(set => [set, 'F'] as const), ...attempts.map(set => [set, 'S'] as const)]) {
    const [first] = words;
    // Reviewed and exact names ("mac and cheese") hold once the preparation words are set aside.
    const exact = findUsdaRowChoice([...words].join(' '));
    if (exact && !exact.rivals.length && stateFits(exact.row, said) && !(words === plainCooked && isRaw(exact.row))) return { row: exact.row, withFat: exact.withFat };
    const pool = rowsWith(first!).filter(entry => entry.row.t === dataset && stateFits(entry.row, said) && [...words].every(word => entry.words.has(word)))
      .flatMap(entry => { const far = distance(entry, said); return far === null || far > 3 ? [] : [{ row: entry.row, far }]; })
      .filter(fit => !isBranded(fit.row) && !(words === plainCooked && isRaw(fit.row)));
    if (!pool.length) continue;
    // One word ("pizza") that only appears inside longer names is a kind of food, unless USDA has just one of it ("arepa").
    if (words.size === 1 && pool.every(fit => fit.far >= 1) && rowsWith(first!).filter(entry => entry.row.t === dataset).length > 1) return null;
    const nearest = Math.min(...pool.map(fit => fit.far));
    // When USDA only lists versions the person didn't pick ("Potato salad, made with ..."), those versions must agree too.
    const closest = pool.filter(fit => fit.far <= (nearest >= 1 ? nearest + 1 : nearest)).map(fit => fit.row).sort((a, b) => a.p[0] - b.p[0]);
    if (closest.at(-1)!.p[0] <= SPREAD * closest[0]!.p[0] + 5) {
      const row = closest[Math.floor((closest.length - 1) / 2)]!;
      // "Cooked salmon" says no more about oil than "salmon" does, so both get the same answer.
      return said.has('oil') || said.has('butter') ? { row } : withoutUnsaidFat([...said].join(' '), { row, rivals: [], unsaid: [] });
    }
    const raw = closest.filter(isRaw);
    return raw.length === 1 && closest.every(row => row === raw[0] || /, cooked/.test(row.n)) ? { row: raw[0]!, assumedRaw: true } : null;
  }
  return null;
}

/** USDA's words for one whole food of any kind: "1 item, any size", "1 drink", "1 piece". */
const ONE_OF_IT = new Set(['item', 'drink', 'piece', 'size', 'any', 'nfs', 'regular', 'medium', 'whole']);
const SIZE_WORDS = ['small', 'medium', 'large', 'extra', 'jumbo', 'regular'];

/** Grams from USDA's portions when the unit is part of the name ("lettuce leaves") or USDA counts it as "1 item". */
function loosePortion(row: UsdaRow, amount: UsdaAmount, name: string, part: string | null, counted: boolean): Omit<UsdaTableMatch, 'row'> | null {
  // "Broccoli" with no amount is not one piece of broccoli; "hot dog bun" is one bun.
  const itself = new Set(nameWords(row.n));
  const isWhole = (portion: Portion) => counted || !portion.words.has('piece') || itself.has('piece');
  const direct = !part || !amount.unit ? usdaPortion(row, { ...amount, unit: amount.unit ?? part, name }) : null;
  if (direct && !direct.typicalAmount && (counted || !/\bpiece\b/.test(direct.portionText))) return direct;
  const wanted = [amount.unit && canonical(amount.unit.replace(/s$/, '')), part].filter((word): word is string => Boolean(word));
  const about = (portion: Portion) => [...portion.words].map(canonical);
  let options = portionsOf(row).filter(isWhole).filter(portion => wanted.length
    ? wanted.every(word => about(portion).includes(word))
    : about(portion).every(word => itself.has(word) || ONE_OF_IT.has(word) || word === amount.size));
  const sized = options.filter(portion => amount.size && portion.words.has(amount.size));
  // USDA gives no leaf sizes, so "large lettuce leaf" is its one leaf. A food it does size needs the size.
  if (sized.length) options = sized;
  else if (options.some(portion => SIZE_WORDS.some(size => portion.words.has(size)))) return null;
  const extra = (portion: Portion) => about(portion).filter(word => !wanted.includes(word) && !itself.has(word) && !ONE_OF_IT.has(word)).length;
  if (!options.length && amount.unit && part) {
    const plain = usdaPortion(row, { ...amount, name });
    if (plain && !plain.typicalAmount) return plain;
  }
  const fewest = Math.min(...options.map(extra));
  const best = options.filter(portion => extra(portion) === fewest).sort((a, b) => a.grams - b.grams);
  if (!best.length || best.at(-1)!.grams > SPREAD * best[0]!.grams) return null;
  return { grams: best[0]!.grams * amount.quantity, quantity: amount.quantity, unit: amount.unit ?? part ?? foodWords(name.split(',')[0]!).at(-1) ?? 'serving', portionText: best[0]!.text, typicalAmount: false };
}

/** The loosely named row at the amount said, or null. */
export function matchUsdaLoosely(text: string): UsdaTableMatch | null {
  const counted = readAmount(text).amount.stated;
  const { amount, name: spoken } = readAmount(counted ? text : `1 ${text}`);
  const size = amount.size ?? spoken.match(/,?\s*\b(small|medium|large|regular)[- ]sized?$/)?.[1] ?? null;
  const name = spoken.replace(/,?\s*\b(?:small|medium|large|regular)[- ]sized?$/, '').replace(/,?\s*\b(?:meat|lean) only\b/, '');
  if (!name || !(amount.quantity > 0)) return null;
  const said = nameWords(CUTS.test(name) ? `${name} steak` : name);
  for (const part of [null, ...said]) {
    const words = new Set(said.filter(word => word !== part));
    const { row, assumedRaw, withFat }: Partial<Found> = (words.size ? findRow(words) : null) ?? {};
    if (!row || (part && !portionsOf(row).some(portion => [...portion.words].some(word => canonical(word) === part)))) continue;
    const portion = loosePortion(row, { ...amount, size }, name, part, counted);
    if (portion) return { row, ...portion, ...(withFat ? { withFat } : {}), ...(assumedRaw ? { unsaid: ['raw'], stateMatters: true } : {}) };
  }
  return null;
}
