import { expandFoodEmoji } from '@/lib/ai/messageAmounts';
import { normalizeQuantityNotation } from '@/lib/nutrition/quantityText';
import { detectBrands, type BrandEntry } from '@/lib/nutrition/trust/brandLexicon';
import { emptyIrItem, field, irVocabulary, type IrRoute, type MealIrItem } from '@/lib/nutrition/ir/mealIr';

/**
 * Reads what a meal message says for certain, before any AI: counts, amounts and units, fractions,
 * size words, whole-item intent, brands, fat levels, preparations and protein lines. Every field it
 * sets is `deterministic` and locked. Items are split only where the split can't be wrong.
 */
const numberWords: Record<string, number> = {
  a: 1, an: 1, one: 1, single: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, dozen: 12, 'a dozen': 12, 'half a dozen': 6, 'a couple': 2, 'a couple of': 2, couple: 2,
  'a few': 3, few: 3, 'a pair of': 2, pair: 2,
};

const units: Record<string, string> = {
  g: 'g', gram: 'g', grams: 'g', gm: 'g', kg: 'kg', kgs: 'kg', kilogram: 'kg', kilograms: 'kg',
  oz: 'oz', ounce: 'oz', ounces: 'oz', 'fl oz': 'fl oz', 'fluid ounce': 'fl oz', 'fluid ounces': 'fl oz', floz: 'fl oz',
  lb: 'lb', lbs: 'lb', pound: 'lb', pounds: 'lb', ml: 'ml', milliliter: 'ml', milliliters: 'ml', l: 'l', liter: 'l', liters: 'l', litre: 'l',
  cup: 'cup', cups: 'cup', tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp', tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp',
  slice: 'slice', slices: 'slice', piece: 'piece', pieces: 'piece', pc: 'piece', pcs: 'piece', scoop: 'scoop', scoops: 'scoop',
  packet: 'packet', packets: 'packet', pack: 'packet', can: 'can', cans: 'can', bottle: 'bottle', bottles: 'bottle',
  bar: 'bar', bars: 'bar', roll: 'roll', rolls: 'roll', strip: 'strip', strips: 'strip', handful: 'handful', handfuls: 'handful',
  plate: 'plate', plates: 'plate', bowl: 'bowl', bowls: 'bowl', glass: 'glass', glasses: 'glass', serving: 'serving', servings: 'serving',
  stick: 'stick', sticks: 'stick', link: 'link', links: 'link', patty: 'patty', patties: 'patty',
};

/** Units that are also the food's own name when they come last ("3 rolls" of sushi is a count of rolls). */
const countUnits = new Set(['slice', 'piece', 'scoop', 'packet', 'can', 'bottle', 'bar', 'roll', 'strip', 'stick', 'link', 'patty']);

const drinkWords = /\b(?:gatorade|powerade|soda|pop|coke|pepsi|sprite|milk|juice|water|coffee|tea|beer|shake|drink|smoothie|lemonade|latte|energy|kombucha|wine|cola|celsius|monster|red bull|bodyarmor|body armor|prime(?!\s+rib)|seltzer|claw|liquor|vodka|whiskey|rum|frappuccino|cappuccino|espresso|mocha|cold brew)\b/;

const preparations = [
  'air fried', 'deep fried', 'pan fried', 'stir fried', 'fried', 'grilled', 'baked', 'roasted', 'steamed', 'boiled', 'raw',
  'scrambled', 'poached', 'sauteed', 'broiled', 'smoked', 'oil popped', 'air popped', 'hard boiled', 'soft boiled', 'blackened', 'breaded',
];

const proteinLineBrands = new Set(['Fairlife', 'Core Power', 'Premier Protein', 'Muscle Milk', 'OWYN', 'Orgain', 'Iconic', 'Ensure', 'Boost', 'Pure Protein', 'Quest', 'Barebells', 'David', 'Built', 'think!']);

const quantityPattern = `(?:\\d+(?:\\.\\d+)?|${Object.keys(numberWords).sort((a, b) => b.length - a.length).join('|')})`;

