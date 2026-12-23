import portions from '@/data/portion-references.json';
import catalog from '@/data/nutrition-catalog.json';
import type { ParsedFoodItem } from '@/lib/ai/types';

export type ServingScaleRequest = {
  requestedQuantity: number;
  requestedUnit: string | null;
  providerServingQuantity: number;
  providerServingUnit: string | null;
  // Weight of the entire provider serving, including every unit in it.
  providerServingWeightGrams?: number | null;
};

export type ServingScaleResult = {
  scaleFactor: number;
  requestedQuantity: number;
  requestedUnit: string | null;
  providerServingQuantity: number;
  providerServingUnit: string | null;
};

const unitAliases: Record<string, string> = {
  grams: 'g',
  gram: 'g',
  ounces: 'oz',
  ounce: 'oz',
  bars: 'bar',
  bottles: 'bottle',
  cans: 'can',
  servings: 'serving',
  sandwiches: 'sandwich',
  burgers: 'burger',
  bowls: 'bowl',
  slices: 'slice',
  pieces: 'piece',
  cups: 'cup',
  scoops: 'scoop',
  bags: 'bag',
  packages: 'package',
  packs: 'package',
  eggs: 'egg',
  breasts: 'breast',
  orders: 'serving',
  order: 'serving',
  tacos: 'taco',
  burritos: 'burrito',
  'small order': 'small',
  'medium order': 'medium',
  'large order': 'large',
};

export function normalizeServingUnit(unit: string | null | undefined) {
  const normalized = unit?.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!normalized) return null;
  return unitAliases[normalized] ?? normalized;
}

const countableUnits = new Set([
  'bar',
  'bottle',
  'can',
  'serving',
  'sandwich',
  'burger',
  'bowl',
  'slice',
  'piece',
  'cup',
  'scoop',
  'bag',
  'package',
  'egg',
  'breast',
  'taco',
  'burrito',
  'footlong',
  'small',
  'medium',
  'large',
]);

// "2 items" of a cheeseburger sold as 1 burger is 2 burgers.
const wholeFoodUnits = new Set(['burger', 'sandwich', 'taco', 'burrito', 'bar', 'cookie', 'donut', 'muffin', 'bagel', 'wrap', 'biscuit', 'hot dog']);
const itemCountUnits = new Set(['egg', 'piece', 'each', 'whole', 'item']);
const itemSizeUnits = new Set(['egg', 'piece', 'each', 'whole', 'item', 'small', 'medium', 'large', 'extra large', 'jumbo']);

export function isCountableServingUnit(unit: string | null | undefined) {
  return countableUnits.has(normalizeServingUnit(unit) ?? '');
}

export function computeServingScaleFactor(request: ServingScaleRequest): ServingScaleResult | null {
  const requestedQuantity = Number(request.requestedQuantity);
  const providerServingQuantity = Number(request.providerServingQuantity);
  const requestedUnit = normalizeServingUnit(request.requestedUnit);
  const providerServingUnit = normalizeServingUnit(request.providerServingUnit);

  if (!Number.isFinite(requestedQuantity) || requestedQuantity <= 0) return null;
  if (!Number.isFinite(providerServingQuantity) || providerServingQuantity <= 0) return null;

  // Without an explicit user unit, quantity means provider-native servings.
  // A provider's serving quantity (for example 100 g) is metadata, not 100
  // user servings. This is the guard against multiplying a single item by
  // its gram weight.
  if (!requestedUnit) {
    return {
      scaleFactor: requestedQuantity,
      requestedQuantity,
      requestedUnit: null,
      providerServingQuantity,
      providerServingUnit,
    };
  }

  // "2 eggs" against a "1 large" record is a count of the same item, not a unit conversion.
  if (providerServingUnit && itemCountUnits.has(requestedUnit)
    && (itemSizeUnits.has(providerServingUnit) || (requestedUnit !== 'piece' && wholeFoodUnits.has(providerServingUnit)))) {
    const scaleFactor = requestedQuantity / providerServingQuantity;
    return {
      scaleFactor,
      requestedQuantity,
      requestedUnit,
      providerServingQuantity,
      providerServingUnit,
    };
  }

  if (requestedUnit && providerServingUnit && requestedUnit !== providerServingUnit) {
    const servingWeightGrams = Number(request.providerServingWeightGrams);
    const requestedWeightGrams = requestedUnit === 'g'
      ? requestedQuantity
      : requestedUnit === 'oz'
        ? requestedQuantity * 28.3495
        : null;
    const countableWeightConversion = requestedWeightGrams !== null
      && isCountableServingUnit(providerServingUnit)
      && Number.isFinite(servingWeightGrams)
      && servingWeightGrams > 0
      ? requestedWeightGrams / servingWeightGrams
      : null;
    const weightConversion = countableWeightConversion ?? (requestedUnit === 'oz' && providerServingUnit === 'g'
      ? (requestedQuantity * 28.3495) / providerServingQuantity
      : requestedUnit === 'g' && providerServingUnit === 'oz'
        ? requestedQuantity / (providerServingQuantity * 28.3495)
        : null);

    if (weightConversion === null) return null;
    return {
      scaleFactor: weightConversion,
      requestedQuantity,
      requestedUnit,
      providerServingQuantity,
      providerServingUnit,
    };
  }

  const scaleFactor = requestedQuantity / providerServingQuantity;
  if (!Number.isFinite(scaleFactor) || scaleFactor <= 0) return null;

  return {
    scaleFactor,
    requestedQuantity,
    requestedUnit,
    providerServingQuantity,
    providerServingUnit,
  };
}

