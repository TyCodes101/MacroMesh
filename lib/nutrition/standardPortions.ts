import type { MealAssistantItem } from '@/lib/ai/mealAssistantSchema';

/**
 * Fixed serving sizes for foods whose portions vary a lot, so the AI parser doesn't guess the amount.
 * "10 buffalo wings" or "medium movie popcorn" always comes out the same. Each entry is one unit or one
 * size of a typical version, from USDA FoodData Central and common restaurant and theater servings.
 * The person's own count is kept; only the per-unit or per-size amount comes from here. An amount they
 * give by weight or volume ("200 g popcorn") is left to the normal lookup.
 */

type Nutrition = { grams: number; calories: number; protein: number; carbs: number; fat: number };
type Size = 'kids' | 'small' | 'medium' | 'large';

type CountedPortion = {
  kind: 'counted';
  id: string;
  label: string;
  match: RegExp;
  exclude?: RegExp;
  unitLabel: string;
  perUnit: Nutrition;
  // Words that mean a known number of units ("an order of wings").
  groups?: Record<string, number>;
};

type SizedPortion = {
  kind: 'sized';
  id: string;
  label: string;
  match: RegExp;
  exclude?: RegExp;
  sizes: Partial<Record<Size, Nutrition>>;
  // Size used when none is named; null means only log a fixed size when the person names one.
  defaultSize: Size | null;
  allowBrand?: RegExp;
};

type FixedPortion = {
  kind: 'fixed';
  id: string;
  label: string;
  match: RegExp;
  exclude?: RegExp;
  // The container word that must be the unit or appear in the name ("bowl", "glass").
  unitMatch: RegExp;
  // Another word the item must mention ("small" for a snack bag).
  requires?: RegExp;
  unitLabel: string;
  perUnit: Nutrition;
};

export type StandardPortion = CountedPortion | SizedPortion | FixedPortion;

function per(grams: number, calories: number, protein: number, carbs: number, fat: number): Nutrition {
  return { grams, calories, protein, carbs, fat };
}

// Scale one reference serving to a different calorie size with the same food (same macro split).
function sized(reference: Nutrition, calories: number): Nutrition {
  const factor = calories / reference.calories;
  const round = (value: number) => Math.round(value * factor * 10) / 10;
  return { grams: Math.round(reference.grams * factor), calories, protein: round(reference.protein), carbs: round(reference.carbs), fat: round(reference.fat) };
}

// Oil-popped theater popcorn, about 500 kcal per 100 g, before any butter topping.
const theaterPopcorn = per(100, 500, 9, 58, 28);
// Fast food french fries, about 312 kcal per 100 g.
const fastFoodFries = per(100, 312, 3.4, 41, 15);
// Regular cola, about 12 kcal per fl oz (30 g).
const fountainSoda = per(30, 12, 0, 3.1, 0);

