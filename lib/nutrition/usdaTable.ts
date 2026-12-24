import table from '@/data/usda-table.json';
import spoken from '@/data/usda-spoken.json';
import { normalizeLeadingDecimalText, normalizeQuantityNotation } from './quantityText';

/**
 * The bundled USDA table: FNDDS (what Americans eat, with household portions) and SR Legacy,
 * built by scripts/build-usda-table.py from the official FoodData Central downloads.
 *
 * A spoken food name maps to a USDA row only by exact word match, never by nearest name.
 * Word order, plurals and articles don't matter. USDA's own default markers decide between
 * look-alikes: "Pear, raw" is "pear", "Egg, whole, cooked, NS as to cooking method" is "egg".
 * Two rows that still tie mean the name is ambiguous, and the table gives no answer.
 *
 * Portions come only from USDA's portion text ("1 medium", "1 cheeseburger", "1 scoop").
 * An amount USDA does not describe gets no answer either; it never becomes a guess.
 */

export type UsdaRow = {
  f: number;
  t: 'F' | 'S';
  n: string;
  p: [number, number, number, number, number, number, number];
  m: Array<[string, number]>;
};

export type UsdaTableMatch = {
  row: UsdaRow;
  /** USDA words the person left out, such as "raw" or "cooked". */
  unsaid?: string[];
  /** The same food in the other state ("raw" vs "cooked") has clearly different calories per gram. */
  stateMatters?: boolean;
  /** USDA's default row for this food, when it adds cooking fat and this match doesn't. */
  withFat?: UsdaRow;
  grams: number;
  quantity: number;
  unit: string;
  portionText: string;
  /** No amount was named, so USDA's typical amount was used. */
  typicalAmount: boolean;
};

const STOP = new Set(['a', 'an', 'the', 'of', 'some', 'nfs', 'ns', 'and', 'or', 'any', 'only']);
// A row can be named without these words. "cooked" white rice, "raw" pear, "whole" egg.
const DROPPABLE = ['raw', 'cooked', 'whole', 'plain', 'regular'];
const CATEGORY_HEADS = new Set(['fish', 'beef', 'pork', 'lamb', 'veal', 'potato', 'shellfish']);
const SIZES = new Set(['small', 'medium', 'large', 'extra', 'jumbo', 'mini', 'miniature', 'regular']);
const KEEP_S = new Set(['hummus', 'couscous', 'asparagus', 'molasses', 'swiss', 'grits', 'citrus', 'octopus', 'bus', 'gas', 'lentils', 'oats', 'chips', 'nuts']);
const NUMBER_WORDS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, half: 0.5,
};
const MASS: Record<string, number> = { g: 1, gram: 1, grams: 1, oz: 28.3495, ounce: 28.3495, ounces: 28.3495, lb: 453.592, lbs: 453.592, pound: 453.592, pounds: 453.592, kg: 1000 };
const VOLUME_ML: Record<string, number> = { ml: 1, milliliter: 1, milliliters: 1, l: 1000, liter: 1000, liters: 1000, 'fl oz': 29.5735 };
const SPOON: Record<string, string> = { tbsp: 'tablespoon', tablespoon: 'tablespoon', tablespoons: 'tablespoon', tsp: 'teaspoon', teaspoon: 'teaspoon', teaspoons: 'teaspoon', cup: 'cup', cups: 'cup', c: 'cup' };
const SPOON_TSP: Record<string, number> = { cup: 48, tablespoon: 3, teaspoon: 1 };
const SYNONYMS: Record<string, string> = { slice: 'piece', piece: 'piece', pc: 'piece', pcs: 'piece', link: 'link', patty: 'patty', strip: 'slice' };

