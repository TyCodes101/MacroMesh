import type { MealAssistantItem } from '@/lib/ai/mealAssistantSchema';

/**
 * Homemade dishes have no database record of their own: "a banana strawberry smoothie made with almond
 * milk" is whatever went into the blender. When the person names the ingredients, the dish is split into
 * one item per ingredient, each looked up on its own (USDA first). Each ingredient carries a typical
 * homemade amount and a USDA reference estimate for that amount, which the lookup is checked against.
 * An amount the person gives ("2 bananas", "a scoop of protein") replaces the typical one.
 */

type Ingredient = {
  id: string;
  name: string;
  match: RegExp;
  quantity: number;
  unit: string;
  grams: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  // Whether a bare number before it counts whole units ("2 bananas").
  counted?: boolean;
};

type Dish = {
  id: string;
  match: RegExp;
  ingredients: Ingredient[];
  // Fewer named ingredients than this and the dish stays one item.
  minIngredients: number;
  // At least one of these must be named (a shake is homemade when it has protein powder or milk in it).
  requiresAny?: string[];
  // Parts that are always in the dish, named or not (the bread of a grilled cheese).
  base?: Ingredient[];
  // Split only when the person lists parts after "with" ("grilled cheese with 2 slices of cheddar and
  // butter"); a bare "grilled cheese" keeps its whole-dish estimate.
  needsWith?: boolean;
};

function ingredient(
  id: string,
  name: string,
  match: RegExp,
  quantity: number,
  unit: string,
  grams: number,
  calories: number,
  protein: number,
  carbs: number,
  fat: number,
  counted = false,
): Ingredient {
  return { id, name, match, quantity, unit, grams, calories, protein, carbs, fat, counted };
}

// USDA FoodData Central (SR Legacy / FNDDS) values for a typical homemade amount.
const blenderIngredients: Ingredient[] = [
  ingredient('banana', 'banana', /\bbananas?\b/, 1, 'medium', 118, 105, 1.3, 27, 0.4, true),
  ingredient('strawberries', 'strawberries', /\bstrawberr(?:y|ies)\b/, 1, 'cup', 152, 49, 1, 11.7, 0.5),
  ingredient('blueberries', 'blueberries', /\bblueberr(?:y|ies)\b/, 0.5, 'cup', 74, 42, 0.5, 10.7, 0.2),
  ingredient('raspberries', 'raspberries', /\braspberr(?:y|ies)\b/, 0.5, 'cup', 62, 32, 0.7, 7.3, 0.4),
  ingredient('mixed-berries', 'mixed berries', /\b(?:mixed\s+)?berries\b/, 1, 'cup', 140, 70, 1, 17, 0.4),
  ingredient('mango', 'mango', /\bmangos?(?:es)?\b/, 1, 'cup', 165, 99, 1.4, 24.7, 0.6),
  ingredient('pineapple', 'pineapple', /\bpineapples?\b/, 1, 'cup', 165, 82, 0.9, 21.6, 0.2),
  ingredient('peach', 'peaches', /\bpeach(?:es)?\b/, 1, 'cup', 154, 60, 1.4, 14.7, 0.4),
  ingredient('cherries', 'cherries', /\bcherr(?:y|ies)\b/, 1, 'cup', 155, 98, 1.6, 25, 0.3),
  ingredient('apple', 'apple', /\bapples?\b(?!\s+juice)/, 1, 'medium', 182, 95, 0.5, 25, 0.3, true),
  ingredient('avocado', 'avocado', /\bavocados?\b/, 0.25, 'avocado', 50, 80, 1, 4.3, 7.4),
  ingredient('spinach', 'spinach', /\bspinach\b/, 1, 'cup', 30, 7, 0.9, 1.1, 0.1),
  ingredient('kale', 'kale', /\bkale\b/, 1, 'cup', 21, 7, 0.6, 0.9, 0.3),
  ingredient('almond-milk', 'unsweetened almond milk', /\balmond\s*milk\b/, 1, 'cup', 240, 39, 1, 3.4, 2.5),
  ingredient('oat-milk', 'oat milk', /\boat\s*milk\b/, 1, 'cup', 240, 120, 3, 16, 5),
  ingredient('soy-milk', 'soy milk', /\bsoy\s*milk\b/, 1, 'cup', 243, 100, 7, 8, 4),
  ingredient('coconut-milk', 'coconut milk beverage', /\bcoconut\s*milk\b/, 1, 'cup', 240, 45, 0, 1, 4.5),
  ingredient('milk', '2% milk', /\b(?:(?:whole|skim|2%|1%|2 percent|nonfat|low\s*fat|fairlife)\s+)?milk\b/, 1, 'cup', 244, 122, 8.1, 11.7, 4.8),
  ingredient('orange-juice', 'orange juice', /\borange\s+juice\b|\boj\b/, 1, 'cup', 248, 112, 1.7, 25.8, 0.5),
  ingredient('greek-yogurt', 'plain nonfat Greek yogurt', /\bgreek\s+yog(?:h)?urt\b/, 0.5, 'cup', 113, 67, 11.5, 4.1, 0.4),
  ingredient('yogurt', 'plain yogurt', /\byog(?:h)?urt\b/, 0.5, 'cup', 123, 75, 4.3, 5.7, 4),
  ingredient('protein-powder', 'whey protein powder', /\bprotein\s+powder\b|\bwhey\b|\bscoops?\s+(?:of\s+)?protein\b|\bprotein\b/, 1, 'scoop', 30, 120, 24, 3, 1.5),
  ingredient('peanut-butter', 'peanut butter', /\bpeanut\s+butter\b(?!\s+(?:and|&|n)\s+(?:jelly|jam|j)\b)|\bpb\b(?!\s*(?:&|and|n)\s*j\b)/, 1, 'tbsp', 16, 95, 3.6, 3.6, 8.2),
  ingredient('almond-butter', 'almond butter', /\balmond\s+butter\b/, 1, 'tbsp', 16, 98, 3.4, 3, 8.9),
  ingredient('oats', 'rolled oats', /\b(?:rolled\s+)?oats\b|\boatmeal\b/, 0.25, 'cup', 20, 77, 2.7, 13.7, 1.3),
  ingredient('honey', 'honey', /\bhoney\b/, 1, 'tbsp', 21, 64, 0.1, 17.3, 0),
  ingredient('chia', 'chia seeds', /\bchia(?:\s+seeds?)?\b/, 1, 'tbsp', 12, 58, 2, 5, 3.7),
  ingredient('flax', 'ground flaxseed', /\bflax(?:seed)?s?(?:\s+seeds?)?\b/, 1, 'tbsp', 7, 37, 1.3, 2, 3),
  ingredient('cocoa', 'unsweetened cocoa powder', /\bcocoa(?:\s+powder)?\b|\bcacao\b/, 1, 'tbsp', 5, 12, 1, 3, 0.7),
];