export const standardPortions: StandardPortion[] = [
  {
    kind: 'counted',
    id: 'boneless-wings',
    label: 'boneless wing',
    match: /\bboneless\b.*\bwings?\b|\bwings?\b.*\bboneless\b/,
    exclude: /\bcauliflower\b|\bvegan\b/,
    unitLabel: 'piece',
    // A sauced boneless wing is about 32 g of breaded breast meat.
    perUnit: per(32, 75, 5, 5, 4),
    groups: { order: 8, basket: 8, plate: 8, dozen: 12 },
  },
  {
    kind: 'counted',
    id: 'bone-in-wings',
    label: 'chicken wing',
    match: /\b(?:chicken\s+)?wings?\b|\bdrumettes?\b|\bflats?\b(?=.*\bwings?\b)/,
    exclude: /\bboneless\b|\bcauliflower\b|\bvegan\b|\bwing\s*stop\b/,
    unitLabel: 'wing',
    // One fried, sauced wing section (flat or drumette): about 34 g edible meat and skin.
    perUnit: per(34, 95, 8, 1, 7),
    groups: { order: 10, basket: 10, plate: 10, dozen: 12 },
  },
  {
    kind: 'sized',
    id: 'theater-popcorn',
    label: 'movie theater popcorn',
    match: /\bpopcorn\b/,
    exclude: /\bmicrowave\b|\bkettle\b|\bcaramel\b|\bskinny\s*pop\b|\bsmartfood\b/,
    // Only theater popcorn has these sizes; a bag of snack popcorn is the next entry.
    allowBrand: /\b(?:amc|regal|cinemark|movie|theater|theatre|cinema)\b/,
    sizes: {
      kids: sized(theaterPopcorn, 250),
      small: sized(theaterPopcorn, 400),
      medium: sized(theaterPopcorn, 750),
      large: sized(theaterPopcorn, 1100),
    },
    defaultSize: 'medium',
  },
  {
    kind: 'fixed',
    id: 'snack-bag-popcorn',
    label: 'snack bag of popcorn',
    match: /\bpopcorn\b/,
    exclude: /\b(?:amc|regal|cinemark|movie|theater|theatre|cinema|microwave|caramel|kettle)\b/,
    unitMatch: /\bbags?\b/,
    requires: /\b(?:small|snack|mini|single|lunch)\b/,
    unitLabel: 'snack bag (1 oz)',
    perUnit: per(28, 150, 2, 16, 9),
  },
  {
    kind: 'sized',
    id: 'fries',
    label: 'french fries',
    match: /\b(?:french\s+)?fries\b/,
    exclude: /\bsweet\s+potato\b|\bwaffle\b|\bcurly\b|\bcheese\b|\bchili\b|\bloaded\b|\bpoutine\b|\bhome\s*made\b|\bair\s*fr/,
    sizes: {
      kids: sized(fastFoodFries, 110),
      small: sized(fastFoodFries, 230),
      medium: sized(fastFoodFries, 340),
      large: sized(fastFoodFries, 480),
    },
    defaultSize: null,
  },
  {
    kind: 'sized',
    id: 'fountain-soda',
    label: 'fountain soda',
    match: /\b(?:soda|pop|soft drink|fountain drink|cola)\b/,
    exclude: /\bdiet\b|\bzero\b|\bsugar[\s-]*free\b|\blight\b|\bclub\b|\bwater\b|\bpopcorn\b|\bpop\s*tarts?\b|\blollipop\b|\bcake\s*pop\b/,
    sizes: {
      kids: sized(fountainSoda, 140),
      small: sized(fountainSoda, 190),
      medium: sized(fountainSoda, 250),
      large: sized(fountainSoda, 360),
    },
    defaultSize: null,
  },
  {
    kind: 'fixed',
    id: 'bowl-oatmeal',
    label: 'bowl of oatmeal',
    match: /\b(?:oatmeal|porridge|oats)\b/,
    exclude: /\binstant\s+packet\b|\bovernight\b|\bcookie\b|\bbar\b/,
    unitMatch: /\bbowls?\b/,
    unitLabel: 'bowl (1 cup cooked)',
    // 1 cup oatmeal cooked with water (1/2 cup dry oats).
    perUnit: per(234, 166, 5.9, 28, 3.6),
  },
  {
    kind: 'fixed',
    id: 'glass-wine',
    label: 'glass of wine',
    match: /\bwine\b/,
    exclude: /\bdessert\b|\bport\b|\bsangria\b|\bcooler\b|\bspritzer\b/,
    unitMatch: /\bglass(?:es)?\b/,
    unitLabel: 'glass (5 fl oz)',
    perUnit: per(147, 123, 0.1, 4, 0),
  },
  {
    kind: 'fixed',
    id: 'pint-beer',
    label: 'pint of beer',
    match: /\b(?:beer|ale|lager|ipa|stout|pilsner)\b/,
    exclude: /\blight\b|\blite\b|\bnon[\s-]*alcoholic\b|\bginger\b|\broot\b|\bbutter\b/,
    unitMatch: /\bpints?\b/,
    unitLabel: 'pint (16 fl oz)',
    perUnit: per(473, 208, 2.1, 17, 0),
  },
  {
    kind: 'fixed',
    id: 'shot-liquor',
    label: 'shot of liquor',
    match: /\b(?:vodka|whiskey|whisky|tequila|rum|gin|bourbon|scotch)\b/,
    exclude: /\bcake\b|\bsauce\b|\bcream\b|\bpunch\b/,
    unitMatch: /\bshots?\b/,
    unitLabel: 'shot (1.5 fl oz)',
    perUnit: per(42, 97, 0, 0, 0),
  },
];

const sizeWords: Array<[Size, RegExp]> = [
  ['kids', /\bkids?(?:'s)?\b|\bchild(?:ren)?(?:'s)?\b|\bjunior\b/],
  ['large', /\blarge\b|\blg\b|\bbig\b|\bextra\s+large\b|\bxl\b/],
  ['medium', /\bmedium\b|\bmed\b|\bregular\b/],
  ['small', /\bsmall\b|\bsm\b/],
];

const weightOrVolumeUnit = /^(?:g|grams?|kg|oz|ounces?|lbs?|pounds?|ml|l|liters?|litres?|cups?|fl\s*oz|tbsp|tablespoons?|tsp|teaspoons?)$/i;
const countUnit = /^(?:|counts?|pieces?|pcs?|pc|each|items?|servings?|wings?|drumettes?|flats?|bowls?|glass(?:es)?|pints?|shots?|bags?|orders?|baskets?|plates?|dozens?|sizes?|small|medium|large|kids?|regular|snack|mini|single|lunch|serve)$/i;