export function singular(word: string) {
  if (KEEP_S.has(word) || word.length < 4) return word;
  // "Oatmeal cookies" and "2 brownies" found nothing because they were looked up as "cooky" and "browny".
  if (/^(?:cook|brown|smooth|p|hoag|vegg|pierog)ies$/.test(word)) return word.slice(0, -1);
  if (word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (/(?:ch|sh|ss|x|tomato|potato)es$/.test(word)) return word.slice(0, -2);
  if (word.endsWith('s') && !/(?:ss|us|is)$/.test(word)) return word.slice(0, -1);
  return word;
}

export function foodWords(text: string) {
  return text.toLowerCase()
    .replace(/[()]/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim().split(/\s+/)
    .filter(word => word && !STOP.has(word))
    .map(singular);
}

const bagKey = (words: Iterable<string>) => [...new Set(words)].sort().join(' ');

/** loose: reachable only by a second reading of the name (one side of "X or Y", or without its kind "Fish,"). */
type Entry = { row: UsdaRow; dropped: number; marked: boolean; words: string[]; loose?: boolean };
let index: Map<string, Entry[]> | null = null;
let rows: UsdaRow[] = (table as unknown as { foods: UsdaRow[] }).foods;

function isDefaultRow(description: string) {
  return /(?:^|,\s*)(?:nfs|ns as to [^,]+)(?:,|$)/i.test(description);
}

function subsets<T>(items: T[]): T[][] {
  return items.reduce<T[][]>((all, item) => all.concat(all.map(set => [...set, item])), [[]]);
}

function buildIndex() {
  const built = new Map<string, Entry[]>();
  const fnddsKeys = new Set<string>();
  for (const row of rows) {
    // "NS as to cooking method" is USDA saying "the default"; its words are not part of the name.
    // Brand words in parentheses ("Cheeseburger (McDonalds)") stay part of the row's name.
    const full = row.n.replace(/,\s*ns as to [^,]+/gi, '').replace(/[()]/g, ' ');
    // "Chicken tenders or strips", "Fish, salmon, baked or broiled": FNDDS lists two names for one
    // food. Each one alone names the row too, one tier behind the row's full name.
    for (const [variant, description] of [full, ...orReadings(full)].entries()) {
    const words = foodWords(description);
    if (!words.length) continue;
    const marked = isDefaultRow(row.n);
    // SR Legacy is ingredient data ("Chicken, broilers or fryers, breast, raw"): exact names only.
    // "no added fat" and "fat added" drop as one phrase, so both sit beside USDA's "NS as to fat" row
    // and the calorie check below sees the difference added fat makes.
    const parts = row.n.toLowerCase().split(/,\s*/);
    const groups: string[][] = row.t === 'F' ? [
      ...DROPPABLE.filter(word => words.includes(word)).map(word => [word]),
      ...parts.filter(part => /^(?:no added fat|fat added|fat not added)$/.test(part)).map(part => foodWords(part)),
      // FNDDS files a food under its kind ("Fish, salmon", "Beef, steak, sirloin", "Potato, french fries"); people name the food.
      ...(parts.length > 1 && CATEGORY_HEADS.has(parts[0]!) ? [[parts[0]!]] : []),
    ] : [];
    for (const dropGroups of subsets(groups)) {
      const drop = dropGroups.flat();
      const key = bagKey(words.filter(word => !drop.includes(word)));
      if (!key) continue;
      if (row.t === 'S' && fnddsKeys.has(key)) continue;
      if (row.t === 'F') fnddsKeys.add(key);
      const list = built.get(key) ?? [];
      const loose = variant > 0 || dropGroups.some(group => group.length === 1 && group[0] === parts[0] && CATEGORY_HEADS.has(group[0]!));
      list.push({ row, dropped: dropGroups.length + (variant ? 1 : 0), marked, words: drop, loose });
      built.set(key, list);
    }
    }
  }
  return built;
}

/** Each single reading of "X or Y" in a FNDDS name (at most two such pairs). */
function orReadings(description: string): string[] {
  if (!/\bor\b/i.test(description)) return [];
  let readings = [description];
  for (let pass = 0; pass < 2; pass++) {
    const next = readings.flatMap(text => {
      const pair = text.match(/\b([a-z-]+) or ([a-z-]+)\b/i);
      if (!pair) return [text];
      return [text.replace(pair[0], pair[1]!), text.replace(pair[0], pair[2]!)];
    });
    readings = next;
  }
  return readings.filter(text => text !== description);
}

export const usdaRows = (): readonly UsdaRow[] => rows;
export const usdaRowById = (id: number) => rows.find(row => row.f === id) ?? null;

let nameWords: Set<string> | null = null;
/** Every word (singular) in USDA's food names, for telling a typo from a real food word. */
export function usdaNameWords(): ReadonlySet<string> {
  nameWords ??= new Set(rows.flatMap(row => foodWords(row.n)).filter(word => /^[a-z]+$/.test(word)));
  return nameWords;
}

const denied = new Set(spoken.deny.map(name => bagKey(foodWords(name))));
const askFor = new Map(Object.entries(spoken.ask as Record<string, Record<string, number>>).map(([name, labels]) =>
  [bagKey(foodWords(name)), Object.entries(labels).map(([label, id]) => ({ label, id }))] as const));
const askNames = new Map(Object.keys(spoken.ask).map(name => [bagKey(foodWords(name)), name]));
// An answer label ("Hot dog on a bun") names its row directly.
// Reviewed names for one row ("light tuna in water") work the same way.
const answerLabels = new Map([
  ...[...askFor.values()].flat().map(choice => [bagKey(foodWords(choice.label)), choice.id] as const),
  ...Object.entries((spoken as { names?: Record<string, number> }).names ?? {}).map(([name, id]) => [bagKey(foodWords(name)), id] as const),
]);

const plainTwins = spoken.plainTwins as Record<string, number>;

export type UsdaRowChoice = { row: UsdaRow; rivals: UsdaRow[]; /** USDA words the person left out ("raw", "cooked"). */ unsaid: string[]; /** USDA's default row, when it adds cooking fat and this answer doesn't. */ withFat?: UsdaRow };

/**
 * USDA's "Black beans, NFS" is beans cooked with fat, about 100 calories a cup more than the plain
 * beans beside it. Nobody said fat, so the plain row answers and the caller shows it as an estimate.
 * Null when fat makes little difference, or when USDA's plain rows don't agree with each other.
 */
function plainRow(row: UsdaRow): UsdaRow | null {
  if (row.t !== 'F') return null;
  // USDA's baked, broiled and default fish and shellfish are cooked with added fat. SR Legacy has the
  // same fish cooked dry; the portion weights stay with the FNDDS row, which lists fillets and cups.
  const dry = plainTwins[String(row.f)];
  const twin = dry && rows.find(other => other.f === dry);
  if (twin) return { ...twin, m: row.m };
  // "Broccoli, NS as to form, cooked" is the same default, with the plain row filed under "fresh".
  const form = row.n.match(/^(.*?),\s*ns as to form,\s*cooked$/i)?.[1]?.toLowerCase();
  if (form) {
    const fresh = rows.find(other => other.t === 'F' && other.n.toLowerCase() === `${form}, fresh, cooked, no added fat`);
    return fresh && row.p[0] > 1.15 * fresh.p[0] ? fresh : null;
  }
  const head = row.n.match(/^(.*?),\s*(?:nfs|ns as to fat)$/i)?.[1]?.toLowerCase();
  if (!head) return null;
  const plain = rows.filter(other => other.t === 'F' && other.n.toLowerCase().startsWith(`${head},`)
    && /,\s*no added fat$/i.test(other.n) && !/,\s*with\b/i.test(other.n));
  if (!plain.length) return null;
  const calories = plain.map(other => other.p[0]);
  if (Math.max(...calories) > 1.25 * Math.min(...calories)) return null;
  return row.p[0] > 1.15 * Math.max(...calories) ? plain[0]! : null;
}

// A reviewed name ("scrambled eggs") already points at the row people mean by it.
export function withoutUnsaidFat(name: string, choice: UsdaRowChoice | null): UsdaRowChoice | null {
  const plain = choice && !isReviewedUsdaName(name) && plainRow(choice.row);
  if (!plain) return choice;
  // For cod or catfish USDA's default is breaded and fried. "With oil or butter" means the baked row.
  const baked = rows.find(row => row.n === choice.row.n.replace(/, NFS$/, ', baked or broiled'));
  return { ...choice, row: plain, withFat: baked ?? choice.row };
}

/**
 * The USDA row this spoken name means. rivals are other rows the same words could mean; when
 * there are any, the caller compares them at the person's amount before trusting the row.
 * Null when no row, or no single row, fits.
 */
export function findUsdaRowChoice(name: string): UsdaRowChoice | null {
  return withoutUnsaidFat(name, readUsdaRowChoice(name));
}

function readUsdaRowChoice(name: string): UsdaRowChoice | null {
  index ??= buildIndex();
  const key = bagKey(foodWords(name));
  const answered = answerLabels.get(key);
  const answeredRow = answered ? rows.find(row => row.f === answered) : null;
  if (answeredRow) return { row: answeredRow, rivals: [], unsaid: [] };
  if (denied.has(key) || askFor.has(key)) return null;
  const all = index.get(key);
  if (!all?.length) return null;
  // A name that reads a row directly ("bacon") is not made doubtful by a looser reading of another ("Beef, bacon").
  const entries = all.some(entry => !entry.loose) ? all.filter(entry => !entry.loose) : all;
  const fewest = Math.min(...entries.map(entry => entry.dropped));
  const tier = entries.filter(entry => entry.dropped === fewest);
  const unique = (list: Entry[]) => [...new Map(list.map(entry => [entry.row.f, entry.row])).values()];
  if (unique(tier).length === 1) return { row: tier[0]!.row, rivals: fewest === 0 ? [] : unique(entries).filter(row => row.f !== tier[0]!.row.f), unsaid: tier[0]!.words };
  const marked = tier.filter(entry => entry.marked);
  if (unique(marked).length !== 1) return null;
  return { row: marked[0]!.row, rivals: unique(entries).filter(row => row.f !== marked[0]!.row.f), unsaid: marked[0]!.words };
}

/** True when a reviewed decision in data/usda-spoken.json names this exact row ("light tuna in water"). */
export function isReviewedUsdaName(name: string) {
  return answerLabels.has(bagKey(foodWords(name)));
}

export function findUsdaRow(name: string): UsdaRow | null {
  return findUsdaRowChoice(name)?.row ?? null;
}

/** The reviewed answers for a name the person must pick once ("hot dog"), else []. */
export function usdaChoices(name: string): { label: string; row: UsdaRow; asked: string }[] {
  index ??= buildIndex();
  const choices = askFor.get(bagKey(foodWords(name))) ?? [];
  return choices.flatMap(choice => {
    const row = rows.find(candidate => candidate.f === choice.id);
    return row ? [{ label: choice.label, row, asked: askNames.get(bagKey(foodWords(name))) ?? name }] : [];
  });
}

const CONTAINER_WORDS = new Set(['can', 'bottle', 'jar', 'carton', 'box', 'bag', 'packet', 'pouch', 'cup', 'glass', 'mug', 'container', 'package', 'pack']);
export type Portion = { amount: number; words: Set<string>; marked: boolean; grams: number; text: string; alts: Set<string> };

function parseAmount(text: string) {
  const match = text.match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?)\s+/);
  if (!match) return null;
  const amount = match[1]!.split(/\s+/).reduce((sum, part) => {
    const [top, bottom] = part.split('/');
    return sum + (bottom ? Number(top) / Number(bottom) : Number(top));
  }, 0);
  return amount > 0 ? { amount, rest: text.slice(match[0].length) } : null;
}