const stirFryIngredients: Ingredient[] = [
  ingredient('chicken', 'chicken breast, cooked', /\bchicken\b/, 4, 'oz', 113, 187, 35, 0, 4),
  ingredient('beef', 'beef sirloin strips, cooked', /\bbeef\b|\bsteak\b/, 4, 'oz', 113, 220, 31, 0, 10),
  ingredient('pork', 'pork loin, cooked', /\bpork\b/, 4, 'oz', 113, 210, 30, 0, 9),
  ingredient('shrimp', 'shrimp, cooked', /\bshrimps?\b|\bprawns?\b/, 4, 'oz', 113, 112, 27, 0.2, 0.3),
  ingredient('tofu', 'firm tofu', /\btofu\b/, 4, 'oz', 113, 163, 17.5, 3.2, 9.9),
  ingredient('egg', 'scrambled egg', /\beggs?\b/, 1, 'large', 50, 72, 6.3, 0.4, 4.8, true),
  ingredient('broccoli', 'broccoli, cooked', /\bbroccoli\b/, 1, 'cup', 156, 55, 3.7, 11.2, 0.6),
  ingredient('bell-pepper', 'bell pepper', /\b(?:bell\s+)?peppers?\b/, 0.5, 'cup', 75, 23, 0.7, 4.5, 0.2),
  ingredient('onion', 'onion', /\bonions?\b/, 0.5, 'cup', 80, 32, 0.9, 7.5, 0.1),
  ingredient('carrots', 'carrots, cooked', /\bcarrots?\b/, 0.5, 'cup', 78, 27, 0.6, 6.4, 0.1),
  ingredient('snap-peas', 'snap peas', /\b(?:snap|snow|sugar\s+snap)\s+peas\b/, 0.5, 'cup', 49, 20, 1.4, 3.7, 0.1),
  ingredient('mushrooms', 'mushrooms, cooked', /\bmushrooms?\b/, 0.5, 'cup', 78, 22, 1.7, 4.1, 0.4),
  ingredient('zucchini', 'zucchini, cooked', /\bzucchini\b/, 0.5, 'cup', 90, 15, 1.1, 2.7, 0.3),
  ingredient('bok-choy', 'bok choy, cooked', /\bbok\s*choy\b/, 1, 'cup', 170, 20, 2.7, 3, 0.3),
  ingredient('green-beans', 'green beans, cooked', /\bgreen\s+beans\b/, 0.5, 'cup', 63, 22, 1.2, 4.9, 0.2),
  ingredient('cabbage', 'cabbage, cooked', /\bcabbage\b/, 0.5, 'cup', 75, 17, 0.9, 4.1, 0),
  ingredient('brown-rice', 'brown rice, cooked', /\bbrown\s+rice\b/, 1, 'cup', 202, 248, 5.5, 51.7, 2),
  ingredient('white-rice', 'white rice, cooked', /\b(?:white\s+|jasmine\s+)?rice\b/, 1, 'cup', 158, 205, 4.3, 44.5, 0.4),
  ingredient('noodles', 'egg noodles, cooked', /\b(?:lo\s*mein\s+)?noodles\b|\blo\s*mein\b|\bramen\b|\budon\b/, 1, 'cup', 160, 221, 7.3, 40.3, 3.3),
  ingredient('soy-sauce', 'soy sauce', /\bsoy\s+sauce\b/, 1, 'tbsp', 16, 9, 1.3, 0.8, 0.1),
  ingredient('teriyaki', 'teriyaki sauce', /\bteriyaki(?:\s+sauce)?\b/, 1, 'tbsp', 18, 16, 1.1, 2.8, 0),
  ingredient('oil', 'vegetable oil', /\b(?:vegetable|olive|sesame|canola|avocado|peanut)?\s*oil\b/, 1, 'tbsp', 14, 120, 0, 0, 14),
  ingredient('cashews', 'cashews', /\bcashews?\b/, 1, 'oz', 28, 157, 5.2, 8.6, 12.4),
];