// "small bag", "order of", "6 piece": every word of the unit must be a count, container or size word.
function isCountUnit(unit: string) {
  return unit.split(/\s+/).every((word) => word === 'of' || /^\d+$/.test(word) || countUnit.test(word));
}

function itemText(item: MealAssistantItem) {
  return [item.brand ?? '', item.name, item.unit ?? '', ...(item.modifiers ?? [])].join(' ').toLowerCase();
}

function namedSize(text: string): Size | null {
  for (const [size, pattern] of sizeWords) {
    if (pattern.test(text)) return size;
  }
  return null;
}

function scale(nutrition: Nutrition, factor: number) {
  const round = (value: number) => Math.round(value * factor * 10) / 10;
  return {
    grams: Math.round(nutrition.grams * factor),
    calories: Math.round(nutrition.calories * factor),
    protein: round(nutrition.protein),
    carbs: round(nutrition.carbs),
    fat: round(nutrition.fat),
  };
}

export type StandardPortionResult = {
  item: MealAssistantItem;
  portion: StandardPortion;
  note: string;
};

function formatCount(value: number) {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 10) / 10);
}

/**
 * Applies the standard portion for this item, if one fits. Returns null when no entry matches, when the
 * item names a brand (its own menu data comes from the restaurant catalog), or when the person gave the
 * amount by weight or volume.
 */
export function applyStandardPortion(item: MealAssistantItem): StandardPortionResult | null {
  if (item.action === 'remove') return null;
  const text = itemText(item);
  const unit = (item.unit ?? '').trim().toLowerCase();
  // "Beers and 3 shots of vodka" is two foods, not vodka.
  if (weightOrVolumeUnit.test(unit) || /(?:\band|\bwith|\bplus|,)\s+\d/.test(item.name)) return null;

  for (const portion of standardPortions) {
    const nameText = `${item.name} ${(item.modifiers ?? []).join(' ')}`.toLowerCase();
    if (!portion.match.test(nameText) || portion.exclude?.test(text)) continue;

    if (portion.kind === 'sized') {
      const theaterCue = portion.allowBrand ? portion.allowBrand.test(text) : true;
      if (!theaterCue) continue;
      if (item.brand?.trim() && !(portion.allowBrand?.test(item.brand.toLowerCase()))) return null;
      if (!isCountUnit(unit)) return null;
      const size = namedSize(text) ?? portion.defaultSize;
      const nutrition = size ? portion.sizes[size] : null;
      if (!size || !nutrition) return null;
      const count = item.quantity > 0 && item.quantity <= 4 ? item.quantity : 1;
      const label = `${size} ${portion.label}`;
      return {
        portion,
        note: `Standard portion: ${label}, about ${nutrition.calories} kcal each.`,
        item: {
          ...item,
          quantity: count,
          unit: size,
          estimate: scale(nutrition, count),
        },
      };
    }

    if (item.brand?.trim()) return null;

    if (portion.kind === 'fixed') {
      if (!portion.unitMatch.test(`${unit} ${nameText}`) || (portion.requires && !portion.requires.test(text))) continue;
      if (!isCountUnit(unit)) return null;
      const count = item.quantity > 0 ? item.quantity : 1;
      return {
        portion,
        note: `Standard portion: ${portion.unitLabel}, about ${portion.perUnit.calories} kcal each.`,
        item: { ...item, name: item.name.replace(/^(?:an?\s+)?(?:shots?|glass(?:es)?|pints?)\s+of\s+/i, ''), quantity: count, unit: portion.unitLabel, estimate: scale(portion.perUnit, count) },
      };
    }

    // Counted foods: keep their count, or turn "an order" into its usual count.
    if (!isCountUnit(unit)) return null;
    const groupWord = Object.keys(portion.groups ?? {}).find((word) => new RegExp(`\\b${word}s?\\b`).test(`${unit} ${item.name.toLowerCase()}`));
    const count = groupWord
      ? (portion.groups?.[groupWord] ?? 1) * (item.quantity > 0 ? item.quantity : 1)
      : item.quantity > 0 ? item.quantity : 1;
    const unitLabel = count === 1 ? portion.unitLabel : `${portion.unitLabel}s`;
    return {
      portion,
      note: `Standard portion: ${formatCount(count)} ${unitLabel} at about ${portion.perUnit.calories} kcal each.`,
      item: { ...item, quantity: count, unit: unitLabel, estimate: scale(portion.perUnit, count) },
    };
  }
  return null;
}