export function scaleNutritionItemOnce(item: ParsedFoodItem, request: ServingScaleRequest) {
  const result = computeServingScaleFactor(request);
  if (!result) return null;

  const factor = result.scaleFactor;
  const usesImplicitServingCount = !result.requestedUnit && result.requestedQuantity !== 1;
  const implicitServingUnit = isCountableServingUnit(item.unit) ? item.unit : 'serving';
  const displayQuantity = result.requestedUnit
    ? result.requestedQuantity
    : usesImplicitServingCount
      ? result.requestedQuantity
      : Math.round(item.quantity * factor * 100) / 100;
  const displayUnit = result.requestedUnit
    ?? (usesImplicitServingCount ? implicitServingUnit : item.unit);
  const providerUnit = result.providerServingUnit ?? item.unit;
  const providerWeightGrams = Number(request.providerServingWeightGrams);
  const basisType = providerUnit === 'g' && result.providerServingQuantity === 100
    ? 'per_100g'
    : isCountableServingUnit(providerUnit)
      ? 'per_unit'
      : 'per_serving';

  return {
    ...item,
    quantity: displayQuantity,
    unit: displayUnit,
    calories: Math.round(item.calories * factor * 100) / 100,
    protein: Math.round(item.protein * factor * 100) / 100,
    carbs: Math.round(item.carbs * factor * 100) / 100,
    fat: Math.round(item.fat * factor * 100) / 100,
    fiber: Math.round(item.fiber * factor * 100) / 100,
    sugar: Math.round(item.sugar * factor * 100) / 100,
    sodium: Math.round(item.sodium * factor * 100) / 100,
    userQuantity: result.requestedQuantity,
    userUnit: displayUnit,
    nutrition_basis: {
      type: basisType,
      provider_quantity: result.providerServingQuantity,
      provider_unit: providerUnit,
      provider_weight_grams: Number.isFinite(providerWeightGrams) && providerWeightGrams > 0 ? providerWeightGrams : null,
      scale_factor: factor,
      base_nutrition: {
        calories: item.calories,
        protein: item.protein,
        carbs: item.carbs,
        fat: item.fat,
        fiber: item.fiber,
        sugar: item.sugar,
        sodium: item.sodium,
      },
    },
  } satisfies ParsedFoodItem;
}

const records = new Map(catalog.foods.filter(food => food.active).map(food => [food.id, food]));

// Some projections carry only the nutrient panel for one named serving.
export function matchesDefaultPanel(item: Partial<ParsedFoodItem>) {
  if (item.quantity != null || item.unit != null || item.catalog_food_id || item.nutrition_basis) return false;
  const rows = catalog.foods.filter(row => row.active && row.canonicalName === item.food_name);
  return rows.length === 1 && rows[0].calories === item.calories
    && (['protein', 'carbs', 'fat'] as const).every(key => Math.abs(rows[0][key] - Number(item[key])) <= 1);
}

