import dishData from '@/data/usda-dishes.json';
import labelData from '@/data/package-labels.json';
import { pluralUnit } from '@/lib/food-amount';
import { getCatalogFoods, getNutritionSourceById } from '@/lib/nutrition/catalog';
import { foodWords, usdaRowById, type UsdaRow } from '@/lib/nutrition/usdaTable';

/**
 * Sourced numbers for an everyday amount, used where the app would otherwise log the AI's own
 * calorie guess: a package label ("10 ritz crackers") or a hand-checked USDA row ("crab rangoon 4").
 *
 * A row answers only when its name covers every word the person used. A leftover word ("mini",
 * "zero", "spicy", a brand) means another product, and the caller keeps its own estimate.
 * The result is always Estimated: the amount, and sometimes the exact variety, is assumed.
 */
export type SpokenServing = {
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber: number;
  sugar: number;
  sodium: number;
  grams: number | null;
  sourceName: string;
  sourceId: string;
  note: string;
};

export type SpokenServingInput = {
  name: string;
  brand?: string | null;
  quantity: number;
  unit?: string | null;
  modifiers?: string[] | null;
  modelGrams?: number | null;
};

type Nutrition = [number, number, number, number, number, number, number];
type Label = {
  id: string; label: string; count: number; unit: string; grams?: number; ml?: number; nutrition: Nutrition;
  names: string[]; also?: string[]; units?: string[]; anyFlavor?: boolean;
  packs?: Record<string, number>; holds?: Record<string, number>; source: string;
};
type PortionRef = string | [number, string];
type Dish = {
  fdc?: number;
  /** A government food table outside the US, for a dish USDA doesn't list. per100g is in USDA table order. */
  id?: string; row?: string; source?: string; url?: string; per100g?: Nutrition; measures?: Array<[string, number]>;
  names: string[]; also: string[]; portions: Record<string, PortionRef>; /** Answers only the amounts listed, never the parser's grams. */ portionsOnly?: boolean;
};

// "cookies" and "cookie" have to meet: foodWords reads the plural as "cooky".
const words = (text: string) => foodWords(text.replace(/\bwithout\b|\bw\/o\b/gi, 'no').replace(/(\d)\s*%/g, '$1 ')).map(word => word.replace(/ie$/, 'y'));

const MASS: Record<string, number> = { g: 1, gram: 1, kg: 1000, oz: 28.3495, ounce: 28.3495, lb: 453.592, pound: 453.592 };
const VOLUME: Record<string, number> = { ml: 1, milliliter: 1, l: 1000, liter: 1000, 'fl oz': 29.5735, 'fluid ounce': 29.5735, cup: 236.588, pint: 473.176 };
const COUNT = new Set(['', 'count', 'item', 'piece', 'pc', 'unit', 'whole', 'each', 'ea', 'one', 'sandwich']);
const SERVING = new Set(['serving', 'portion', 'order', 'bowl', 'plate', 'basket']);
const ORDINARY_SIZE = new Set(['regular', 'standard', 'normal', 'average', 'typical', 'medium']);
const SIZE = new Set([...ORDINARY_SIZE, 'small', 'large', 'extra', 'jumbo', 'big', 'huge', 'tiny', 'little', 'thin', 'thick', 'mini', 'miniature', 'fun', 'king', 'share', 'sharing', 'snack', 'family', 'party', 'personal', 'footlong', 'double', 'bite', 'sliver', 'size', 'sized']);
const FILLER = ['original', 'regular', 'brand', 'flavor', 'flavored', 'style', 'with', 'in', 'on', 'from'];
const FLAVOR = new Set(words('apple banana berry blackberry blueberry blue raspberry cherry black white chocolate vanilla cinnamon citrus coconut cranberry cream cookies creme caramel salted dragonfruit fruit fruity punch grape grapefruit green guava kiwi lemon lime lemonade mango melon mint mixed orange passion passionfruit peach pear pineapple plum pomegranate raspberry red strawberry tangerine tropical twist watermelon wild coffee honey ginger hibiscus arctic cosmic stardust glacier freeze cool ice kiss breezeberry hawaiian shaved'));
const DISH_SIZE = new Set(['small', 'large', 'extra', 'jumbo', 'big', 'huge', 'tiny', 'little', 'thin', 'thick', 'personal', 'footlong', 'sliver', 'bite', 'size', 'sized']);
// How a food was cooked changes its calories; an ordinary word like "sliced" does not.
const PREPARED = /\b(?:fried|breaded|battered|crispy|creamed|candied|glazed|sweetened|stuffed|smothered)\b/;

