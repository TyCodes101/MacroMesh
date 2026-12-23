import type { MealAssistantItem } from '@/lib/ai/mealAssistantSchema';

/**
 * "3 slices of pizza" sometimes comes back from the parser with one slice's calories (285 kcal for
 * three). For counted foods with a well-known minimum per unit, an estimate that only covers one
 * unit is scaled up to the person's count. Only fires when the total is below what the count could
 * possibly be, and at least what one unit is, so a real light version is left alone.
 */
/** unit: the portion unit must say this (8 "pieces" of a sushi roll are not 8 rolls). */
type UnitFloor = { match: RegExp; unit?: RegExp; minPerUnit: number };

const unitFloors: UnitFloor[] = [
  { match: /\bpizza\b|\bza\b|\bhot.?n.?ready\b/, unit: /^(?:slices?|pieces?)$/, minPerUnit: 230 },
  { match: /\bsushi\b|\b(?:california|spicy tuna|dragon|rainbow|philadelphia|philly|salmon|tuna|shrimp tempura|eel|avocado|cucumber|crunchy) rolls?\b/, unit: /^rolls?$/, minPerUnit: 200 },
  { match: /\bburritos?\b/, minPerUnit: 400 },
  { match: /\btacos?\b/, minPerUnit: 140 },
  { match: /\bice cream\b|\bgelato\b/, unit: /^scoops?$/, minPerUnit: 120 },
  { match: /\bbread\b|\btoast\b/, unit: /^slices?$/, minPerUnit: 60 },
  { match: /\bbagels?\b/, minPerUnit: 220 },
  { match: /\bdonuts?\b|\bdoughnuts?\b/, minPerUnit: 180 },
  { match: /\bburgers?\b|\bcheeseburgers?\b|\bbig mac\b|\bwhopper\b/, minPerUnit: 250 },
  { match: /\bhot dogs?\b/, minPerUnit: 150 },
  { match: /\bbeers?\b|\blagers?\b|\bipa\b/, unit: /^(?:bottles?|cans?|pints?|beers?)$/, minPerUnit: 90 },
  { match: /\beggs?\b/, unit: /^(?:eggs?|large|whole|)$/, minPerUnit: 60 },
];

export function withPlausibleCount(item: MealAssistantItem): MealAssistantItem {
  const estimate = item.estimate;
  const count = item.quantity;
  if (!estimate || !(count >= 2) || count > 24 || item.action === 'remove') return item;
  // "Burger King chicken fries" are not burgers.
  const name = `${item.brand ?? ''} ${item.name}`.toLowerCase().replace(/\bburger king\b/g, '');
  const unit = (item.unit ?? '').toLowerCase().trim();
  if (/\b(?:g|grams?|oz|ounces?|ml|cups?|tbsp|tsp|lbs?|kg)\b/.test(unit)) return item;
  if (/\b(?:light|lite|mini|diet|keto|thin)\b/.test(name)) return item;
  const floor = unitFloors.find((entry) => entry.match.test(name) && (!entry.unit || entry.unit.test(unit)));
  if (!floor) return item;
  const total = estimate.calories;
  if (total >= floor.minPerUnit * count * 0.75 || total < floor.minPerUnit * 0.75) return item;
  const scale = (value: number | null | undefined) => (typeof value === 'number' ? Math.round(value * count * 10) / 10 : value);
  return {
    ...item,
    estimate: {
      ...estimate,
      grams: scale(estimate.grams) ?? null,
      calories: Math.round(total * count),
      protein: scale(estimate.protein) as number,
      carbs: scale(estimate.carbs) as number,
      fat: scale(estimate.fat) as number,
    },
  };
}

// Conservative review thresholds, not calorie estimates. A whole order
// charged for each small piece can be wrong below the meal-wide ceiling.
const pieces: [RegExp, number][] = [
  [/\b(?:rounds?|tots?|chips?|crackers?)$/i, 100],
  [/\b(?:nuggets?|mcnuggets?|pierog(?:i|ies)|dumplings?|meatballs?)$/i, 250],
  [/\b(?:wings?|cookies?)$/i, 450],
];

export function pieceLimit(name: string) {
  return pieces.find(([pattern]) => pattern.test(name.trim()))?.[1];
}

export function piecesPerServing(quantity: number | null | undefined, unit: string | null | undefined) {
  const match = unit?.trim().match(/^(?:(\d+)\s+)?(pieces?|pcs?|rounds?|tots?|chips?|crackers?|nuggets?|wings?|cookies?|pierogi|dumplings?|meatballs?)\b/i);
  if (!match) return null;
  const n = Number(match[1] || quantity || 1);
  return Number.isInteger(n) && n > 0 ? n : null;
}