/**
 * FNDDS rounds some household measures (every berry is 150 g a cup). Where SR Legacy weighed the same
 * food and differs by a tenth or more, or for oils, its weight is used.
 */
const measures = spoken.measures as Record<string, Record<string, number>>;

export function portionsOf(row: UsdaRow): Portion[] {
  const portions: Portion[] = [];
  const measured = measures[String(row.f)];
  for (const [text, listed] of row.m) {
    const grams = measured?.[text] ?? listed;
    const parsed = parseAmount(text.toLowerCase());
    if (!parsed) continue;
    const rest = parsed.rest.replace(/\([^)]*\)/g, ' ');
    const marked = /\bnfs\b|\bns as to\b/.test(rest);
    const words = new Set(rest.replace(/\bns as to \w+\b/g, ' ').split(/[^a-z]+/).filter(word => word && !STOP.has(word)).map(singular)
      .map(word => SYNONYMS[word] ?? word));
    // "1 can or bottle (12 fl oz)": "can" and "bottle" name the same portion, so neither qualifies the other.
    // Only containers count: "cocktail or miniature link" and "mashed or pureed" are a size and a preparation.
    const alts = new Set([...rest.matchAll(/\b([a-z]+) or ([a-z]+)\b/g)]
      .filter(([, left, right]) => CONTAINER_WORDS.has(singular(left!)) && CONTAINER_WORDS.has(singular(right!)))
      .flatMap(([, left, right]) => [left!, right!])
      .map(singular).map(word => SYNONYMS[word] ?? word));
    portions.push({ amount: parsed.amount, words, marked, grams: grams / parsed.amount, text, alts });
  }
  return portions;
}