export function matchesReferencePortion(item: Partial<ParsedFoodItem>) {
  if (!item.unit || !item.quantity || item.catalog_food_id || item.nutrition_basis) return false;
  const reference = portions.find(row => row.name === item.food_name);
  const grams = (reference?.grams as Record<string, number> | undefined)?.[item.unit];
  if (!reference || !grams) return false;
  const factor = grams * item.quantity / 100;
  return (['calories', 'protein', 'carbs', 'fat'] as const).every(key => {
    const expected = reference.per100g[key] * factor;
    return Math.abs(expected - Number(item[key])) <= Math.max(1, expected * 0.10);
  });
}

export function sourcePortion(item: Partial<ParsedFoodItem>) {
  const food = records.get(item.catalog_food_id ?? '');
  const basis = item.nutrition_basis;
  if (!item.quantity || !item.unit || (!food && !basis)) return null;
  const grams = food ? Number(food.servingGrams) : basis?.provider_weight_grams;
  const unit = normalizeServingUnit(item.unit);
  const weight = food && grams && (unit === 'g' || unit === 'oz');
  const scale = computeServingScaleFactor({
    requestedQuantity: item.quantity,
    requestedUnit: item.unit,
    providerServingQuantity: weight ? grams : food?.servingQuantity ?? basis!.provider_quantity,
    providerServingUnit: weight ? 'g' : food?.servingUnit ?? basis!.provider_unit,
    providerServingWeightGrams: grams,
  });
  if (!scale) return null;
  const base = food ?? basis!.base_nutrition;
  const factor = scale.scaleFactor;
  return { food, base, factor, grams: grams ? grams * factor : null };
}

export function consistentPortion(item: Partial<ParsedFoodItem>) {
  const source = sourcePortion(item);
  if (!source) return false;
  const { base, factor, grams } = source;
  return (['calories', 'protein', 'carbs', 'fat'] as const).every(key =>
    Math.abs(Number(item[key]) - base[key] * factor) <= (key === 'calories' ? 1 : 0.55))
    && (!grams || item.normalizedGrams == null || Math.abs(grams - item.normalizedGrams) <= 1);
}

/**
 * The catalog row a saved food came from, when the database didn't keep the link. Only the same name,
 * source and numbers find it, so a changed food never gets a source back.
 */
export function savedCatalogId(item: Partial<ParsedFoodItem>) {
  if (!item.food_name || !item.source_name) return null;
  const rows = catalog.foods.filter(row => row.active && row.canonicalName === item.food_name
    && catalog.sources.some(source => source.id === row.sourceId && source.name === item.source_name)
    && consistentPortion({ ...item, catalog_food_id: row.id }));
  return rows.length === 1 ? rows[0]!.id : null;
}

/** A relative edit always scales the logged portion, including its recorded basis. */
export function scalePortion<T extends ParsedFoodItem>(item: T, factor: number): T {
  if (!Number.isFinite(factor) || factor <= 0) throw new RangeError('Invalid serving multiplier');
  const scaled = (n: number) => Math.round(n * factor * 100) / 100;
  const basis = item.nutrition_basis;
  const next = {
    ...item,
    quantity: scaled(item.quantity),
    calories: scaled(item.calories),
    protein: scaled(item.protein),
    carbs: scaled(item.carbs),
    fat: scaled(item.fat),
    fiber: scaled(item.fiber ?? 0),
    sugar: scaled(item.sugar ?? 0),
    sodium: scaled(item.sodium ?? 0),
    userQuantity: item.userQuantity == null ? item.userQuantity : scaled(item.userQuantity),
    normalizedGrams: item.normalizedGrams == null ? item.normalizedGrams : scaled(item.normalizedGrams),
    normalizedOunces: item.normalizedOunces == null ? item.normalizedOunces : scaled(item.normalizedOunces),
    nutrition_basis: basis ? { ...basis, scale_factor: basis.scale_factor * factor } : basis,
  };
  if (next.confidence_label === 'Verified' && !consistentPortion(next)) {
    return { ...next, confidence_label: 'Needs Review', review_status: 'required', is_trusted: false };
  }
  return next;
}