// USDA FNDDS / SR Legacy values for one homemade grilled cheese.
const grilledCheeseBread = ingredient('bread', 'white bread', /\bbread\b|\bsourdough\b|\btoast\b/, 2, 'slice', 54, 144, 4.8, 27, 1.8);
const grilledCheeseIngredients: Ingredient[] = [
  ingredient('cheese', 'cheese slices', /\b(?:(?:american|cheddar|swiss|provolone|pepper\s+jack|mozzarella|muenster|gouda)\s+)?cheese\b|\bcheddar\b|\bprovolone\b|\bmozzarella\b/, 2, 'slice', 42, 140, 7.5, 2.8, 11),
  ingredient('butter', 'butter', /\bbutter\b/, 1, 'tbsp', 14, 102, 0.1, 0, 11.5),
  ingredient('mayo', 'mayonnaise', /\bmayo(?:nnaise)?\b/, 1, 'tbsp', 14, 94, 0.1, 0.1, 10.3),
];

const dishes: Dish[] = [
  { id: 'grilled-cheese', match: /\bgrilled\s+cheese\b/, ingredients: grilledCheeseIngredients, minIngredients: 0, base: [grilledCheeseBread], needsWith: true },
  { id: 'smoothie', match: /\bsmoothies?\b/, ingredients: blenderIngredients, minIngredients: 2 },
  {
    id: 'shake',
    match: /\b(?:protein\s+)?shakes?\b/,
    ingredients: blenderIngredients,
    minIngredients: 2,
    requiresAny: ['protein-powder', 'milk', 'almond-milk', 'oat-milk', 'soy-milk', 'coconut-milk'],
  },
  { id: 'stir-fry', match: /\bstir[\s-]*fr(?:y|ied|ies)\b/, ingredients: stirFryIngredients, minIngredients: 2 },
];

// A restaurant or store-bought version comes from its own menu or label, not from parts.
const boughtCue = /\b(?:jamba|smoothie king|tropical smoothie|starbucks|dunkin|mcdonald'?s?|chick[\s-]*fil[\s-]*a|panda|p\.?\s*f\.?\s*chang|planet smoothie|robeks|fairlife|premier|core\s*power|muscle\s*milk|ensure|orgain|naked|bolthouse|odwalla|bottled?|store[\s-]*bought|frozen\s+(?:meal|dinner|entree))\b/;

const numberWords: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, half: 0.5, 'a half': 0.5, 'one half': 0.5, quarter: 0.25,
};