const typicalGrams = (row: UsdaRow) => row.m.find(([text]) => /^quantity not specified$/i.test(text))?.[1] ?? null;

// Words a portion may carry without changing what the unit means ("1 cup, cooked", "1 piece, NFS").
const NEUTRAL = new Set(['cooked', 'nfs', 'medium', 'regular', 'size', 'any', 'whole', 'fluid']);

function pickPortion(candidates: Portion[], size: string | null, typical: number | null = null): Portion | null {
  if (!candidates.length) return null;
  const extra = (portion: Portion, unit: Set<string>) => [...portion.words].filter(word => !unit.has(word) && !NEUTRAL.has(word) && !portion.alts.has(word) && word !== size).length;
  const scored = candidates.map(portion => ({
    portion,
    score: (size && portion.words.has(size) ? 0 : size ? 100 : 0)
      + extra(portion, new Set()) * 10
      - (portion.marked ? 1 : 0)
      - (portion.words.has('medium') || portion.words.has('regular') ? 1 : 0),
  })).sort((left, right) => left.score - right.score);
  const best = scored[0]!;
  if (size && !best.portion.words.has(size)) return null;
  const tied = scored.filter(candidate => candidate.score === best.score);
  if (tied.every(candidate => Math.abs(candidate.portion.grams - best.portion.grams) < 0.5)) return best.portion;
  // "a bottle of beer" fits 12, 16 and 40 fl oz bottles: USDA's own typical amount says which one people mean.
  const usual = typical ? tied.filter(candidate => candidate.portion.amount === 1 && Math.abs(candidate.portion.grams - typical) < 0.5) : [];
  return usual.length === 1 ? usual[0]!.portion : null;
}