const setOf = (text: string) => new Set(words(text));

type Candidate<T> = { row: T; required: Set<string>; allowed: Set<string>; anyFlavor: boolean };

function candidates<T>(row: T, names: string[], also: string[], anyFlavor = false): Candidate<T>[] {
  return names.map(name => {
    const all = setOf(name);
    const required = new Set([...all].filter(word => !FILLER.includes(word)));
    return { row, required, allowed: new Set([...all, ...words(also.join(' ')), ...FILLER]), anyFlavor };
  });
}

let labelIndex: Candidate<Label>[] | null = null;
let dishIndex: Candidate<Dish>[] | null = null;

/** Labels the catalog already holds for exact names, reachable by the way people say them. */
function catalogLabels(): Candidate<Label>[] {
  const extra = labelData.catalogNames as Record<string, string[]>;
  return getCatalogFoods().filter(food => food.brand && food.servingGrams && (food.id.startsWith('snack_') || extra[food.id]))
    // This record's serving is one tiny pack, and the label table has the standard one.
    .filter(food => food.id !== 'snack_skittles_original')
    .flatMap(food => {
      const unit = food.servingUnit.replace(/s$/, '');
      const label: Label = {
        id: food.id, label: food.canonicalName, count: food.servingQuantity, unit, grams: food.servingGrams!,
        nutrition: [food.calories, food.protein, food.carbs, food.fat, food.fiber ?? 0, food.sugar ?? 0, food.sodium ?? 0],
        names: [], source: getNutritionSourceById(food.sourceId)?.citation ?? '',
      };
      // "Club Original" without "original" is just "club", which is also a sandwich and a soda.
      const names = [food.canonicalName, ...food.aliases, ...(extra[food.id] ?? [])].filter(name => name.toLowerCase() !== 'club original');
      return candidates(label, names, ['serving', 'piece'].includes(unit) ? [] : [unit]);
    });
}

function labels() {
  return labelIndex ??= [
    ...(labelData.labels as unknown as Label[]).flatMap(row => candidates(row, row.names, [...(row.also ?? []), ...(row.unit === 'serving' ? [] : [row.unit])], row.anyFlavor)),
    ...catalogLabels(),
  ];
}

function dishes() {
  return dishIndex ??= (dishData.dishes as unknown as Dish[]).flatMap(row => candidates(row, row.names, row.also));
}

/** Rows whose name covers all the person's words. The ones that name most of them come first. */
function covering<T>(index: Candidate<T>[], said: Set<string>): T[] {
  return index.filter(entry => [...entry.required].every(word => said.has(word))
    && [...said].every(word => entry.allowed.has(word) || (entry.anyFlavor && FLAVOR.has(word))))
    .sort((a, b) => b.required.size - a.required.size)
    .map(entry => entry.row);
}

type Said = { food: Set<string>; sizes: Set<string>; preparation: Set<string>; quantity: number; unit: string };