function cleanText(message: string) {
  return normalizeQuantityNotation(expandFoodEmoji(message))
    .toLowerCase()
    .replace(/[’'`]/g, '')
    .replace(/&/g, ' and ')
    // Keep explicit second servings separate before punctuation is stripped.
    // The splitter requires another amount, so product names stay intact.
    .replace(/\+/g, ' plus ')
    .replace(/[^a-z0-9.,\s-]+/g, ' ')
    .replace(/(\d)\s*-\s*(?=[a-z])/g, '$1 ')
    // "1 and a half cups" -> "1.5 cups"; "a half cup" / "a quarter cup" -> "0.5 cup" / "0.25 cup".
    .replace(/\b(\d+) and a half\b/g, (_match, whole: string) => String(Number(whole) + 0.5))
    .replace(/\b(?:a |one )?half (?=(?:cups?|tbsps?|tablespoons?|tsps?|teaspoons?)\b)/g, '0.5 ')
    .replace(/\b(?:three quarters?|3 quarters?) (?:of )?(?:a )?(?=(?:cups?|tbsps?|tablespoons?|tsps?|teaspoons?)\b)/g, '0.75 ')
    .replace(/\b(?:a |one )?quarter (?:of )?(?:a )?(?=(?:cups?|tbsps?|tablespoons?|tsps?|teaspoons?)\b)/g, '0.25 ')
    // "200g" -> "200 g"; "1/2 c rice" -> "0.5 cup rice" (c after a number is a cup).
    .replace(/(\d)(g|kg|oz|ml|lbs?|cups?|tbsp|tsp)\b/g, '$1 $2')
    .replace(/(\d)\s*c\b(?!\s*-)/g, '$1 cup')
    .replace(/\s+/g, ' ')
    .trim();
}

function readNumber(token: string) {
  if (/^\d/.test(token)) return Number(token);
  return numberWords[token] ?? null;
}

/** Split on commas always; on "and" / "plus" / "with" only when a new amount follows. */
export function splitMealText(text: string): string[] {
  const pieces = text.split(/\s*[,;]\s*|\s+then\s+/).filter(Boolean);
  const out: string[] = [];
  const joiner = new RegExp(`\\s+(?:and|plus|with|also|alongside|n)\\s+(?=(?:${quantityPattern}|half|some)\\s+[a-z0-9])`, 'g');
  for (const piece of pieces) {
    for (const part of piece.split(joiner).map((value) => value.trim()).filter(Boolean)) out.push(part.replace(/^(?:and|plus|also)\s+/, ''));
  }
  return out;
}

function findSize(text: string) {
  // "medium rare" is doneness; "large egg" is still a size.
  const entries = Object.entries(irVocabulary.sizeWords)
    .flatMap(([size, phrases]) => phrases.map((phrase) => ({ size, phrase })))
    .sort((a, b) => b.phrase.length - a.phrase.length);
  for (const { size, phrase } of entries) {
    const match = new RegExp(`(?:^|\\s)(${phrase})(?=\\s|$)`).exec(text);
    if (!match) continue;
    if (phrase === 'medium' && /\bmedium\s+(?:rare|well)\b/.test(text)) continue;
    if ((phrase === 'regular' || phrase === 'big') && !/\b(?:fries|drink|soda|coffee|order|size|pizza|plate|bowl|burrito|shake|cup)\b/.test(text)) continue;
    if (phrase === 'family' && !/\bfamily\s+(?:size|pack|meal)\b/.test(text)) continue;
    const start = match.index + match[0].indexOf(match[1]);
    return field(size, 'deterministic', [start, start + match[1].length] as [number, number]);
  }
  return null;
}

function findFatLevel(text: string) {
  for (const [level, phrases] of Object.entries(irVocabulary.fatLevelWords)) {
    for (const phrase of phrases) {
      if (phrase === 'light' || phrase === 'whole') continue;
      if (new RegExp(`(?:^|\\s)${phrase}(?=\\s|$)`).test(text)) return field(level, 'deterministic');
    }
  }
  if (/\bwhole\s+(?:milk|fat|greek|yogurt)\b/.test(text)) return field('whole', 'deterministic');
  return null;
}

function findPreparation(text: string) {
  for (const prep of preparations) {
    if (new RegExp(`(?:^|\\s)${prep}(?=\\s|$)`).test(text)) return field(prep, 'deterministic');
  }
  return null;
}

function findFraction(text: string) {
  if (/\b(?:half|1\/2)\s+(?:a|an|of|the)\b|^half\s|\bate\s+(?:only\s+)?half\b|\bhalf\s+(?:of\s+)?(?:it|that|the)\b/.test(text)) return field(0.5, 'deterministic');
  if (/\b(?:a\s+)?quarter\s+(?:of\s+)?(?:a|an|the)\b|\bate\s+a\s+quarter\b/.test(text)) return field(0.25, 'deterministic');
  if (/\b(?:a\s+)?third\s+of\s+(?:a|an|the)\b/.test(text)) return field(1 / 3, 'deterministic');
  if (/\bthree\s+quarters\s+of\b|\b0\.75\s+of\b/.test(text)) return field(0.75, 'deterministic');
  if (/\b(?:split|shared)\s+(?:it\s+)?with\s+(?:a|my|one)\s+\w+/.test(text)) return field(0.5, 'deterministic');
  return null;
}

function findWholeItem(text: string) {
  if (/\b(?:by myself|to myself|all by myself|on my own|the whole|a whole|an entire|the entire|all of the|whole bag|whole box|whole pint|whole pizza)\b/.test(text)) {
    return field(true, 'deterministic');
  }
  return null;
}

function findBrand(text: string): BrandEntry | null {
  return detectBrands(text)[0] ?? null;
}

function findNutrientLine(text: string, brand: BrandEntry | null) {
  const match = text.match(/\b(\d{2})\s*(?:g|gram|grams)\b(?!\s+of\b)/);
  if (!match) return null;
  const grams = Number(match[1]);
  if (grams < 10 || grams > 60) return null;
  const proteinBrand = brand && proteinLineBrands.has(brand.canonical);
  if (!proteinBrand && !/\bprotein\b/.test(text)) return null;
  // "30 g protein bar" or "the 42 gram fairlife": a product line, not a weight of the food.
  if (!/\b(?:shake|bar|drink|protein|fairlife|core power|premier|one)\b/.test(text)) return null;
  return field({ nutrient: 'protein' as const, grams }, 'deterministic');
}

function readQuantity(text: string, isDrink: boolean) {
  const qp = quantityPattern;
  const unitAlternation = Object.keys(units).sort((a, b) => b.length - a.length).map((unit) => unit.replace(/\s+/g, '\\s+')).join('|');
  const measured = new RegExp(`(?:^|\\s)(${qp})\\s*(${unitAlternation})(?=\\s|$)(?:\\s+of)?`).exec(text);
  if (measured) {
    const qty = readNumber(measured[1]!);
    let unit = units[measured[2]!.replace(/\s+/g, ' ')] ?? measured[2]!;
    // "20 oz gatorade" is fluid ounces.
    if (unit === 'oz' && isDrink) unit = 'fl oz';
    if (qty !== null) {
      const amount = field({ qty, unit }, 'deterministic');
      // "3 rolls", "2 slices": a count of that unit as well.
      let count = countUnits.has(unit) ? field(qty, 'deterministic') : null;
      // "3 12 oz beers", "two 16 oz cans": a count of containers, each that size.
      const before = new RegExp(`^(?:i\\s+(?:had|ate|drank)\\s+)?(${qp})\\s*$`).exec(text.slice(0, measured.index));
      const containers = before && !/^(?:a|an)$/.test(before[1]!) ? readNumber(before[1]!) : null;
      if (!count && containers && containers >= 1 && containers <= 24) count = field(containers, 'deterministic');
      return { amount, count };
    }
  }
  const leading = new RegExp(`^(?:i\\s+(?:had|ate|drank)\\s+)?(${qp})\\s+(?!percent\\b|bites?\\b|sips?\\b)([a-z])`).exec(text);
  if (leading) {
    const qty = readNumber(leading[1]!);
    if (qty !== null && !/^(?:a|an)$/.test(leading[1]!) ) return { amount: null, count: field(qty, 'deterministic') };
    if (qty === 1) return { amount: null, count: field(1, 'deterministic') };
  }
  return { amount: null, count: null };
}

function routeFor(text: string, brand: BrandEntry | null): IrRoute {
  if (/\b(?:jack|captain morgan|rum|vodka|whiskey|whisky|tequila|gin|bourbon|fireball)\b/.test(text) && /\b(?:and|with|n)\s+(?:coke|cola|sprite|soda|tonic|ginger ale|red bull|cranberry|orange juice|lemonade)\b/.test(text)) {
    return 'composite';
  }
  if (brand?.kind === 'restaurant') return 'restaurant';
  if (brand) return 'package';
  return 'generic';
}

const strip = /\b(?:i|had|ate|drank|just|my|some|of|the|a|an|for|lunch|dinner|breakfast|snack|from|at|by myself|to myself|ate half|half|whole|entire|about|around|like)\b/g;

function headFood(text: string, brand: BrandEntry | null) {
  let rest = ` ${text} `;
  if (brand) {
    for (const alias of [brand.canonical, ...brand.aliases].map((value) => value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()).sort((a, b) => b.length - a.length)) {
      rest = rest.replace(` ${alias} `, ' ');
    }
  }
  rest = rest
    .replace(new RegExp(`(?:^|\\s)${quantityPattern}(?=\\s)`, 'g'), ' ')
    .replace(/\b\d+(?:\.\d+)?\b/g, ' ')
    .replace(new RegExp(`\\b(?:${Object.keys(units).sort((a, b) => b.length - a.length).map((unit) => unit.replace(/\s+/g, '\\s+')).join('|')})\\b`, 'g'), ' ')
    .replace(new RegExp(`\\b(?:${Object.values(irVocabulary.sizeWords).flat().join('|')})\\b`, 'g'), ' ')
    .replace(strip, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return rest || null;
}

export function deterministicParse(message: string): MealIrItem[] {
  const text = cleanText(message);
  if (!text) return [];
  const pieces = splitMealText(text);
  const items: MealIrItem[] = [];
  for (const piece of pieces) {
    const brand = findBrand(piece);
    const isDrink = drinkWords.test(piece) || brand?.kind === 'beverage';
    const { amount, count } = readQuantity(piece, isDrink);
    const fraction = findFraction(piece);
    // "3 rolls" with nothing else: the count unit is the food.
    const food = headFood(piece, brand) ?? (amount && countUnits.has(amount.value.unit) ? amount.value.unit : null);
    // "large pepperoni pizza, ate half": a piece with only a fraction belongs to the item before it.
    if (!food && fraction && items.length) {
      items[items.length - 1]!.fraction = fraction;
      continue;
    }
    if (!food && !brand) continue;
    const item = emptyIrItem(`ir-${items.length + 1}`, piece);
    item.route = routeFor(piece, brand);
    item.food = food ? field(food, 'deterministic') : null;
    item.brand = brand ? field(brand.canonical, 'deterministic') : null;
    item.size = findSize(piece);
    item.count = count;
    item.amount = amount;
    item.fraction = fraction;
    item.wholeItem = findWholeItem(piece);
    item.preparation = findPreparation(piece);
    item.fatLevel = findFatLevel(piece);
    item.nutrientLine = findNutrientLine(piece, brand);
    // The protein line names the product: "42 g" is not the weight eaten.
    if (item.nutrientLine && item.amount?.value.unit === 'g' && item.amount.value.qty === item.nutrientLine.value.grams) item.amount = null;
    items.push(item);
  }
  return items;
}