export type UsdaAmount = { quantity: number; unit: string | null; size: string | null; stated: boolean; name?: string };

/** Grams for an amount, read only from USDA's own portions. */
export function usdaPortion(row: UsdaRow, amount: UsdaAmount): Omit<UsdaTableMatch, 'row'> | null {
  const { quantity, size } = amount;
  const unit = amount.unit?.toLowerCase().trim() || null;
  const portions = portionsOf(row);
  const done = (grams: number, label: string, text: string, typicalAmount = false) =>
    grams > 0 && Number.isFinite(grams) ? { grams: grams * quantity, quantity, unit: label, portionText: text, typicalAmount } : null;

  // "8 oz milk" means fluid ounces when USDA measures the food by the fluid ounce.
  const fluidOunce = portions.find(portion => portion.words.has('fl') && portion.words.has('oz') && portion.amount === 1);
  if (unit && /^(?:oz|ounces?)$/.test(unit) && fluidOunce) return done(fluidOunce.grams, 'fl oz', fluidOunce.text);
  if (unit && MASS[unit]) return done(MASS[unit]!, unit === 'grams' || unit === 'gram' ? 'g' : unit, `${unit} (weighed)`);
  if (unit && VOLUME_ML[unit]) {
    const fluid = portions.find(portion => portion.words.has('fl') && portion.words.has('oz'));
    const cup = portions.find(portion => portion.words.has('cup') && [...portion.words].every(word => word === 'cup' || NEUTRAL.has(word)));
    if (fluid) return done(fluid.grams / 29.5735 * VOLUME_ML[unit]!, unit, fluid.text);
    if (cup) return done(cup.grams / 236.588 * VOLUME_ML[unit]!, unit, cup.text);
    return null;
  }
  // "1 serving" names no amount: USDA's typical amount is the serving.
  if (unit && /^(?:servings?|portions?)$/.test(unit)) {
    const grams = typicalGrams(row);
    return grams ? done(grams, 'serving', 'Quantity not specified', true) : null;
  }
  if (unit && SPOON[unit]) {
    const wanted = SPOON[unit]!;
    const direct = pickPortion(portions.filter(portion => portion.words.has(wanted)), size);
    if (direct) return done(direct.grams, wanted === 'tablespoon' ? 'tbsp' : wanted === 'teaspoon' ? 'tsp' : 'cup', direct.text);
    for (const other of Object.keys(SPOON_TSP)) {
      if (other === wanted) continue;
      const measured = pickPortion(portions.filter(portion => portion.words.has(other)), size);
      if (measured) return done(measured.grams / SPOON_TSP[other]! * SPOON_TSP[wanted]!, wanted === 'tablespoon' ? 'tbsp' : wanted === 'teaspoon' ? 'tsp' : 'cup', measured.text);
    }
    return null;
  }
  if (unit && !SIZES.has(unit)) {
    const word = SYNONYMS[singular(unit)] ?? singular(unit);
    // "A chocolate chip cookie" was read as "1 chocolate" and took one brand's cookie. The word is part of the name.
    if (!new RegExp(`^(?:${UNIT_WORDS})$`).test(unit) && row.n.includes(',') && foodWords(row.n.slice(row.n.indexOf(','))).includes(word)) return usdaPortion(row, { ...amount, unit: null, stated: true });
    // "1 bagel" was USDA's "1 Bagel Thin", 121 calories. The food's own name as the unit is a plain count of it.
    const whole = foodWords(row.n.split(',')[0] ?? '').at(-1) === word ? usdaPortion(row, { ...amount, unit: null, stated: true }) : null;
    if (whole) return { ...whole, unit: singular(unit) };
    // "Ice cream" isn't USDA's "1 medium ice cream cup", 530 calories. With no amount said, it's the typical one.
    const typical = word === 'cream' && quantity === 1 && !size ? typicalGrams(row) : null;
    if (typical) return done(typical, 'serving', 'Quantity not specified');
    const portion = pickPortion(portions.filter(candidate => candidate.words.has(word)), size, typicalGrams(row));
    if (portion) return done(portion.grams, singular(unit), portion.text);
    // "1 burger" of a cheeseburger, "2 dogs" of hot dogs: the unit is the food itself.
    const head = foodWords(row.n.split(',')[0] ?? '');
    // A piece of a food USDA only counts whole ("1 piece" of corn dog) is one of it.
    if (word !== 'piece' && !head.some(part => part.endsWith(word))) return null;
    const each = usdaPortion(row, { ...amount, unit: null, stated: true });
    return each && { ...each, unit: singular(unit) };
  }
  const spokenSize = size ?? (unit && SIZES.has(unit) ? unit : null);
  if (spokenSize) {
    const portion = pickPortion(portions.filter(candidate => candidate.words.has(spokenSize) && !candidate.words.has('cup')), spokenSize);
    if (portion) return done(portion.grams, spokenSize, portion.text);
    // USDA's one-per-food portion ("1 fruit") is its medium; a small or large one has no answer.
    if (spokenSize !== 'medium' && spokenSize !== 'regular') return null;
    if (portions.some(candidate => ['small', 'large', 'extra'].some(other => candidate.words.has(other)))) return null;
    return usdaPortion(row, { ...amount, unit: null, size: null, stated: true });
  }
  if (!amount.stated) {
    const grams = typicalGrams(row);
    return grams ? done(grams, 'serving', 'Quantity not specified', true) : null;
  }
  // "2 hot dogs", "an orange": one of the food itself, as USDA counts it.
  // Mashed potatoes are eaten by the scoop, not as "1 potato".
  if (/\bmashed\b/i.test(row.n)) return null;
  const head = foodWords(row.n.split(',')[0] ?? '');
  const each = portions.filter(portion => {
    const words = [...portion.words].filter(word => !NEUTRAL.has(word) || word === 'medium' || word === 'regular');
    if (!words.length) return false;
    return words.every(word => head.includes(word) || word === 'fruit' || word === 'sandwich' && head.includes('burger') || word === 'medium' || word === 'regular' || word === 'small' && portion.words.has('regular'));
  });
  const portion = pickPortion(each, null);
  if (!portion) return null;
  // A "medium" default only stands when USDA's small and large are close; otherwise size is the question.
  // Cookies are counted, so "2 oatmeal cookies" is two medium ones, shown as an estimate, not 0 calories.
  if (portion.words.has('medium') && !head.includes('cookie')) {
    const sized = (size: string) => portions.find(candidate => candidate.words.has(size) && !candidate.words.has('extra') && candidate.words.size <= 2)?.grams;
    const small = sized('small');
    const large = sized('large');
    if (small && large && large > 1.6 * small) return null;
  }
  // "2 scrambled eggs" counts eggs: USDA's "1 egg" names the unit when the person said that word.
  const spoken = amount.name ? foodWords(amount.name) : head;
  const counted = [...portion.words].filter(word => !NEUTRAL.has(word));
  // A database name ("Egg, whole, raw") counts eggs too, never "2 egg whole raw".
  const indexed = Boolean(amount.name?.includes(','));
  const countUnit = counted.length === 1 && spoken.length > 1 && (indexed ? spoken.includes(counted[0]!) : spoken.at(-1) === counted[0])
    ? counted[0]! : !indexed && (head.length === 1 && spoken.at(-1) === head[0] || spoken.at(-1) === 'burger') ? spoken.at(-1)! : (indexed ? foodWords(amount.name!.split(',')[0]!) : spoken).join(' ');
  return done(portion.grams, countUnit, portion.text);
}