function readItem(input: SpokenServingInput): Said {
  const food = setOf(`${input.brand ?? ''} ${input.name}`);
  const sizes = new Set<string>();
  const preparation = new Set<string>();
  for (const modifier of input.modifiers ?? []) {
    const [type, text = ''] = modifier.split(':').map(part => part.trim());
    if (type === 'size' || type === 'portion') {
      for (const word of words(text)) { if (SIZE.has(word)) sizes.add(word); }
      const inches = text.match(/(\d+)[\s-]*(?:inch|in\b|")/i);
      if (inches) sizes.add(`${inches[1]} inch`);
    }
    if (type === 'preparation') for (const word of words(text)) preparation.add(word);
    if (type === 'add' || type === 'extra' || type === 'substitute' || type === 'light') for (const word of words(text)) food.add(word);
    if (type === 'remove') for (const word of ['no', ...words(text)]) food.add(word);
  }
  let unit = (input.unit ?? '').toLowerCase().trim();
  if (/^(?:fl\.? ?oz|fluid ounces?)$/.test(unit)) unit = 'fl oz';
  else {
    const kept: string[] = [];
    // "1 large pizza", "2 hot": a unit made of a size and the food itself is a plain count.
    for (const word of words(unit)) {
      if (SIZE.has(word)) sizes.add(word);
      else kept.push(word);
    }
    unit = kept.join(' ');
  }
  return { food, sizes, preparation, quantity: input.quantity, unit };
}

/**
 * "fries" with no amount arrives as 1 item. When the parser weighed that far above one fry (or far
 * below one whole pizza), the count is not of the row's piece, so the piece weight can't be used.
 */
function countIsNotThePiece(said: Said, pieceGrams: number, modelGrams?: number | null) {
  if (!modelGrams || !COUNT.has(said.unit)) return false;
  const ratio = modelGrams / (pieceGrams * said.quantity);
  return (said.quantity === 1 && ratio > 4) || ratio < 0.25;
}

const round = (value: number) => Math.round(value * 10) / 10;

function scaled(nutrition: Nutrition, factor: number) {
  const [calories, protein, carbs, fat, fiber, sugar, sodium] = nutrition;
  return {
    calories: Math.round(calories * factor), protein: round(protein * factor), carbs: round(carbs * factor), fat: round(fat * factor),
    fiber: round(fiber * factor), sugar: round(sugar * factor), sodium: Math.round(sodium * factor),
  };
}

/** How many label servings the amount is, or null when the label can't say. */
function labelServings(row: Label, said: Said): number | null {
  const { quantity, unit } = said;
  // "fun size" and "king size" are other packages, unless the label's own name says so.
  if ([...said.sizes].some(size => !ORDINARY_SIZE.has(size) && size !== 'size' && !said.food.has(size))) return null;
  if (row.packs?.[unit] && row.grams) return quantity * row.packs[unit] / row.grams;
  if (row.holds?.[unit]) return quantity * row.holds[unit] / row.count;
  if (unit === words(row.unit)[0] || row.units?.some(other => words(other)[0] === unit)) return quantity / row.count;
  if (row.grams && MASS[unit]) return quantity * MASS[unit] / row.grams;
  const volume = VOLUME[unit === 'oz' ? 'fl oz' : unit];
  if (row.ml && volume) return quantity * volume / row.ml;
  if (row.ml && /^(?:can|bottle)$/.test(unit) && /^(?:can|bottle)$/.test(row.unit)) return quantity / row.count;
  if (unit === 'serving' || unit === 'portion') return quantity;
  const counted = COUNT.has(unit) || words(unit).every(word => said.food.has(word));
  if (counted && !/^(?:serving|tbsp|cup)$/.test(row.unit)) return quantity / row.count;
  return counted && row.unit === 'cup' && row.units?.includes('container') ? quantity : null;
}

function labelServing(said: Said, modelGrams?: number | null): SpokenServing | null {
  const [row] = covering(labels(), said.food);
  const servings = row && labelServings(row, said);
  if (!row || !servings) return null;
  if (row.grams && countIsNotThePiece(said, row.grams * servings / said.quantity, modelGrams)) return null;
  const size = row.grams ? `${row.grams} g` : `${row.ml} ml`;
  return {
    ...scaled(row.nutrition, servings),
    grams: row.grams ? Math.round(row.grams * servings) : null,
    sourceName: `${row.label} package label`,
    sourceId: row.id,
    note: `From the ${row.label} label: ${row.count} ${row.count > 1 ? pluralUnit(row.unit) : row.unit} (${size}) is ${Math.round(row.nutrition[0])} calories. Source: ${row.source}`,
  };
}

function portionGrams(row: Pick<UsdaRow, 'm'>, ref: PortionRef) {
  const [times, text] = Array.isArray(ref) ? ref : [1, ref];
  const listed = row.m.find(([portion]) => portion === text);
  return listed ? { grams: listed[1] * times, text } : null;
}

function dishPortion(dish: Dish, row: Pick<UsdaRow, 'm'>, said: Said) {
  const { unit } = said;
  const weight = MASS[unit];
  const fluid = dish.portions['fl oz'];
  if (weight && !(fluid && unit === 'oz')) return { grams: weight, text: `1 ${unit}` };
  const key = fluid && unit === 'oz' ? 'fl oz' : unit;
  const pick = (name: string) => dish.portions[name] ? portionGrams(row, dish.portions[name]) : null;
  const asked = [...said.sizes].filter(size => size !== 'size' && size !== 'sized');
  const sized = asked.includes('extra') && asked.includes('large') ? 'extra large' : asked.find(size => dish.portions[size]);
  const counted = COUNT.has(key) || words(key).every(word => said.food.has(word));
  // USDA has no weight for a "tiny piece": leave that amount to the parser's grams.
  if (asked.some(size => !ORDINARY_SIZE.has(size)) && !sized && !(asked.every(size => size === 'large') && key === 'slice')) return null;
  if (sized && (counted || key === 'slice' || SERVING.has(key)) && !(key === 'slice' && dish.portions.slice && !/^(?:thin|thick)$/.test(sized))) return pick(sized);
  if (dish.portions[key]) return pick(key);
  if (key === 'piece') return pick('chunk') ?? pick('slice') ?? pick('each');
  if (counted) return pick('each');
  if (SERVING.has(key)) return pick('serving');
  if (fluid && VOLUME[key]) {
    const ounce = pick('fl oz');
    return ounce && { grams: ounce.grams * VOLUME[key] / VOLUME['fl oz'], text: ounce.text };
  }
  return null;
}

type DishRow = Pick<UsdaRow, 'n' | 'p' | 'm'> & { sourceName: string; sourceId: string; cite: string };

function dishRow(dish: Dish): DishRow | null {
  if (dish.per100g) {
    return { n: dish.row!, p: dish.per100g, m: dish.measures ?? [], sourceName: dish.source!, sourceId: dish.id!, cite: `${dish.source}: ${dish.row}. Source: ${dish.url}.` };
  }
  const row = dish.fdc ? usdaRowById(dish.fdc) : null;
  return row && { ...row, sourceName: 'USDA FoodData Central', sourceId: String(row.f), cite: `USDA FoodData Central FDC ${row.f}: ${row.n}.` };
}

function dishServing(said: Said, modelGrams?: number | null): SpokenServing | null {
  const choices = covering(dishes(), said.food).flatMap(dish => {
    const row = dishRow(dish);
    const portion = row && dishPortion(dish, row, said);
    return row ? [{ dish, row, portion: portion && !countIsNotThePiece(said, portion.grams, modelGrams) ? portion : null }] : [];
  });
  const choice = choices.find(({ portion }) => portion) ?? choices.find(({ dish }) => !dish.portionsOnly);
  if (!choice) return null;
  const { row, portion } = choice;
  const grams = portion ? portion.grams * said.quantity : modelGrams;
  if (!grams || !(grams > 0)) return null;
  const [calories, protein, fat, carbs, fiber, sugar, sodium] = row.p;
  const amount = portion ? `${row.sourceName.startsWith('USDA') ? 'USDA portion' : 'Portion'}: ${portion.text}, ${Math.round(grams)} g total.` : `About ${Math.round(grams)} g from your description.`;
  return {
    ...scaled([calories, protein, carbs, fat, fiber, sugar, sodium], grams / 100),
    grams: Math.round(grams),
    sourceName: row.sourceName,
    sourceId: row.sourceId,
    note: `Nutrients from ${row.cite} ${amount}`,
  };
}

export function spokenServing(input: SpokenServingInput): SpokenServing | null {
  if (!(input.quantity > 0) || !Number.isFinite(input.quantity)) return null;
  // USDA's usual omelet is two eggs, so a "3 egg omelet" is one and a half of them, not three omelets.
  const eggs = !/^(?:cups?|g|grams?|oz)$/.test(input.unit ?? '') && Number(`${input.quantity} ${input.name}`.match(/^(?:1 )?([1-6])[\s-]*eggs? omelet/i)?.[1] ?? 0);
  if (eggs) return spokenServing({ ...input, name: input.name.replace(/^(?:\d[\s-]*)?eggs?\s+/i, ''), quantity: eggs / 2, unit: 'serving', modelGrams: null });
  const said = readItem(input);
  const attempt = (food: Set<string>) => {
    const withFood = { ...said, food };
    const label = labelServing(withFood, input.modelGrams);
    if (label) return label;
    // Labels keep "mini" and "thin" as part of the product's name. For a dish they are a size.
    const isSize = (word: string) => DISH_SIZE.has(word) || ORDINARY_SIZE.has(word);
    const plain = new Set([...food].filter(word => !isSize(word)));
    return dishServing({ ...said, food: plain, sizes: new Set([...said.sizes, ...[...food].filter(isSize)]) }, input.modelGrams);
  };
  const cooked = attempt(new Set([...said.food, ...said.preparation]));
  if (cooked || !said.preparation.size || PREPARED.test([...said.preparation].join(' '))) return cooked;
  return attempt(said.food);
}