const unitAliases: Record<string, string> = {
  cup: 'cup', cups: 'cup', c: 'cup',
  tbsp: 'tbsp', tablespoon: 'tbsp', tablespoons: 'tbsp', tbs: 'tbsp',
  tsp: 'tsp', teaspoon: 'tsp', teaspoons: 'tsp',
  scoop: 'scoop', scoops: 'scoop',
  oz: 'oz', ounce: 'oz', ounces: 'oz',
  g: 'g', gram: 'g', grams: 'g',
};

function parseAmount(raw: string) {
  const value = raw.trim().toLowerCase();
  if (numberWords[value] !== undefined) return numberWords[value];
  const fraction = value.match(/^(\d+)\s*\/\s*(\d+)$/);
  if (fraction) return Number(fraction[1]) / Number(fraction[2]);
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

// Converts a stated amount to how many of the ingredient's typical amounts it is.
function statedFactor(ingredientDef: Ingredient, amount: number, unit: string | null): number | null {
  if (!unit) return ingredientDef.counted ? amount / ingredientDef.quantity : null;
  const stated = unitAliases[unit];
  if (!stated) return null;
  if (stated === ingredientDef.unit) return amount / ingredientDef.quantity;
  const volumeTsp: Record<string, number> = { cup: 48, tbsp: 3, tsp: 1 };
  if (volumeTsp[stated] && volumeTsp[ingredientDef.unit]) {
    return (amount * volumeTsp[stated]) / (ingredientDef.quantity * volumeTsp[ingredientDef.unit]);
  }
  if (stated === 'g') return amount / ingredientDef.grams;
  if (stated === 'oz') return (amount * 28.35) / ingredientDef.grams;
  return null;
}

const amountPattern = '(\\d+(?:\\.\\d+)?|\\d+\\s*/\\s*\\d+|a half|one half|half|quarter|an?|one|two|three|four|five|six)';
const unitPattern = `(${Object.keys(unitAliases).join('|')})?`;
const fillerPattern = '(?:\\s+(?:of|frozen|fresh|ripe|unsweetened|sweetened|plain|vanilla|chocolate|large|medium|small|big|scoops?\\s+of))*';

function findStatedAmount(text: string, ingredientDef: Ingredient, matchIndex: number) {
  const before = text.slice(Math.max(0, matchIndex - 40), matchIndex);
  const pattern = new RegExp(`${amountPattern}\\s*${unitPattern}${fillerPattern}\\s*$`, 'i');
  const found = before.match(pattern);
  if (!found) return null;
  const amount = parseAmount(found[1]);
  if (amount === null) return null;
  const unit = found[2]?.toLowerCase() ?? null;
  // "a smoothie" or "a banana": a bare article only counts whole units.
  if (!unit && /^an?$/i.test(found[1]) && !ingredientDef.counted) return null;
  return statedFactor(ingredientDef, amount, unit);
}

const connectorWords = new Set([
  'and', 'with', 'w', 'plus', 'some', 'a', 'an', 'of', 'the', 'frozen', 'fresh', 'ripe', 'unsweetened', 'sweetened',
  'plain', 'vanilla', 'chocolate', 'made', 'little', 'bit', 'handful', 'splash', 'scoop', 'scoops', 'cup', 'cups', 'tbsp',
  'tsp', 'oz', 'g', 'half', 'one', 'two', 'three', 'large', 'medium', 'small', 'ice', 'water', 'in', 'it',
]);

function isIngredientOnlySegment(segment: string, ingredients: Ingredient[]) {
  let rest = segment.toLowerCase();
  for (const item of ingredients) rest = rest.replace(new RegExp(item.match.source, 'g'), ' ');
  const leftover = rest.replace(/[^a-z ]+/g, ' ').split(/\s+/).filter((word) => word && !connectorWords.has(word));
  return leftover.length === 0;
}

// The part of the message that describes this dish: its own clause, plus neighboring comma-separated
// clauses that list only its ingredients ("smoothie with banana, spinach, and almond milk").
function dishClause(message: string, dish: Dish) {
  const segments = message.split(/[,;]|\s+\+\s+/);
  const index = segments.findIndex((segment) => dish.match.test(segment.toLowerCase()));
  if (index < 0) return '';
  const parts = [segments[index]];
  for (let next = index + 1; next < segments.length && isIngredientOnlySegment(segments[next], dish.ingredients); next += 1) {
    parts.push(segments[next]);
  }
  for (let previous = index - 1; previous >= 0 && isIngredientOnlySegment(segments[previous], dish.ingredients); previous -= 1) {
    parts.unshift(segments[previous]);
  }
  return parts.join(', ');
}

function round(value: number) {
  return Math.round(value * 10) / 10;
}

function ingredientKey(value: string) {
  return value.toLowerCase().replace(/[^a-z]+/g, ' ').trim();
}

export type HomemadeDishSplit = {
  dishId: string;
  items: MealAssistantItem[];
};

/**
 * Splits a homemade dish item into its named ingredients. Returns null when the item isn't a homemade
 * dish, names a brand or restaurant, or names too few ingredients to rebuild it.
 */
export function splitHomemadeDish(item: MealAssistantItem, message: string, otherItems: MealAssistantItem[] = []): HomemadeDishSplit | null {
  if (item.action === 'remove') return null;
  const ownText = [item.name, ...(item.modifiers ?? [])].join(' ').toLowerCase();
  const dish = dishes.find((candidate) => candidate.match.test(ownText));
  if (!dish) return null;
  if (item.brand?.trim()) return null;
  const clause = dishClause(message, dish).toLowerCase();
  const text = `${ownText} | ${clause}`;
  if (boughtCue.test(text)) return null;
  // "Strawberry banana smoothie medium" is a cup size and a flavor. Nobody listed what went in the blender.
  if (dish.id === 'smoothie' && /\b(?:small|medium|large)\b/.test(clause) && !/\b(?:with|made|homemade|blended|from|banana,)\b|\bw\/|,/.test(clause)) return null;
  if (dish.needsWith && !/\bwith\b|\bw\/|\bw\s/.test(clause)) return null;

  const otherKeys = new Set(otherItems.filter((other) => other !== item).map((other) => ingredientKey(other.name)));
  const found: Array<{ def: Ingredient; factor: number }> = [];
  const claimed: Array<[number, number]> = [];
  for (const def of dish.ingredients) {
    const pattern = new RegExp(def.match.source, 'g');
    let match: RegExpExecArray | null;
    let hit: { index: number; length: number } | null = null;
    while ((match = pattern.exec(text))) {
      const start = match.index;
      const end = start + match[0].length;
      // "almond milk" claims "milk" so plain milk isn't added twice; "greek yogurt" claims "yogurt".
      if (claimed.some(([from, to]) => start < to && end > from)) continue;
      claimed.push([start, end]);
      hit ??= { index: start, length: match[0].length };
    }
    if (!hit) continue;
    // An ingredient the parser already logged as its own item stays that item.
    if ([...otherKeys].some((key) => key.includes(ingredientKey(def.name)) || def.match.test(key))) continue;
    const factor = findStatedAmount(text, def, hit.index) ?? 1;
    found.push({ def, factor: factor > 0 && factor <= 8 ? factor : 1 });
  }

  if (found.length < dish.minIngredients) return null;
  if (dish.requiresAny && !found.some(({ def }) => dish.requiresAny?.includes(def.id))) return null;
  for (const def of dish.base ?? []) {
    if ([...otherKeys].some((key) => key.includes(ingredientKey(def.name)) || def.match.test(key))) continue;
    found.unshift({ def, factor: 1 });
  }

  const servings = item.quantity > 0 && item.quantity <= 4 && !/^(?:g|oz|ml|cups?|fl\s*oz)$/i.test(item.unit ?? '') ? item.quantity : 1;
  const items: MealAssistantItem[] = found.map(({ def, factor }) => {
    const amount = factor * servings;
    return {
      name: def.name,
      brand: null,
      quantity: round(def.quantity * amount),
      unit: def.unit,
      modifiers: [`serving default: homemade ${dish.id} ingredient`],
      action: item.action,
      estimate: {
        grams: Math.round(def.grams * amount),
        calories: Math.round(def.calories * amount),
        protein: round(def.protein * amount),
        carbs: round(def.carbs * amount),
        fat: round(def.fat * amount),
      },
    };
  });
  return { dishId: dish.id, items };
}