const UNIT_WORDS = 'servings?|portions?|cups?|c|tbsp|tablespoons?|tsp|teaspoons?|oz|ounces?|fl oz|g|grams?|lbs?|pounds?|kg|ml|milliliters?|l|liters?|slices?|pieces?|pcs?|scoops?|links?|patt(?:y|ies)|strips?|cans?|bottles?|bars?|cones?|sticks?|nuggets?';

/** Count, unit and size from lookup text such as "2 hot dogs", "1 scoop vanilla ice cream". */
export function readAmount(text: string): { amount: UsdaAmount; name: string } {
  let rest = normalizeQuantityNotation(normalizeLeadingDecimalText(text.toLowerCase()))
    .replace(new RegExp(`(\\d)(${UNIT_WORDS})\\b`, 'g'), '$1 $2').trim();
  let quantity = 1;
  let stated = false;
  const number = rest.match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|half)\b\s*/);
  if (number) {
    const word = number[1]!;
    quantity = NUMBER_WORDS[word] ?? (parseAmount(`${word} x`)?.amount ?? Number.NaN);
    stated = true;
    rest = rest.slice(number[0].length).replace(/^(?:an?|the)\s+/, '');
  }
  let size: string | null = null;
  const sized = rest.match(/^(extra large|small|medium|large|jumbo|regular)\s+/);
  if (sized) { size = sized[1] === 'extra large' ? 'extra' : sized[1]!; rest = rest.slice(sized[0].length); }
  let unit: string | null = null;
  const united = rest.match(new RegExp(`^(${UNIT_WORDS})\\b\\s*(?:of\\s+)?`));
  if (united) { unit = united[1]!; rest = rest.slice(united[0].length); }
  // "2 egg eggs", "1 taco tacos": the food named as its own unit, as the parser writes counts.
  const counted = !unit && rest.match(/^([a-z]+)\s+(.+)$/);
  if (counted && foodWords(counted[2]!).some(word => word.endsWith(singular(counted[1]!)))) { unit = counted[1]!; rest = counted[2]!; }
  if (!size) {
    const late = rest.match(/^(small|medium|large|jumbo)\s+/);
    if (late) { size = late[1]!; rest = rest.slice(late[0].length); }
  }
  return { amount: { quantity, unit, size, stated }, name: rest.trim() };
}

/** The USDA row and grams for a lookup text, or null when the table can't say for sure. */
export function matchUsdaTable(text: string, amountText = text): UsdaTableMatch | null {
  const { name } = readAmount(text);
  const { amount, name: amountName } = readAmount(amountText);
  if (!name) return null;
  // An unparsed amount or qualifier must not become a typical serving of a simpler food.
  // The provider can pass a normalized identity separately, but the raw request still constrains it.
  if (!Number.isFinite(amount.quantity) || amount.quantity <= 0) return null;
  if (amountName && bagKey(foodWords(amountName)) !== bagKey(foodWords(name))) return null;
  // "tacos" with no number: how many is the question, not USDA's typical one.
  const last = name.trim().split(/\s+/).at(-1) ?? '';
  if (!amount.stated && !amount.unit && singular(last) !== last && !KEEP_S.has(last)) return null;
  const choice = findUsdaRowChoice(name);
  if (!choice) return null;
  const portion = usdaPortion(choice.row, { ...amount, name });
  if (!portion) return null;
  // The words also fit other rows ("spinach": raw or cooked). Trust USDA's default only when
  // every reading gives about the same calories for this amount; otherwise it's a question.
  const calories = (row: UsdaRow, grams: number) => row.p[0] * grams / 100;
  const mine = calories(choice.row, portion.grams);
  for (const rival of choice.rivals) {
    const theirs = usdaPortion(rival, amount);
    if (!theirs) continue;
    const other = calories(rival, theirs.grams);
    if (Math.max(mine, other) > 1.15 * Math.min(mine, other) + 10) return null;
  }
  const state = choice.unsaid.find(word => word === 'raw' || word === 'cooked');
  const opposite = state === 'raw' ? 'cooked' : 'raw';
  const stateMatters = Boolean(state) && choice.rivals.some(rival => foodWords(rival.n).includes(opposite)
    && Math.max(rival.p[0], choice.row.p[0]) > 1.25 * Math.min(rival.p[0], choice.row.p[0]));
  return { row: choice.row, unsaid: choice.unsaid, withFat: choice.withFat, stateMatters, ...portion };
}

export function setUsdaTableForTests(next: UsdaRow[] | null) {
  rows = next ?? (table as unknown as { foods: UsdaRow[] }).foods;
  index = null;
  nameWords = null;
}
