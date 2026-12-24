import catalogData from '@/data/nutrition-catalog.json';
import { keepNamedFallbackFoods } from '@/lib/nutrition/fallbackIdentity';
import { normalizeKnownFoodTypos } from '@/lib/nutrition/trust/foodVocabulary';
import { parseCount, normalizeLeadingDecimalText, normalizeQuantityUnit } from '@/lib/nutrition/quantityText';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { normalizeQuantityNotation } from '@/lib/nutrition/quantityText';
import { scaleToStatedAmount } from '@/lib/nutrition/trust/statedAmount';
import references from '@/data/portion-references.json';
import { computeAmount } from './ir/amountMath';
import { emptyIrItem, field } from './ir/mealIr';
import { findCatalogFoodById, scaleCatalogFood } from './catalog';

export function normalizeText(text: string) {
  // Fractions and decimals survive ("1/2 cup" -> "0.5 cup", "1.5 cups" stays 1.5), and a "c" after
  // a number is a cup. Stripping punctuation first read "3/4 cup oatmeal" as 4 cups.
  return normalizeQuantityNotation(text)
    .toLowerCase()
    .replace(/(\d)\.(\d)/g, '$1\u0000$2')
    .replace(/[^a-z0-9\u0000]+/g, ' ')
    .replace(/\u0000/g, '.')
    .replace(/(\d)(g|kg|oz|ml|lbs?|cups?|tbsp|tsp)\b/g, '$1 $2')
    .replace(/(\d) c\b/g, '$1 cup')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeFoodText(text: string) {
  return normalizeKnownFoodTypos(normalizeText(text));
}

export function parseLeadingServingFood(message: string) {
  const foodTextWithoutLeadIn = stripCorrectionLeadIn(stripConversationalLeadIn(stripEmotionalPreface(message).toLowerCase()));
  const normalized = normalizeQuantityNotation(normalizeLeadingDecimalText(foodTextWithoutLeadIn)).trim();
  const quantityWords = 'a half|half|three quarters?|a quarter(?! pounder)|quarter(?! pounder)|a|an|one|two|three|four|five|six|seven|eight|nine|ten';
  const quantityPattern = `\\d+(?:\\.\\d+)?|\\.\\d+|${quantityWords}`;
  const unitPattern = 'cups?|grams?|g|oz|ounces?|tbsp|tablespoons?|tsp|teaspoons?|slices?|pieces?|servings?|cakes?|eggs?|bottles?|cans?|scoops?|bowls?|bars?|muffins?|burgers?';
  const match = normalized.match(
    new RegExp(`^(?:i\\s+)?(?:(?:just\\s+|only\\s+)?(?:had|ate|drank|logged)\\s+)?(?:about\\s+|around\\s+)?(${quantityPattern})(?:\\s+whole)?\\s*(?:of\\s+)?(?:a\\s+|an\\s+)?(${unitPattern})\\s+(?:of\\s+)?(.+)$`, 'i'),
  );

  if (!match) {
    return null;
  }

  const foodText = cleanMealMutationFoodText(match[3] ?? '');
  if (!foodText) {
    return null;
  }

  return {
    quantity: parseCount(match[1] ?? '1'),
    unit: normalizeQuantityUnit(match[2]),
    foodText,
  };
}

export function stripConversationalLeadIn(text: string) {
  return text
    .trim()
    .replace(/^(?:okay|ok|yep|yeah|alright|cool|nice|sure|so|wait|anyway)[\s,!.-]+/i, '')
    .trim();
}

type GenericEstimateSpec = {
  key: string;
  label: string;
  unit: string;
  quantity: number;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  fiber?: number;
  sugar?: number;
  sodium?: number;
  catalogId?: string;
  sourceName?: string;
  sourceType?: ParsedFoodItem['source_type'];
  matchType?: ParsedFoodItem['match_type'];
  notes?: string;
};

// A household reference has a documented preparation, cup weight and FDC id.
// Scale one rounded serving, including fractional cups, just like a label.
function cupReference(id: number, quantity: number, label: string, message: string): ParsedFoodItem {
  const row = references.find(r => r.fdcId === id);
  const grams = row?.grams.cup;
  if (!row || !grams) throw Error('Missing cup reference ' + id);
  const ir = emptyIrItem('reference', message);
  ir.amount = field({ qty: grams, unit:'g' }, 'deterministic');
  const n = row.per100g;
  const {nutrition} = computeAmount(ir, {kind:'generic', per100g:{
    kcal:n.calories, proteinG:n.protein, carbsG:n.carbs, fatG:n.fat, fiberG:n.fiber, sugarG:n.sugar, sodiumMg:n.sodium,
  }});
  // A weight is not a cup. Let the measured path resolve it, never
  // certify a household default when another unit was supplied.
  const conflictingUnit = /\b\d+(?:\.\d+)?\s*(?:kg|grams?|g|oz|ounces?|lb|pounds?)\b/i.test(message) &&
    !/\bcups?\b/i.test(message);
  const scaled = (value = 0) => Math.round(value * quantity * 10) / 10;
  if (conflictingUnit) return makeGenericEstimate({
    label, key:label, quantity, unit:'cup', calories:scaled(nutrition.kcal),
    protein:scaled(nutrition.proteinG), carbs:scaled(nutrition.carbsG), fat:scaled(nutrition.fatG),
    notes:'Check the weight. This estimate assumes a household cup.',
  }, message);
  return {
    food_name:label, quantity, unit:'cup', normalizedGrams:grams * quantity,
    calories:scaled(nutrition.kcal), protein:scaled(nutrition.proteinG), carbs:scaled(nutrition.carbsG),
    fat:scaled(nutrition.fatG), fiber:scaled(nutrition.fiberG), sugar:scaled(nutrition.sugarG), sodium:scaled(nutrition.sodiumMg),
    sourceId:String(id), source_name:'USDA FoodData Central SR Legacy ' + id, source_type:'GENERIC_REFERENCE',
    provider_used:'database-match', original_user_text:message, matched_query:label, confidence_label:'Matched',
    is_trusted:true, used_ai_fallback:false, notes:'Assumed ' + row.name.toLowerCase() + ' at ' + grams + ' g per cup.',
  };
}

// Only exact one-serving equivalents. Do not substitute other sizes or partial names.
function menuMacros(id: string) {
  const row = findCatalogFoodById(id);
  if (!row || row.servingQuantity !== 1) throw new Error('Missing menu serving: ' + id);
  const { calories, protein, carbs, fat, fiber, sugar, sodium } = row;
  return { calories, protein, carbs, fat, fiber, sugar, sodium };
}

const recipes = catalogData.estimateOnly.recipes;
const recipePatterns = new Map(Object.entries(recipes).flatMap(([key, row]) =>
  'pattern' in row ? [[key, new RegExp(row.pattern)] as const] : []));
function recipeMatches(key: keyof typeof recipes, text: string) {
  return recipePatterns.get(key)?.test(text) ?? false;
}

export function recipeEstimate(key: keyof typeof recipes, factor: number) {
  const n = recipes[key].perUnit;
  return {
    calories:n.calories * factor, protein:n.protein * factor, carbs:n.carbs * factor, fat:n.fat * factor,
    fiber:('fiber' in n ? n.fiber : 0) * factor, sugar:('sugar' in n ? n.sugar : 0) * factor,
    sodium:('sodium' in n ? n.sodium : 0) * factor,
  };
}

export function makeGenericEstimate(spec: GenericEstimateSpec, originalText: string): ParsedFoodItem {
  // Fixed-serving references ("1 cup of milk") follow the amount the person said ("1.5 cups milk").
  return scaleToStatedAmount(buildGenericEstimate(spec, originalText), originalText);
}

function buildGenericEstimate(spec: GenericEstimateSpec, originalText: string): ParsedFoodItem {
  // A source name on a legacy recipe isn't a database record.
  const row = spec.catalogId ? findCatalogFoodById(spec.catalogId) : null;
  const keys = ['calories', 'protein', 'fat', 'carbs', 'sugar', 'fiber', 'sodium'] as const;
  const isTrusted = Boolean(row && row.active && spec.sourceType === 'OFFICIAL_RESTAURANT' &&
    spec.unit.replace(/s$/, '') === row.servingUnit.replace(/s$/, '') &&
    keys.every(key => Math.abs((spec[key] ?? 0) - (row[key] ?? 0) * spec.quantity / row.servingQuantity) < 0.01));
  const unsupported = !isTrusted && spec.sourceType && spec.sourceType !== 'AI_ESTIMATE';
  const sourceType = isTrusted ? 'OFFICIAL_RESTAURANT' : 'AI_ESTIMATE';

  return {
    food_name: spec.label,
    quantity: spec.quantity,
    unit: spec.unit,
    calories: Number(spec.calories.toFixed(1)),
    protein: Number(spec.protein.toFixed(1)),
    carbs: Number(spec.carbs.toFixed(1)),
    fat: Number(spec.fat.toFixed(1)),
    fiber: Number((spec.fiber ?? 0).toFixed(1)),
    sugar: Number((spec.sugar ?? 0).toFixed(1)),
    sodium: Number((spec.sodium ?? 0).toFixed(1)),
    notes: unsupported ? [spec.notes, 'Estimated from a typical serving without a verified record.'].filter(Boolean).join(' ') : spec.notes ?? (isTrusted ? `Matched from ${spec.sourceName ?? 'trusted nutrition reference'}.` : 'Fallback estimate from common nutrition references. Confirm details if needed.'),
    is_trusted: isTrusted,
    source_type: sourceType,
    source_name: unsupported ? 'MacroMesh common-food fallback' : spec.sourceName ?? 'MacroMesh common-food fallback',
    confidence_label: isTrusted ? 'Verified' : 'Estimated',
    match_type: isTrusted ? 'exact_restaurant' : 'ai_estimate',
    matched_query: spec.key,
    original_user_text: originalText,
    provider_used: isTrusted ? 'local-verified-catalog' : spec.sourceType === 'OFFICIAL_RESTAURANT' ? 'menu-estimate' : null,
    used_ai_fallback: !isTrusted,
    catalog_food_id: isTrusted ? spec.catalogId : null,
  };
}

export function dedupeParsedItems(items: ParsedFoodItem[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = normalizeText(`${item.food_name}:${item.unit}`);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function getKnownItemOrderIndex(item: ParsedFoodItem, normalizedMessage: string) {
  const candidates = [
    item.matched_query,
    item.food_name,
    /\bwendy/i.test(item.food_name) && /sandwich/i.test(item.food_name) ? 'spicy chicken sandwich' : null,
    /\bfries?\b/i.test(item.food_name) ? 'medium fries' : null,
    /\bfairlife|core power/i.test(item.food_name) ? 'fairlife core power elite' : null,
    /\bdiet coke/i.test(item.food_name) ? 'diet coke' : null,
    /\bcoke zero/i.test(item.food_name) ? 'coke zero' : null,
    /\bchipotle/i.test(item.food_name) ? 'chipotle' : null,
  ]
    .filter((value): value is string => Boolean(value))
    .map(normalizeFoodText);

  const found = candidates
    .map((candidate) => normalizedMessage.indexOf(candidate))
    .filter((index) => index >= 0)
    .sort((left, right) => left - right)[0];

  return found ?? Number.MAX_SAFE_INTEGER;
}

function sortKnownEstimateItems(items: ParsedFoodItem[], message: string) {
  const normalizedMessage = normalizeFoodText(message);
  return [...items].sort((left, right) => getKnownItemOrderIndex(left, normalizedMessage) - getKnownItemOrderIndex(right, normalizedMessage));
}

/** Calories, protein, carbs, fat and sugar in a cup of each milk (USDA), so "2% milk" with cereal isn't whole milk. */
const milks: Array<[RegExp, string, number, number, number, number, number]> = [
  [/\b(?:2\s*%|2 percent|reduced[- ]fat)/i, 'Reduced fat milk', 122, 8, 12, 5, 12],
  [/\b(?:1\s*%|1 percent|low[- ]?fat)/i, 'Low fat milk', 102, 8, 12, 2, 12],
  [/\b(?:skim|non-?fat|fat[- ]free)\b/i, 'Skim milk', 83, 8, 12, 0, 12],
  [/\balmond milk\b/i, 'Almond milk', 40, 1, 1, 3, 0],
  [/\boat milk\b/i, 'Oat milk', 120, 3, 16, 5, 7],
  [/\bsoy milk\b/i, 'Soy milk', 100, 7, 8, 4, 6],
];

export function makeCerealMilkItem(message: string, quantity = 1) {
  const [, label, calories, protein, carbs, fat, sugar] = milks.find(([said]) => said.test(message)) ?? [null, 'Whole milk', 150, 8, 12, 8, 12] as const;
  return makeGenericEstimate(
    {
      key: label.toLowerCase(),
      label,
      quantity,
      unit: quantity === 1 ? 'cup' : 'cups',
      calories: calories * quantity,
      protein: protein * quantity,
      carbs: carbs * quantity,
      fat: fat * quantity,
      sugar: sugar * quantity,
      sodium: 120 * quantity,
      sourceName: `${label} common serving estimate`,
      sourceType: 'GENERIC_REFERENCE',
    },
    message,
  );
}

// Consume specific phrases before broad detectors can turn "chicken noodle soup"
// into chicken, or "oat milk latte" into oatmeal and milk.
const commonServings = catalogData.estimateOnly.servings.map(row => ({
  ...row, pattern: new RegExp(row.pattern), requires: row.requires ? new RegExp(row.requires) : null,
}));

export function extractCommonServings(text: string, message: string) {
  const items: ParsedFoodItem[] = [];
  const serving = (row: typeof commonServings[number]) => {
    const { pattern, label, unit, defaultCount, grams, calories, protein, carbs, fat } = row;
    const match = pattern.exec(text);
    if (!match) return;
    const prefix = text.slice(0, match.index);
    if (/\b(?:no|without|skip|hold|minus)\s+(?:the\s+)?$/.test(prefix)) return;
    const amount = prefix.match(/\b(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|half|quarter|three quarters?|an?)\s*(?:of\s+)?(?:an?\s+)?(cups?|slices?|oz|ounces?|grams?|g|tbsp|tablespoons?|tsp|teaspoons?|ml|fl oz|bowls?|handfuls?)?\s*(?:of\s+)?$/);
    const countedFruit = row.pieceGrams && amount && !amount[2];
    const stated = countedFruit ? row.pieceUnit! : normalizeQuantityUnit(amount?.[2]);
    const quantity = amount && (stated || !/^an?$/.test(amount[1])) ? parseCount(amount[1]) : defaultCount;
    const volume: Record<string, number> = { cup: 48, tbsp: 3, tsp: 1 };
    let unsupported = false;
    let factor = quantity;
    if (countedFruit) factor *= row.pieceGrams! / grams;
    else if (stated === 'g') factor /= grams;
    else if (stated === 'oz') factor *= 28.35 / grams;
    else if (stated && volume[stated] && volume[unit]) factor *= volume[stated] / volume[unit];
    else if (stated && volume[stated] && row.cupGrams) factor *= volume[stated] / 48 * row.cupGrams / grams;
    else if (stated && stated !== unit) {
      unsupported = true;
      factor = defaultCount;
    }
    const estimate = makeGenericEstimate({
      key: match[0], label, quantity, unit: stated || unit,
      calories: calories * factor, protein: protein * factor, carbs: carbs * factor, fat: fat * factor,
      notes: unsupported
        ? 'Please check the portion. I could not convert ' + stated + ' and used about ' + Math.round(factor * grams) + ' g instead.'
        : 'Estimated using about ' + Math.round(factor * grams) + ' g of ' + label.toLowerCase() + '.',
    }, message);
    items.push({ ...estimate, normalizedGrams: factor * grams, confidence_label: unsupported ? 'Needs Review' : 'Estimated' });
    text = prefix + ' | ' + text.slice(match.index + match[0].length);
  };
  for (const row of commonServings) {
    if (!row.requires || row.requires.test(text)) serving(row);
  }
  return { items, text };
}

export function estimateBroccoli(quantity: number, message: string) {
  return makeGenericEstimate({
    key: 'broccoli', label: 'Broccoli', quantity, unit: 'cup',
    calories: 55 * quantity, protein: 4 * quantity, carbs: 11 * quantity,
    fat: 0.5 * quantity, fiber: 5 * quantity, sugar: 2 * quantity, sodium: 60 * quantity,
    sourceName: 'Broccoli common serving estimate',
  }, message);
}

/**
 * "wendy's dave's single, large fries from mcdonalds": with both chains named, the fries belong to
 * the chain named in their own part of the message. Null when only one chain is named or it's unclear.
 */
function friesChain(said: string): 'wendys' | 'mcdonalds' | null {
  const chains = (text: string) => ({ wendys: /\bwendy'?s?\b/.test(text), mcdonalds: /\bmcdonald'?s?\b|\bmcd'?s\b/.test(text) });
  const all = chains(said);
  if (!all.wendys || !all.mcdonalds) return null;
  const part = said.split(/[,;+]|\b(?:and|plus|with)\b/).find((segment) => /\b(?:fries|fry)\b/.test(segment));
  const own = part ? chains(part) : null;
  if (own && own.wendys !== own.mcdonalds) return own.wendys ? 'wendys' : 'mcdonalds';
  // "wendy's dave's single and medium fries, big mac from mcdonalds": the chain named just before them.
  const before = said.slice(0, said.search(/\b(?:fries|fry)\b/));
  const lastAt = (pattern: RegExp) => Math.max(-1, ...[...before.matchAll(pattern)].map((match) => match.index ?? -1));
  const wendysAt = lastAt(/\bwendy'?s?\b/g);
  const mcdonaldsAt = lastAt(/\bmcdonald'?s?\b|\bmcd'?s\b/g);
  return wendysAt === mcdonaldsAt ? null : wendysAt > mcdonaldsAt ? 'wendys' : 'mcdonalds';
}

export function detectKnownFoodEstimates(message: string): ParsedFoodItem[] {
  const lower = normalizeKnownFoodTypos(message.toLowerCase());
  const input = lower.replace(/\bstir[\s-]*fr(?:y|ies|ied)\b/g, 'stir');
  const { items, text } = messageHasRestaurantCue(message) || messageHasPackagedBrandCue(message)
    ? { items: [] as ParsedFoodItem[], text: input }
    : extractCommonServings(normalizeQuantityNotation(normalizeLeadingDecimalText(input)), message);
  const normalized = normalizeFoodText(items.length ? text : input);
  const countWordPattern = 'one|two|three|four|five|six|seven|eight|nine|ten';
  const readCountBefore = (pattern: string, fallback = 1) => {
    const match = normalized.match(new RegExp(`\\b(\\d+(?:\\.\\d+)?|${countWordPattern})\\s*x?\\s*${pattern}\\b`));
    return match ? parseCount(match[1] ?? '1') : fallback;
  };
  const readPortionQuantity = (foodPattern: string, fallback = 1) => {
    const decimalPortion = normalizeQuantityNotation(lower).match(
      new RegExp(`\\b(\\d+\\.\\d+)\\s+(?:of\\s+)?(?:a\\s+|an\\s+)?${foodPattern}\\b`),
    );
    if (decimalPortion) return parseCount(decimalPortion[1]);

    const fractionMatch = lower.match(new RegExp(`\\b(\\d+)\\s*/\\s*(\\d+)\\s+(?:of\\s+)?(?:a\\s+|an\\s+)?${foodPattern}\\b`));
    if (fractionMatch) {
      const numerator = Number(fractionMatch[1]);
      const denominator = Number(fractionMatch[2]);
      if (Number.isFinite(numerator) && Number.isFinite(denominator) && denominator > 0) {
        return numerator / denominator;
      }
    }

    const halfMatch = normalized.match(new RegExp(`\\b(?:a\\s+)?half\\s+(?:of\\s+)?(?:a\\s+|an\\s+)?${foodPattern}\\b`));
    if (halfMatch) {
      return 0.5;
    }

    return readCountBefore(foodPattern, fallback);
  };

  const chipotleEstimate = detectChipotleBowlEstimate(message);
  if (chipotleEstimate) {
    items.push(chipotleEstimate);
  }

  const sliceMatch = normalized.match(/\b(\d+(?:\.\d+)?)\s+(?:slices?|pieces?)\s+(?:of\s+)?(?:little caesars\s+)?(?:pizza|pepperoni pizza|cheese pizza)\b/);
  const wordSliceMatch = normalized.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:slices?|pieces?)\s+(?:of\s+)?(?:little caesars\s+)?(?:pizza|pepperoni pizza|cheese pizza)\b/);
  const pizzaQuantity = sliceMatch ? Number(sliceMatch[1]) : wordSliceMatch ? parseCount(wordSliceMatch[1] ?? '1') : null;

  if (pizzaQuantity) {
    const isLittleCaesars = /\blittle caesars?\b/.test(normalized);
    items.push(
      makeGenericEstimate(
        {
          key: 'pizza',
          label: isLittleCaesars ? 'Little Caesars pizza' : 'slices of pizza',
          quantity: pizzaQuantity,
          unit: pizzaQuantity === 1 ? 'slice' : 'slices',
          ...recipeEstimate('pizza', pizzaQuantity),
          sourceName: isLittleCaesars ? 'Little Caesars-style fallback estimate' : 'Generic pizza slice fallback estimate',
        },
        message,
      ),
    );
  }

  if (!pizzaQuantity && /\b(?:a\s+)?(?:whole|entire)\s+(?:little caesars\s+|cheese\s+|pepperoni\s+)?(?:pizza|pie)\b/.test(normalized)) {
    const isLittleCaesars = /\blittle caesars?\b/.test(normalized);
    items.push(
      makeGenericEstimate(
        {
          key: 'whole pizza',
          label: isLittleCaesars ? 'Little Caesars pizza' : 'Pizza',
          quantity: 1,
          unit: 'pizza',
          ...recipeEstimate('whole pizza', 1),
          sourceName: isLittleCaesars ? 'Little Caesars-style fallback estimate' : 'Generic whole pizza fallback estimate',
        },
        message,
      ),
    );
  }

  if (!pizzaQuantity && !/\b(?:whole|entire|little caesars?)\b/.test(normalized) && /\bpizza\b/.test(normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'pizza',
          label: 'slices of pizza',
          quantity: 1,
          unit: 'slice',
          ...recipeEstimate('pizza', 1),
          sourceName: 'Generic pizza slice fallback estimate',
        },
        message,
      ),
    );
  }

  if (/\bcinnamon toast crunch\b|\bcereal\b/.test(normalized)) {
    const bowlMatch = normalized.match(/\b(\d+(?:\.\d+)?|\.\d+|one|two|three|four|five|half|a half)\s+(?:bowls?|cups?)\b/);
    const quantity = bowlMatch ? parseCount(bowlMatch[1] ?? '1') : 1;
    const isCinnamonToastCrunch = /\bcinnamon toast crunch\b/.test(normalized);
    const hasWholeMilk = /\bwhole milk\b/.test(normalized);
    const hasMilk = hasWholeMilk || /\bmilk\b/.test(normalized);
    items.push(
      makeGenericEstimate(
        {
          key: 'cereal',
          label: isCinnamonToastCrunch ? 'Cinnamon Toast Crunch cereal' : 'Cereal',
          quantity,
          unit: quantity === 1 ? 'bowl' : 'bowls',
          calories: (isCinnamonToastCrunch ? 170 : 140) * quantity,
          protein: (isCinnamonToastCrunch ? 2 : 4) * quantity,
          carbs: (isCinnamonToastCrunch ? 33 : 28) * quantity,
          fat: (isCinnamonToastCrunch ? 4 : 2) * quantity,
          fiber: 2 * quantity,
          sugar: (isCinnamonToastCrunch ? 12 : 6) * quantity,
          sodium: (isCinnamonToastCrunch ? 230 : 180) * quantity,
          sourceName: isCinnamonToastCrunch ? 'Cinnamon Toast Crunch common serving estimate' : 'Cereal common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );

    if (hasMilk) {
      items.push(makeCerealMilkItem(message, quantity));
    }
  }

  if (/\b(?:oatmeal|oats?)\b/.test(normalized)) {
    const cupMatch = normalized.match(/\b(\d+(?:\.\d+)?|\.\d+|half|a half|one|two|three)\s+cups?\s+(?:of\s+)?(?:oatmeal|oats?)\b/);
    const packetMatch = normalized.match(/\b(\d+(?:\.\d+)?|a|an|one|two|three)\s+(?:packets?|servings?)\s+(?:of\s+)?(?:(?:instant|flavored|maple|brown sugar|apple cinnamon|plain|quaker)\s+){0,3}(?:oatmeal|oats?)\b/);
    const quantity = cupMatch ? parseCount(cupMatch[1] ?? '1') : packetMatch ? parseCount(packetMatch[1] ?? '1') : 1;
    const unit = cupMatch ? 'cup' : packetMatch ? 'packet' : 'serving';

    // "1/2 cup oats" or "overnight oats" measures dry rolled oats (about 300 kcal a cup). "oatmeal" is cooked (166 a cup).
    const dryOats = (/\boats\b/.test(normalized) && !/\b(?:oatmeal|cooked)\b/.test(normalized)) || /\b(?:dry|raw|uncooked)\b/.test(normalized);
    const perUnit = dryOats && unit === 'cup' ? 2 : 1;
    if (!packetMatch && !dryOats && !/\b(?:flavored|instant)\b/.test(normalized)) items.push(cupReference(173905, quantity, 'Oatmeal', message));
    else items.push(
      makeGenericEstimate(
        {
          key: 'oatmeal',
          label: dryOats ? 'Rolled oats (dry)' : 'Oatmeal',
          quantity,
          unit,
          calories: quantity * 150 * perUnit,
          protein: quantity * 5 * perUnit,
          carbs: quantity * 27 * perUnit,
          fat: quantity * 3 * perUnit,
          fiber: quantity * 4 * perUnit,
          sugar: quantity * 1 * perUnit,
          sodium: dryOats ? 0 : quantity * 115,
          sourceName: 'Oatmeal common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\bblueberr(?:y|ies)\b/.test(normalized)) {
    const quantity = /\b(?:some|handful)\b/.test(normalized) ? 0.5 : 1;
    if (!/\b(?:dried|sweetened|frozen)\b/.test(normalized)) items.push(cupReference(171711, quantity, 'Blueberries', message));
    else items.push(
      makeGenericEstimate(
        {
          key: 'blueberries',
          label: 'Blueberries',
          quantity,
          unit: 'cup',
          calories: quantity * 85,
          protein: quantity * 1,
          carbs: quantity * 21,
          fat: quantity * 0.5,
          fiber: quantity * 3.5,
          sugar: quantity * 15,
          sodium: quantity * 1,
          sourceName: 'Blueberry common serving reference',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (recipeMatches('greek yogurt', normalized)) {
    const isPlain = /\bplain\b/.test(normalized);
    const serving = parseLeadingServingFood(message);
    const quantity = serving?.unit === 'serving' ? serving.quantity : 1;
    items.push(
      makeGenericEstimate(
        {
          key: 'greek yogurt',
          label: isPlain ? 'Plain Greek yogurt' : 'Greek yogurt',
          quantity,
          unit: quantity === 1 ? 'serving' : 'servings',
          ...recipeEstimate('greek yogurt', quantity),
        },
        message,
      ),
    );
  }

  if (/\bgranola\b/.test(normalized)) {
    const quantity = readCountBefore('(?:cups?\\s+(?:of\\s+)?)?granola', 1);
    items.push(
      makeGenericEstimate(
        {
          key: 'granola',
          label: 'Granola',
          quantity,
          unit: quantity === 1 ? 'serving' : 'servings',
          calories: 140 * quantity,
          protein: 3 * quantity,
          carbs: 24 * quantity,
          fat: 5 * quantity,
          fiber: 3 * quantity,
          sugar: 7 * quantity,
          sodium: 35 * quantity,
          sourceName: 'Granola common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  // Egg whites are their own food: USDA egg white, raw, 17 kcal per large white (33 g), 126 kcal per cup (243 g).
  if (/\begg whites?\b/.test(normalized)) {
    const cups = normalized.match(new RegExp(`\\b(\\d+(?:\\.\\d+)?|${countWordPattern}|half|1 2|a)\\s*(?:an?\\s+)?(?:cups?|c)\\s+(?:of\\s+)?(?:liquid\\s+)?egg whites?\\b`));
    const cupCount = cups ? (cups[1] === 'half' || cups[1] === '1 2' ? 0.5 : cups[1] === 'a' ? 1 : parseCount(cups[1] ?? '1')) : 0;
    const whites = cupCount ? 0 : readCountBefore('(?:large\\s+)?egg whites?', 1);
    items.push(
      makeGenericEstimate(
        cupCount
          ? { key: 'egg_whites', label: 'Egg whites', quantity: cupCount, unit: cupCount === 1 ? 'cup' : 'cups', calories: cupCount * 126, protein: cupCount * 26, carbs: cupCount * 1.8, fat: cupCount * 0.4, sodium: cupCount * 403, sourceName: 'Egg white common serving estimate' }
          : { key: 'egg_whites', label: 'Egg whites', quantity: whites, unit: whites === 1 ? 'egg white' : 'egg whites', calories: whites * 17, protein: whites * 3.6, carbs: whites * 0.2, fat: whites * 0.1, sodium: whites * 55, sourceName: 'Egg white common serving estimate' },
        message,
      ),
    );
  }

  // A large yolk is 17 g and 55 kcal in USDA. "2 egg yolks" had been 2 whole eggs.
  if (/\begg yolks?\b/.test(normalized)) {
    const yolks = readCountBefore('(?:large\\s+)?egg yolks?', 1);
    items.push(makeGenericEstimate({ key: 'egg_yolks', label: 'Egg yolks', quantity: yolks, unit: yolks === 1 ? 'egg yolk' : 'egg yolks', calories: yolks * 55, protein: yolks * 2.7, carbs: yolks * 0.6, fat: yolks * 4.5, sodium: yolks * 8, sourceName: 'Egg yolk common serving estimate' }, message));
  }

  const withoutWhites = normalized.replace(/\b(?:\d+(?:\.\d+)?\s*|(?:one|two|three|four|five|six|seven|eight|nine|ten)\s+)?(?:large\s+)?egg (?:whites?|yolks?)\b/g, ' ');
  if (recipeMatches('eggs', withoutWhites)) {
    const eggCount = withoutWhites.match(new RegExp(`\\b(\\d+(?:\\.\\d+)?|${countWordPattern})\\s*x?\\s*(?:(?:scrambled|fried|(?:hard )?boiled|large|small|medium)\\s+)?eggs?\\b`));
    const quantity = eggCount ? parseCount(eggCount[1] ?? '1') : 1;
    const isScrambled = /\bscrambled eggs?\b/.test(normalized);
    items.push(
      makeGenericEstimate(
        {
          key: 'eggs',
          label: isScrambled ? 'Scrambled eggs' : /\bboiled eggs?\b/.test(normalized) ? 'Boiled eggs' : 'Eggs',
          quantity,
          unit: quantity === 1 ? 'egg' : 'eggs',
          ...recipeEstimate('eggs', quantity),
          sourceName: 'Egg common serving estimate',
        },
        message,
      ),
    );
  }

  if (/\btoast\b/.test(normalized)) {
    const quantity = readCountBefore('(?:(?:slices?|pieces?)\\s+(?:of\\s+)?)?toast', 1);
    // "toast with butter" gets its own butter row below; only "buttered toast" carries the butter in the toast.
    const isButtered = /\bbuttered toast\b/.test(normalized) && !/(?<!peanut\s)\bbutter\b/.test(normalized);
    const isSourdough = /\bsourdough\b/.test(normalized);
    items.push(
      makeGenericEstimate(
        {
          key: isSourdough ? 'sourdough toast' : 'toast',
          label: isSourdough ? 'Sourdough toast' : isButtered ? 'Buttered toast' : 'Toast',
          quantity,
          unit: quantity === 1 ? 'slice' : 'slices',
          calories: quantity * (isButtered ? 150 : 100),
          protein: quantity * 4,
          carbs: quantity * 19,
          fat: quantity * (isButtered ? 6 : 1),
          fiber: quantity * 1.5,
          sugar: quantity * 2,
          sodium: quantity * (isButtered ? 190 : 150),
          sourceName: 'Toast common serving estimate',
        },
        message,
      ),
    );
  }

  if (recipeMatches('turkey sausage', normalized)) {
    const quantity = readCountBefore('(?:turkey\\s+)?sausage(?:\\s+links?|\\s+patties?)?', 2);
    items.push(
      makeGenericEstimate(
        {
          key: 'turkey sausage',
          label: 'Turkey sausage',
          quantity,
          unit: quantity === 1 ? 'link' : 'links',
          ...recipeEstimate('turkey sausage', quantity),
          sourceName: 'Turkey sausage common serving estimate',
        },
        message,
      ),
    );
  }

  if (/\bdiet coke\b|\bdiet cooe\b/.test(normalized)) {
    const row = findCatalogFoodById('diet_coke_can');
    if (row?.active) items.push({
      ...scaleCatalogFood(row, 1, row.servingUnit), original_user_text: message,
    });
  }

  if (/\bcoke zero\b|\bzero sugar coke\b/.test(normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'coke zero',
          label: 'Coke Zero',
          quantity: 1,
          unit: 'can',
          calories: 0,
          protein: 0,
          carbs: 0,
          fat: 0,
          sugar: 0,
          sodium: 40,
          sourceName: 'Coca-Cola nutrition reference',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\bcoke\b/.test(normalized) && !/\b(?:coke zero|zero sugar coke|diet coke)\b/.test(normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'coke',
          label: 'Coke',
          quantity: 1,
          unit: 'can',
          calories: 140,
          protein: 0,
          carbs: 39,
          fat: 0,
          sugar: 39,
          sodium: 45,
          sourceName: 'Coca-Cola common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\bmcdoubles?\b|\bmc doubles?\b/.test(normalized)) {
    const quantity = readCountBefore('(?:mc\\s*double|mcdouble)s?', 1);
    const row = findCatalogFoodById('mcdonalds_mcdouble');
    if (row?.active) items.push({
      ...scaleCatalogFood(row, quantity, row.servingUnit),
      food_name: quantity === 1 ? 'McDouble' : 'McDoubles', original_user_text: message,
    });
  }

  if (/\bbig mac\b|\bbigmac\b/.test(normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'big mac',
          label: "McDonald's Big Mac",
          quantity: 1,
          unit: 'burger',
          ...menuMacros('mcdonalds_big_mac'),
          sourceName: "McDonald's official nutrition",
          catalogId: 'mcdonalds_big_mac', sourceType: 'OFFICIAL_RESTAURANT',
        },
        message,
      ),
    );
  }

  if (/\bburgers?\b/.test(normalized) && !/\b(?:mcdouble|mc double|big mac|bigmac|cheeseburger)\b/.test(normalized)) {
    const quantity = readPortionQuantity('burgers?', 1);
    const withoutBun = /\b(?:no|without(?: the| a)?|hold the)\s+bun\b|\bbunless\b|\blettuce[- ]wrap(?:ped)?\b|\bprotein[- ]style\b/.test(normalized);
    items.push(
      makeGenericEstimate(
        {
          key: 'burger',
          label: withoutBun ? 'Burger without bun' : quantity === 1 ? 'Burger' : 'Burgers',
          quantity,
          unit: quantity === 1 ? 'burger' : 'burgers',
          calories: (withoutBun ? 320 : 430) * quantity,
          protein: 24 * quantity,
          carbs: (withoutBun ? 4 : 33) * quantity,
          fat: (withoutBun ? 24 : 23) * quantity,
          fiber: (withoutBun ? 0 : 2) * quantity,
          sugar: (withoutBun ? 1 : 6) * quantity,
          sodium: 640 * quantity,
          sourceName: withoutBun ? 'Bunless burger common serving estimate' : 'Burger common serving estimate',
        },
        message,
      ),
    );
  }

  if (/\bbeans?\b/.test(normalized) && /\b(?:can|cans|canned)\b/.test(normalized)) {
    const countMatch =
      normalized.match(new RegExp(`\\b(\\d+(?:\\.\\d+)?|${countWordPattern})\\s+cans?\\s+(?:of\\s+)?beans?\\b`))
      ?? normalized.match(new RegExp(`\\b(\\d+(?:\\.\\d+)?|${countWordPattern})\\s+canned\\s+beans?\\b`));
    const quantity = countMatch ? parseCount(countMatch[1] ?? '1') : 1;
    const beanLabel = /\bblack beans?\b/.test(normalized)
      ? 'Black beans'
      : /\bpinto beans?\b/.test(normalized)
        ? 'Pinto beans'
        : 'Beans';

    items.push(
      makeGenericEstimate(
        {
          key: 'canned beans',
          label: beanLabel,
          quantity,
          unit: quantity === 1 ? 'can' : 'cans',
          calories: quantity * 300,
          protein: quantity * 18,
          carbs: quantity * 54,
          fat: quantity * 2,
          fiber: quantity * 14,
          sugar: quantity * 3,
          sodium: quantity * 900,
          sourceName: 'Canned beans common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (recipeMatches('turkey bacon', normalized)) {
    const quantity = readCountBefore('(?:slices?|pieces?|strips?)\\s+(?:of\\s+)?turkey\\s+bacon|turkey\\s+bacon', 2);
    items.push(
      makeGenericEstimate(
        {
          key: 'turkey bacon',
          label: 'Turkey bacon',
          quantity,
          unit: quantity === 1 ? 'slice' : 'slices',
          ...recipeEstimate('turkey bacon', quantity),
          sourceName: 'Turkey bacon common serving estimate',
        },
        message,
      ),
    );
  }

  if (recipeMatches('bacon', normalized)) {
    const serving = parseLeadingServingFood(message);
    const quantity = serving?.unit && /^(?:slice|piece)$/.test(serving.unit)
      ? serving.quantity
      : readCountBefore('(?:slices?|pieces?)\\s+(?:of\\s+)?bacon|bacon', 2);
    const unit = serving?.unit === 'piece'
      ? quantity === 1 ? 'piece' : 'pieces'
      : quantity === 1 ? 'slice' : 'slices';
    items.push(
      makeGenericEstimate(
        {
          key: 'bacon',
          label: 'Bacon',
          quantity,
          unit,
          ...recipeEstimate('bacon', quantity),
          sourceName: 'Bacon common serving estimate',
        },
        message,
      ),
    );
  }

  if (/\b(?:chicken\s+)?tacos?\b|\btacos?\s+(?:with\s+)?chicken\b/.test(normalized)) {
    const quantity = readPortionQuantity('(?:chicken\\s+)?tacos?', 1);
    items.push(
      makeGenericEstimate(
        {
          key: 'chicken tacos',
          label: /chicken/.test(normalized) ? 'Chicken tacos' : quantity === 1 ? 'Taco' : 'Tacos',
          quantity,
          unit: quantity === 1 ? 'taco' : 'tacos',
          calories: 210 * quantity,
          protein: (/chicken/.test(normalized) ? 14 : 8) * quantity,
          carbs: 22 * quantity,
          fat: 8 * quantity,
          fiber: 3 * quantity,
          sugar: 2 * quantity,
          sodium: 420 * quantity,
          sourceName: 'Taco common serving estimate',
        },
        message,
      ),
    );
  }

  if (/\bchicken tenders?\b/.test(normalized)) {
    const quantity = readCountBefore('(?:air\\s+fried\\s+|homemade\\s+)?chicken tenders?', 3);
    const isAirFried = /\bair fried\b/.test(normalized);
    const label = `${isAirFried ? 'Air fried ' : ''}${/\bhomemade\b/.test(normalized) ? 'homemade ' : ''}chicken tenders`
      .replace(/^./, (char) => char.toUpperCase())
      .replace(/\s+/g, ' ')
      .trim();
    items.push(
      makeGenericEstimate(
        {
          key: 'chicken tenders',
          label,
          quantity,
          unit: quantity === 1 ? 'tender' : 'tenders',
          calories: (isAirFried ? 70 : 95) * quantity,
          protein: 8 * quantity,
          carbs: (isAirFried ? 5 : 7) * quantity,
          fat: (isAirFried ? 3 : 5) * quantity,
          sodium: 230 * quantity,
          sourceName: 'Chicken tenders common serving estimate',
        },
        message,
      ),
    );
  }

  if (/\b(?:fried|grilled)?\s*chicken sandwich\b|\bchicken sandwich\b/.test(normalized) && !/\b(?:wendy|mcdonald|chick[-\s]*fil[-\s]*a|popeyes)\b/.test(normalized)) {
    const isGrilled = /\bgrilled\b/.test(normalized);
    const isFried = /\bfried\b/.test(normalized) || !isGrilled;
    items.push(
      makeGenericEstimate(
        {
          key: isGrilled ? 'grilled chicken sandwich' : 'fried chicken sandwich',
          label: isGrilled ? 'Grilled chicken sandwich' : isFried ? 'Fried chicken sandwich' : 'Chicken sandwich',
          quantity: 1,
          unit: 'sandwich',
          calories: isGrilled ? 390 : 490,
          protein: isGrilled ? 29 : 26,
          carbs: isGrilled ? 44 : 46,
          fat: isGrilled ? 10 : 21,
          fiber: 2,
          sugar: 6,
          sodium: isGrilled ? 900 : 1080,
          sourceName: 'Chicken sandwich common serving estimate',
        },
        message,
      ),
    );
  }

  if (/\bchicken\b/.test(normalized) && !/\b(?:chipotle|wendy|sandwich|nuggets?|fried|grilled|chicken breast|tacos?|tenders?)\b/.test(normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'chicken',
          label: 'Chicken',
          quantity: 1,
          unit: 'serving',
          calories: 220,
          protein: 36,
          carbs: 0,
          fat: 8,
          sodium: 120,
          sourceName: 'Chicken common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\b(?:grilled chicken|chicken breast)\b/.test(normalized) && !/\bsandwich\b/.test(normalized)) {
    const cupMatch = normalized.match(/\b(\d+(?:\.\d+)?|\.\d+|one|two|three|four|five|half|a half)\s+cups?\s+(?:of\s+)?(?:grilled chicken|chicken breast)\b/);
    const ounceMatch = normalized.match(/\b(\d+(?:\.\d+)?|\.\d+|one|two|three|four|five|six|seven|eight)\s*(?:oz|ounces?)\s+(?:of\s+)?(?:grilled chicken|chicken breast)\b/);
    const gramMatch = normalized.match(/\b(\d+(?:\.\d+)?|\.\d+)\s*(?:g|grams?)\s+(?:of\s+)?(?:grilled chicken|chicken breast)\b/);
    const quantity = cupMatch ? parseCount(cupMatch[1] ?? '1') : ounceMatch ? parseCount(ounceMatch[1] ?? '4') : gramMatch ? Number(gramMatch[1]) : 1;
    const unit = cupMatch ? (quantity === 1 ? 'cup' : 'cups') : ounceMatch ? 'oz' : gramMatch ? 'g' : 'serving';
    const multiplier = cupMatch ? quantity : ounceMatch ? quantity / 4 : gramMatch ? quantity / 112 : quantity;

    if (cupMatch) items.push(cupReference(171477, quantity, 'Grilled chicken breast', message));
    else items.push(
      makeGenericEstimate(
        {
          key: 'grilled chicken',
          label: 'Grilled chicken breast',
          quantity,
          unit,
          calories: 185 * multiplier,
          protein: 35 * multiplier,
          carbs: 0,
          fat: 4 * multiplier,
          sodium: 110 * multiplier,
          sourceName: 'Grilled chicken common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\bsalmon\b/.test(normalized)) {
    const ounceMatch = normalized.match(/\b(\d+(?:\.\d+)?|\.\d+|one|two|three|four|five|six|seven|eight)\s*(?:oz|ounces?)\s+(?:of\s+)?salmon\b/);
    const quantity = ounceMatch ? parseCount(ounceMatch[1] ?? '4') : 1;
    const multiplier = ounceMatch ? quantity / 4 : quantity;

    items.push(
      makeGenericEstimate(
        {
          key: 'salmon',
          label: 'Salmon',
          quantity,
          unit: ounceMatch ? 'oz' : 'serving',
          calories: 240 * multiplier,
          protein: 30 * multiplier,
          carbs: 0,
          fat: 13 * multiplier,
          sodium: 75 * multiplier,
          sourceName: 'Salmon common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\bturkey sandwich\b|\bsandwich\b.*\bturkey\b|\bturkey\b.*\bsandwich\b/.test(normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'turkey sandwich',
          label: 'Turkey sandwich',
          quantity: 1,
          unit: 'sandwich',
          calories: 360,
          protein: 28,
          carbs: 36,
          fat: 10,
          fiber: 4,
          sugar: 5,
          sodium: 900,
          sourceName: 'Turkey sandwich common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\bavocado\b/.test(normalized)) {
    const quantity = /\bhalf\s+(?:an?\s+)?avocado\b/.test(normalized) ? 0.5 : readCountBefore('avocados?', 1);
    items.push(
      makeGenericEstimate(
        {
          key: 'avocado',
          label: 'Avocado',
          quantity,
          unit: quantity === 1 ? 'avocado' : 'avocados',
          calories: 240 * quantity,
          protein: 3 * quantity,
          carbs: 13 * quantity,
          fat: 22 * quantity,
          fiber: 10 * quantity,
          sugar: 1 * quantity,
          sodium: 10 * quantity,
          sourceName: 'Avocado common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\bsalsa\b/.test(normalized) && !/\bchipotle\b/.test(normalized) && !/\bcorn salsa\b|\bgreen salsa\b/.test(normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'salsa',
          label: 'Salsa',
          quantity: 1,
          unit: 'serving',
          calories: 20,
          protein: 1,
          carbs: 4,
          fat: 0,
          fiber: 1,
          sugar: 2,
          sodium: 250,
          sourceName: 'Salsa common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (recipeMatches('orange juice', normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'orange juice',
          label: 'Orange juice',
          quantity: 1,
          unit: 'glass',
          ...recipeEstimate('orange juice', 1),
          sourceName: 'Orange juice common serving estimate',
        },
        message,
      ),
    );
  }

  // 8 fl oz of 100% apple juice (USDA FDC 173933: 46 kcal per 100 g, 248 g per cup).
  if (/\bapple juice\b/.test(normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'apple juice',
          label: 'Apple juice',
          quantity: 1,
          unit: 'glass',
          calories: 114, protein: 0.2, carbs: 28, fat: 0.3, fiber: 0.5, sugar: 24, sodium: 10,
          sourceName: 'Apple juice common serving estimate',
        },
        message,
      ),
    );
  }

  // A plain Starbucks latte. Chai, matcha and other flavored lattes are their own menu items.
  if (/\bstarbucks\b/.test(normalized) && /\blatte\b/.test(normalized)
    && !/\b(?:chai|matcha|london|fog|pumpkin|gingerbread|sugar cookie|pistachio|lavender|cinnamon|caramel|vanilla|brulee|tiramisu|pecan|coconut|protein|oat|almond|soy|blonde|mocha|eggnog|chestnut|toffee|honey)\b/.test(normalized)) {
    const size = /\bventi\b/.test(normalized) ? 'venti' : /\btall\b/.test(normalized) ? 'tall' : 'grande';
    const iced = /\biced\b/.test(normalized);
    const catalogId = `starbucks_${iced ? 'iced_' : ''}latte_${size}`;
    items.push(
      makeGenericEstimate(
        {
          key: `starbucks ${iced ? 'iced ' : ''}latte ${size}`,
          label: `Starbucks ${iced ? 'Iced ' : ''}Caffe Latte ${size[0].toUpperCase()}${size.slice(1)}`,
          quantity: 1,
          unit: size,
          ...menuMacros(catalogId),
          sourceName: 'Starbucks official nutrition',
          catalogId, sourceType: 'OFFICIAL_RESTAURANT',
          matchType: 'exact_restaurant',
        },
        message,
      ),
    );
  }

  if (/\bcoffee\b/.test(normalized) && !/\bstarbucks\b/.test(normalized)) {
    // Name the add-in the person said: "coffee with oat milk" is not coffee with cream. About 1/4 cup of milk or 2 tbsp of cream.
    const addIn = coffeeAddIn(normalized);
    items.push(
      makeGenericEstimate(
        {
          key: 'coffee',
          label: addIn ? `Coffee with ${addIn.name}` : 'Coffee',
          quantity: 1,
          unit: 'cup',
          calories: 5 + (addIn?.calories ?? 0),
          protein: addIn?.protein ?? 0,
          carbs: addIn?.carbs ?? 0,
          fat: addIn?.fat ?? 0,
          sugar: addIn?.sugar ?? 0,
          sodium: 5,
          sourceName: 'Coffee common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\bwhole milk\b/.test(normalized) && !/\bcereal\b/.test(normalized)) {
    items.push(makeCerealMilkItem(message, 1));
  }

  if (/\bmilk\b/.test(normalized) && !/\bwhole milk\b/.test(normalized) && !/\b(?:cereal|coffee|smoothies?)\b/.test(normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'milk',
          // "soy milk" is soy milk, not cow's milk. Per cup; plain cow's milk is 2%.
          ...milkKind(normalized),
          quantity: 1,
          unit: 'cup',
          sourceName: 'Milk common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\b(?:broccoli|brocolli)\b/.test(normalized)) {
    const quantity = readPortionQuantity('(?:cups?\\s+(?:of\\s+)?)?(?:broccoli|brocolli)');
    items.push(estimateBroccoli(quantity, message));
  }

  if (recipeMatches('hash browns', normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'hash browns',
          label: 'Hash browns',
          quantity: 1,
          unit: 'serving',
          ...recipeEstimate('hash browns', 1),
          sourceName: 'Hash browns common serving estimate',
        },
        message,
      ),
    );
  }

  if (/\b(?:wendys|wendy s)\b/.test(normalized) && /\bspicy chicken sandwich\b/.test(normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'wendys spicy chicken sandwich',
          label: "Wendy's Spicy Chicken Sandwich",
          quantity: 1,
          unit: 'sandwich',
          ...menuMacros('wendys_spicy_chicken_sandwich'),
          sourceName: "Wendy's official nutrition",
          catalogId: 'wendys_spicy_chicken_sandwich', sourceType: 'OFFICIAL_RESTAURANT',
        },
        message,
      ),
    );
  }

  if (/\b(?:wendys|wendy s)\b/.test(normalized) && /\b(?:fries|fry)\b/.test(normalized) && friesChain(lower) !== 'mcdonalds') {
    const isMedium = /\bmedium\b/.test(normalized);
    items.push(
      makeGenericEstimate(
        {
          key: 'wendys fries',
          label: isMedium ? "Wendy's medium fries" : "Wendy's fries",
          quantity: 1,
          unit: isMedium ? 'medium order' : 'order',
          calories: isMedium ? 350 : 320,
          protein: isMedium ? 5 : 4,
          carbs: isMedium ? 48 : 43,
          fat: isMedium ? 16 : 15,
          fiber: 5,
          sugar: 0,
          sodium: isMedium ? 520 : 470,
          sourceName: "Wendy's fries common serving estimate",
        },
        message,
      ),
    );
  }

  if (/\bmcdonald'?s?\b/.test(normalized) && /\b(?:fries|fry)\b/.test(normalized) && friesChain(lower) !== 'wendys') {
    const size = /\blarge\b/.test(normalized) ? 'large' : /\bsmall\b/.test(normalized) ? 'small' : 'medium';
    const catalogId = size === 'medium' ? 'mcdonalds_fries' : `mcdonalds_fries_${size}`;
    items.push(
      makeGenericEstimate(
        {
          key: 'mcdonalds fries',
          label: `McDonald's ${size} fries`,
          quantity: 1,
          unit: `${size} order`,
          // McDonald's US World Famous Fries, one catalog row per size.
          ...menuMacros(catalogId),
          sourceName: "McDonald's official nutrition",
          catalogId, sourceType: 'OFFICIAL_RESTAURANT',
        },
        message,
      ),
    );
  }

  if (!/\b(?:wendys|wendy s|mcdonald'?s?)\b/.test(normalized) && /\b(?:fries|fry)\b/.test(normalized)) {
    const isMedium = /\bmedium\b/.test(normalized);
    const isLarge = /\blarge\b/.test(normalized);
    const isSmall = /\bsmall\b/.test(normalized);
    const quantity = readCountBefore('(?:medium\\s+|large\\s+|small\\s+)?(?:fries|fry)', 1);
    const orderCalories = isLarge ? 480 : isMedium ? 340 : isSmall ? 230 : 320;
    const orderProtein = isLarge ? 6 : isSmall ? 3 : 4;
    const orderCarbs = isLarge ? 66 : isMedium ? 44 : isSmall ? 30 : 42;
    const orderFat = isLarge ? 23 : isMedium ? 16 : isSmall ? 11 : 15;
    const orderSodium = isLarge ? 560 : isMedium ? 420 : isSmall ? 290 : 390;
    items.push(
      makeGenericEstimate(
        {
          key: 'fries',
          label: isLarge ? 'Large fry' : isMedium ? 'Medium fries' : isSmall ? 'Small fries' : 'Fries',
          quantity,
          unit: isLarge ? 'large order' : isMedium ? 'medium order' : isSmall ? 'small order' : quantity === 1 ? 'order' : 'orders',
          calories: quantity * orderCalories,
          protein: quantity * orderProtein,
          carbs: quantity * orderCarbs,
          fat: quantity * orderFat,
          fiber: quantity * 4,
          sugar: 0,
          sodium: quantity * orderSodium,
          sourceName: 'Fries common serving estimate',
        },
        message,
      ),
    );
  }

  if (/\bchips?\b/.test(normalized) && /\bguac(?:amole)?\b/.test(normalized)) {
    const isChipotle = /\bchipotle\b/.test(normalized);
    items.push(
      makeGenericEstimate(
        {
          key: 'chips with guacamole',
          label: isChipotle ? 'Chipotle chips with guacamole' : 'Chips with guacamole',
          quantity: 1,
          unit: 'order',
          ...recipeEstimate('chips with guacamole', 1),
          sourceName: isChipotle ? 'Chipotle chips and guacamole estimate' : 'Chips and guacamole common estimate',
        },
        message,
      ),
    );
  }

  if (!/\bchips?\b/.test(normalized) && /\bguac(?:amole)?\b/.test(normalized)) {
    const isChipotle = /\bchipotle\b/.test(normalized);
    items.push(
      makeGenericEstimate(
        {
          key: 'guacamole',
          label: isChipotle ? 'Chipotle guacamole' : 'Guacamole',
          quantity: 1,
          unit: 'serving',
          ...recipeEstimate('guacamole', 1),
          sourceName: isChipotle ? 'Chipotle guacamole estimate' : 'Guacamole common serving estimate',
        },
        message,
      ),
    );
  }

  if (/\bcottage cheese\b/.test(normalized)) {
    const serving = parseLeadingServingFood(message);
    const gramMatch = lower.match(/\b(\d+(?:\.\d+)?)\s*(?:g|grams?)\b/) ?? lower.match(/\b(?:about|around)\s+(\d+(?:\.\d+)?)\b/);
    const grams = gramMatch ? Number(gramMatch[1]) : null;
    const isLowFat = /\blow fat\b|\blowfat\b|\b2%\b/.test(normalized);
    const isDaisy = /\bdaisy\b/.test(normalized);
    const cupQuantity = serving?.unit === 'cup' && serving.quantity > 0 ? serving.quantity : 0.5;
    const quantity = grams && Number.isFinite(grams) && grams > 0 ? grams : cupQuantity;
    const unit = grams && Number.isFinite(grams) && grams > 0 ? 'g' : 'cup';
    const multiplier = grams && Number.isFinite(grams) && grams > 0 ? grams / 113 : cupQuantity / 0.5;
    const label = `${isDaisy ? 'Daisy ' : ''}${isLowFat ? 'Low fat ' : ''}cottage cheese`
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^./, (char) => char.toUpperCase());

    items.push(
      makeGenericEstimate(
        {
          key: 'cottage cheese',
          label,
          quantity,
          unit,
          calories: 90 * multiplier,
          protein: 13 * multiplier,
          carbs: 4 * multiplier,
          fat: (isLowFat ? 2.5 : 5) * multiplier,
          sugar: 3 * multiplier,
          sodium: 350 * multiplier,
          sourceName: 'Cottage cheese common serving estimate',
        },
        message,
      ),
    );
  }

  if (recipeMatches('pickles', normalized)) {
    const countMatch = normalized.match(/\b(\d+(?:\.\d+)?)\s+pickles?\b/) ?? normalized.match(/\b(one|two|three|four|five|six|seven|eight|nine|ten)\s+pickles?\b/);
    const quantity = countMatch ? parseCount(countMatch[1] ?? '1') : 1;

    items.push(
      makeGenericEstimate(
        {
          key: 'pickles',
          label: 'Pickles',
          quantity,
          unit: quantity === 1 ? 'pickle' : 'pickles',
          ...recipeEstimate('pickles', quantity),
          sourceName: 'Pickle common serving estimate',
        },
        message,
      ),
    );
  }

  if (recipeMatches('banana', normalized)) {
    const quantity = readPortionQuantity('bananas?', 1);
    items.push(
      makeGenericEstimate(
        {
          key: 'banana',
          label: quantity === 1 ? 'Banana' : 'Bananas',
          quantity,
          unit: quantity === 1 ? 'banana' : 'bananas',
          ...recipeEstimate('banana', quantity),
          sourceName: 'Banana common serving estimate',
        },
        message,
      ),
    );
  }

  if (recipeMatches('apple', normalized)) {
    const quantity = readCountBefore('apples?', 1);
    items.push(
      makeGenericEstimate(
        {
          key: 'apple',
          label: quantity === 1 ? 'Apple' : 'Apples',
          quantity,
          unit: quantity === 1 ? 'apple' : 'apples',
          ...recipeEstimate('apple', quantity),
          sourceName: 'Apple common serving estimate',
        },
        message,
      ),
    );
  }

  if (/\bpeanut butter\b(?!\s+(?:and|&|n)\s+(?:jelly|jam)\b)/.test(normalized)) {
    const serving = parseLeadingServingFood(message);
    const spoonMatch = normalized.match(/\b(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\s+(tbsp|tablespoons?|tsp|teaspoons?)\s+(?:of\s+)?peanut butter\b/);
    const quantity = serving?.unit && /^(?:tbsp|tsp)$/.test(serving.unit)
      ? serving.quantity
      : spoonMatch ? parseCount(spoonMatch[1] ?? '1') : 1;
    const unit = serving?.unit && /^(?:tbsp|tsp)$/.test(serving.unit)
      ? serving.unit
      : normalizeQuantityUnit(spoonMatch?.[2]) ?? 'tbsp';
    const tablespoonEquivalent = unit === 'tsp' ? quantity / 3 : quantity;
    items.push(
      makeGenericEstimate(
        {
          key: 'peanut butter',
          label: 'Peanut butter',
          quantity,
          unit,
          calories: tablespoonEquivalent * 95,
          protein: tablespoonEquivalent * 4,
          carbs: tablespoonEquivalent * 3,
          fat: tablespoonEquivalent * 8,
          fiber: tablespoonEquivalent * 1,
          sugar: tablespoonEquivalent * 1,
          sodium: tablespoonEquivalent * 75,
          sourceName: 'Peanut butter common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (recipeMatches('whey protein powder', normalized)) {
    const serving = parseLeadingServingFood(message);
    const scoopMatch = normalized.match(/\b(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\s+scoops?\s+(?:of\s+)?(?:whey|protein powder)\b/);
    const quantity = serving?.unit === 'scoop'
      ? serving.quantity
      : scoopMatch ? parseCount(scoopMatch[1] ?? '1') : 1;
    const isWhey = /\bwhey\b/.test(normalized);

    items.push(
      makeGenericEstimate(
        {
          key: 'whey protein powder',
          label: isWhey ? 'Whey protein powder' : 'Protein powder',
          quantity,
          unit: quantity === 1 ? 'scoop' : 'scoops',
          ...recipeEstimate('whey protein powder', quantity),
          sourceName: isWhey ? 'Whey protein common serving estimate' : 'Protein powder common serving estimate',
        },
        message,
      ),
    );
  }

  if (/\brice cakes?\b/.test(normalized)) {
    const quantity = readCountBefore('rice cakes?', 1);
    const isQuaker = /\bquaker\b/.test(normalized);
    const isWhiteCheddar = /\bwhite cheddar\b/.test(normalized);
    const isCaramel = /\bcaramel\b/.test(normalized);
    const flavor = isWhiteCheddar ? 'White cheddar ' : isCaramel ? 'Caramel ' : '';
    items.push(
      makeGenericEstimate(
        {
          key: 'rice cakes',
          label: `${isQuaker ? 'Quaker ' : ''}${flavor}rice cakes`.replace(/^./, (char) => char.toUpperCase()),
          quantity,
          unit: quantity === 1 ? 'cake' : 'cakes',
          calories: quantity * (isWhiteCheddar ? 45 : 35),
          protein: quantity * 1,
          carbs: quantity * (isWhiteCheddar ? 9 : 7),
          fat: quantity * (isWhiteCheddar ? 1.5 : 0),
          fiber: quantity * 0.5,
          sodium: quantity * (isWhiteCheddar ? 100 : 15),
          sourceName: isQuaker ? 'Quaker-style rice cake estimate' : 'Rice cake common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\brice\b/.test(normalized) && !/\brice cakes?\b/.test(normalized) && !/\bchipotle\b/.test(normalized)) {
    const leadingServing = parseLeadingServingFood(message);
    const quantity = leadingServing?.unit === 'cup' && /^(?:cooked |white |brown |steamed |jasmine |basmati )*rice\b/i.test(leadingServing.foodText)
      ? leadingServing.quantity
      : readPortionQuantity('(?:cups?\\s+(?:of\\s+)?)?(?:cooked\\s+)?(?:white\\s+)?rice');
    const label = /\bcooked\b/.test(normalized)
      ? /\bwhite\b/.test(normalized) ? 'Cooked white rice' : 'Cooked rice'
      : /\bwhite\b/.test(normalized) ? 'White rice' : 'Rice';
    if (!/\b(?:uncooked|dry|wild|fried|cauliflower|jasmine|basmati|pilaf|jollof|biryani|spanish|pudding|flour|milk|noodles?|crackers?|crisps?|cereal|soup|vinegar|risotto)\b/.test(normalized)) items.push(cupReference(/\bbrown rice\b/.test(normalized) ? 169704 : 168878, quantity, label, message));
    else items.push(
      makeGenericEstimate(
        {
          key: label.toLowerCase(),
          label,
          quantity,
          unit: quantity === 1 ? 'cup' : 'cups',
          calories: 205 * quantity,
          protein: 4 * quantity,
          carbs: 45 * quantity,
          fat: 0.5 * quantity,
          sodium: 2 * quantity,
          sourceName: 'Rice common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\b(?:shakes?|core power)\b/.test(normalized) || (/\bfairlife\b/.test(normalized) && !/\bmilk\b/.test(normalized))) {
    const isElite = /\belite\b|\b42g\b|\b42\s*(?:gram|grams|g)\b/.test(normalized);
    const isFairlife = /\bfairlife\b|\bcore power\b/.test(normalized);
    const isChocolate = /\bchocolate\b/.test(normalized);
    const plan = isFairlife && !isElite && /\bshakes?\b/.test(normalized) && !/\bcore power\b|\b26\s*g/.test(normalized) && findCatalogFoodById('fairlife_protein_shake');
    if (plan) items.push({ ...scaleCatalogFood(plan, readCountBefore('(?:fairlife|shakes?)', 1), plan.servingUnit), ...(isChocolate ? { food_name: 'Fairlife chocolate protein shake' } : {}), original_user_text: message });
    else items.push(
      makeGenericEstimate(
        {
          key: isElite ? 'fairlife core power elite' : 'protein shake',
          label: isElite
            ? 'Fairlife Core Power Elite 42g Protein Shake'
            : isFairlife
              ? `Fairlife ${isChocolate ? 'chocolate ' : ''}protein shake`
              : 'Protein shake',
          quantity: 1,
          unit: 'bottle',
          calories: isElite ? 230 : 150,
          protein: isElite ? 42 : 30,
          carbs: isElite ? 8 : 4,
          fat: isElite ? 3.5 : 2.5,
          fiber: isElite ? 1 : 0,
          sugar: isElite ? 7 : 2,
          sodium: isElite ? 260 : 180,
          sourceName: isFairlife ? 'Fairlife nutrition reference' : 'Protein shake common serving estimate',
          sourceType: isFairlife ? 'GENERIC_REFERENCE' : 'AI_ESTIMATE',
          matchType: isFairlife ? 'exact_branded' : undefined,
        },
        message,
      ),
    );
  }

  if (/\bprotein bars?\b/.test(normalized) && !/\bquest\b/.test(normalized)) {
    const quantity = readCountBefore('protein bars?', 1);
    items.push(
      makeGenericEstimate(
        {
          key: 'protein bar',
          label: quantity === 1 ? 'Protein bar' : 'Protein bars',
          quantity,
          unit: quantity === 1 ? 'bar' : 'bars',
          ...recipeEstimate('protein bar', quantity),
          sourceName: 'Protein bar common serving estimate',
        },
        message,
      ),
    );
  }

  if (/\bquest\b/.test(normalized) && /\bbar\b/.test(normalized)) {
    const quantity = readCountBefore('(?:quest\\s+)?protein bars?', 1);
    items.push(
      makeGenericEstimate(
        {
          key: 'quest protein bar',
          label: 'Quest protein bar',
          quantity,
          unit: quantity === 1 ? 'bar' : 'bars',
          calories: 200 * quantity,
          protein: 20 * quantity,
          carbs: 22 * quantity,
          fat: 8 * quantity,
          fiber: 13 * quantity,
          sugar: 1 * quantity,
          sodium: 210 * quantity,
          sourceName: 'Quest-style protein bar estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\bchick[- ]?fil[- ]?a\b/.test(normalized) && /\bnuggets?\b/.test(normalized)) {
    const quantity = readCountBefore('(?:count\\s+)?nuggets?', /\b8\b/.test(normalized) ? 8 : 1);
    const count = quantity > 1 ? quantity : 8;
    items.push(
      makeGenericEstimate(
        {
          key: 'chick-fil-a nuggets',
          label: 'Chick-fil-A Nuggets',
          quantity: count,
          unit: 'nuggets',
          calories: (250 / 8) * count,
          protein: (27 / 8) * count,
          carbs: (11 / 8) * count,
          fat: (11 / 8) * count,
          sodium: (1210 / 8) * count,
          sourceName: 'Chick-fil-A official nutrition',
          catalogId: 'chickfila_nuggets_8', sourceType: 'OFFICIAL_RESTAURANT',
        },
        message,
      ),
    );
  }

  if (/\bsteak\b/.test(normalized)) {
    const quantity = readCountBefore('(?:oz\\s+(?:of\\s+)?)?steak', 1);
    const isOunceServing = /\b\d+(?:\.\d+)?\s*oz\b/.test(normalized);
    const isSirloin = /\bsirloin\b/.test(normalized);
    const multiplier = isOunceServing ? quantity / 4 : quantity;
    items.push(
      makeGenericEstimate(
        {
          key: isSirloin ? 'sirloin steak' : 'steak',
          label: isSirloin ? 'Sirloin steak' : 'Steak',
          quantity: isOunceServing ? quantity : 1,
          unit: isOunceServing ? 'oz' : 'serving',
          calories: 280 * multiplier,
          protein: 28 * multiplier,
          carbs: 0,
          fat: 18 * multiplier,
          sodium: 75 * multiplier,
          sourceName: 'Steak common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\basparagus\b/.test(normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'asparagus',
          label: 'Asparagus',
          quantity: 1,
          unit: 'serving',
          calories: 40,
          protein: 4,
          carbs: 7,
          fat: 0.4,
          fiber: 3.5,
          sugar: 2.5,
          sodium: 20,
          sourceName: 'Asparagus common serving reference',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\bsour cream\b/.test(normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'sour cream',
          label: 'Sour cream',
          quantity: 1,
          unit: 'tbsp',
          calories: 60,
          protein: 1,
          carbs: 1,
          fat: 5,
          sodium: 15,
          sourceName: 'Sour cream common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\bchives\b/.test(normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'chives',
          label: 'Chives',
          quantity: 1,
          unit: 'serving',
          calories: 1,
          protein: 0,
          carbs: 0.1,
          fat: 0,
          fiber: 0,
          sugar: 0,
          sodium: 0,
          sourceName: 'Chives garnish estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/(?<!peanut\s)\bbutter\b|\bcooked in butter\b|\bwith butter\b/.test(normalized)) {
    // A US stick is 8 tablespoons. Every butter used to read as one tablespoon.
    const kind = '(?:of\\s+)?(?:salted\\s+|unsalted\\s+)?butter';
    const isStick = new RegExp(`\\bsticks?\\s+${kind}\\b`).test(normalized);
    const tablespoons = isStick
      ? 8 * readPortionQuantity(`sticks?\\s+${kind}`)
      : readPortionQuantity(`(?:tbsps?|tablespoons?)\\s+${kind}`);
    items.push(
      makeGenericEstimate(
        {
          key: 'butter',
          label: 'Butter',
          quantity: tablespoons,
          unit: 'tbsp',
          calories: 100 * tablespoons,
          protein: 0,
          carbs: 0,
          fat: 11 * tablespoons,
          sodium: 90 * tablespoons,
          sourceName: 'Butter common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\bjam\b/.test(normalized)) {
    const isStrawberry = /\bstrawberry\b/.test(normalized);
    items.push(
      makeGenericEstimate(
        {
          key: isStrawberry ? 'strawberry jam' : 'jam',
          label: isStrawberry ? 'Strawberry jam' : 'Jam',
          quantity: 1,
          unit: 'tbsp',
          calories: 50,
          protein: 0,
          carbs: 13,
          fat: 0,
          sugar: 10,
          sodium: 0,
          sourceName: 'Jam common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\bbaked (?:potato|potatoes)\b/.test(normalized)) {
    const isLarge = /\blarge\b/.test(normalized);
    const multiplier = isLarge ? 1.75 : 1;
    items.push(
      makeGenericEstimate(
        {
          key: 'baked potato',
          label: 'Baked potato',
          quantity: 1,
          unit: isLarge ? 'large potato' : 'potato',
          calories: 160 * multiplier,
          protein: 4 * multiplier,
          carbs: 37 * multiplier,
          fat: 0.2 * multiplier,
          fiber: 4 * multiplier,
          sugar: 2 * multiplier,
          sodium: 20 * multiplier,
          sourceName: 'Baked potato common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  } else if (/\bpotatoes\b|\bpotato\b/.test(normalized)) {
    const cupMatch = normalized.match(/\b(\d+(?:\.\d+)?|\.\d+|one|two|three|four|half|a half)\s+cups?\s+(?:of\s+)?potatoes\b/);
    const quantity = cupMatch ? parseCount(cupMatch[1] ?? '1') : 1;
    items.push(
      makeGenericEstimate(
        {
          key: 'potatoes',
          label: 'Potatoes',
          quantity,
          unit: quantity === 1 ? 'cup' : 'cups',
          calories: 160 * quantity,
          protein: 4 * quantity,
          carbs: 37 * quantity,
          fat: 0.2 * quantity,
          fiber: 4 * quantity,
          sugar: 2 * quantity,
          sodium: 20 * quantity,
          sourceName: 'Potatoes common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  if (/\branch\b/.test(normalized)) {
    items.push(
      makeGenericEstimate(
        {
          key: 'ranch',
          label: 'Ranch',
          quantity: 2,
          unit: 'tbsp',
          calories: 130,
          protein: 0,
          carbs: 2,
          fat: 14,
          sodium: 260,
          sourceName: 'Ranch common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  // An English muffin is bread (about 134 kcal, USDA plain 57 g), not a bakery muffin.
  if (/\benglish muffins?\b/.test(normalized)) {
    const quantity = readCountBefore('english muffins?', 1);
    items.push(
      makeGenericEstimate(
        {
          key: 'english muffin',
          label: quantity === 1 ? 'English muffin' : 'English muffins',
          quantity,
          unit: quantity === 1 ? 'muffin' : 'muffins',
          calories: 134 * quantity,
          protein: 4.4 * quantity,
          carbs: 26 * quantity,
          fat: 1 * quantity,
          fiber: 1.5 * quantity,
          sugar: 2 * quantity,
          sodium: 250 * quantity,
          sourceName: 'English muffin common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  } else if (/\bmuffins?\b/.test(normalized)) {
    const quantity = readCountBefore('muffins?', 1);
    items.push(
      makeGenericEstimate(
        {
          key: 'muffin',
          label: quantity === 1 ? 'Muffin' : 'Muffins',
          quantity,
          unit: quantity === 1 ? 'muffin' : 'muffins',
          calories: 330 * quantity,
          protein: 5 * quantity,
          carbs: 52 * quantity,
          fat: 12 * quantity,
          fiber: 2 * quantity,
          sugar: 28 * quantity,
          sodium: 340 * quantity,
          sourceName: 'Muffin common serving estimate',
          sourceType: 'GENERIC_REFERENCE',
        },
        message,
      ),
    );
  }

  return sortKnownEstimateItems(keepNamedFallbackFoods(dropItemsInsideChipotleBuild(dedupeParsedItems(items), message), message), message);
}

type ChipotleNutrition = { calories: number; protein: number; carbs: number; fat: number; fiber?: number; sugar?: number; sodium?: number };

function chipotleServing(ingredient: string): ChipotleNutrition {
  const food = findCatalogFoodById('chipotle_' + ingredient);
  if (!food?.active || food.sourceId !== 'chipotle_official' || food.servingQuantity !== 1) throw new Error('Missing Chipotle serving for ' + ingredient);
  return food;
}

// Chipotle US nutrition facts (chipotle.com nutrition PDF), 4 oz protein portions.
const chipotleWhiteRice: ChipotleNutrition = chipotleServing('white_rice');
const chipotleBlackBeans: ChipotleNutrition = { calories: 130, protein: 8, carbs: 22, fat: 1.5, fiber: 8, sodium: 210 };
const chipotleProteins: Array<{ label: string; pattern: RegExp; doubled: (text: string) => boolean; values: ChipotleNutrition }> = [
  ['chicken', 'chicken', chipotleServing('chicken')],
  ['steak', 'steak', chipotleServing('steak')],
  ['carnitas', 'carnitas?', { calories: 210, protein: 23, carbs: 0, fat: 12, sodium: 450 }],
  ['barbacoa', 'barbacoa', { calories: 170, protein: 24, carbs: 2, fat: 7, fiber: 1, sodium: 530 }],
  ['sofritas', 'sofritas?', { calories: 150, protein: 8, carbs: 9, fat: 10, fiber: 3, sugar: 5, sodium: 560 }],
].map(([label, word, values]) => ({
  label: label as string,
  pattern: new RegExp(`\\b${word as string}\\b`),
  doubled: (text: string) => new RegExp(`\\b(?:double|extra)\\s+(?:the\\s+)?${word as string}\\b|\\b${word as string}\\s+(?:double|extra)\\b`).test(text),
  values: values as ChipotleNutrition,
}));
const chipotleExcludedPattern = /\b(?:no|without|hold the|minus|skip the|skip|instead of)\s+(?:the\s+|any\s+)?(?:sour cream|fajita (?:veggies|vegetables)|(?:white|brown) rice|(?:black|pinto) beans|(?:corn|green|red|hot|mild|medium|tomatillo(?: green| red)?) salsa|queso blanco|[a-z]+)\b/g;
// Proteins this table has no official numbers for: never build a Verified total around them.
const chipotleUnknownProteinPattern = /\b(?:al pastor|pastor|shrimp|brisket|fish|pork belly|chorizo|veggie bowl|plant based|plant-based|honey chicken|smoked brisket)\b/;

export function detectChipotleBowlEstimate(message: string): ParsedFoodItem | null {
  // "no steak", "without sour cream", "hold the rice": left out, so never counted.
  // A separately weighed side must not become a second half-portion protein in the bowl.
  const order = message.split(/(?:\+|,\s*(?:plus\s+)?|\b(?:and|plus)\s+)\s*(?=(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\s*(?:oz|ounces?|g|grams?)\b)/i)[0]!;
  const normalized = normalizeText(order).replace(chipotleExcludedPattern, ' ');
  if (!/\bchipotle\b/.test(normalized)) {
    return null;
  }

  // Tacos and quesadillas need a shell count and a different build; a burrito is a bowl plus one
  // flour tortilla. Don't build an official total for an entree or protein this table doesn't know.
  if (/\b(?:quesadillas?|kids?(?:'s)? meal)\b/.test(normalized)) {
    return null;
  }
  if (chipotleUnknownProteinPattern.test(normalized)) {
    return null;
  }

  const isBurrito = /\bburrito\b/.test(normalized) && !/\bburrito bowl\b/.test(normalized);
  const isTacos = /\btacos?\b/.test(normalized) && !isBurrito && !/\bbowl\b/.test(normalized);
  const tacoCountMatch = normalized.match(/\b(\d+|one|two|three|four|five|six)\s+(?:\w+\s+){0,2}tacos?\b/);
  const tacoCount = isTacos ? (tacoCountMatch ? parseCount(tacoCountMatch[1] ?? '3') : 3) : 0;
  const crispyShell = /\b(?:crispy|crunchy|hard)(?:\s+corn)?(?:\s+shells?|\s+tacos?)?\b|\bcorn tortillas?\b/.test(normalized);
  const softShell = /\b(?:soft|flour)(?:\s+flour)?(?:\s+tortillas?|\s+tacos?)?\b/.test(normalized);
  const hasBaseComponent = /\b(?:white rice|brown rice|rice|black beans|pinto beans|beans|fajita(?: veggies| vegetables)?)\b/.test(normalized);
  const proteins = chipotleProteins.filter((protein) => protein.pattern.test(normalized));
  const hasProteinComponent = proteins.length > 0;

  const components: string[] = [];
  const records: string[] = [];
  let calories = 0;
  let protein = 0;
  let carbs = 0;
  let fat = 0;
  let fiber = 0;
  let sugar = 0;
  let sodium = 0;

  const add = (label: string, values: ChipotleNutrition, scale = 1) => {
    components.push(label);
    if ('id' in values && typeof values.id === 'string') records.push(values.id);
    calories += values.calories * scale;
    protein += values.protein * scale;
    carbs += values.carbs * scale;
    fat += values.fat * scale;
    fiber += (values.fiber ?? 0) * scale;
    sugar += (values.sugar ?? 0) * scale;
    sodium += (values.sodium ?? 0) * scale;
  };

  if (isBurrito) add('flour tortilla', { calories: 320, protein: 8, carbs: 50, fat: 9, fiber: 3, sodium: 600 });
  if (isTacos && crispyShell) add('crispy corn tortillas', { calories: 70, protein: 1, carbs: 10, fat: 3, fiber: 1, sodium: 0 }, tacoCount);
  else if (isTacos) add('flour tortillas', { calories: 80, protein: 2, carbs: 13, fat: 2.5, fiber: 0.5, sodium: 160 }, tacoCount);

  if (/\bwhite rice\b/.test(normalized)) add('white rice', chipotleWhiteRice);
  else if (/\bbrown rice\b/.test(normalized)) add('brown rice', { calories: 210, protein: 4, carbs: 36, fat: 6, fiber: 2, sodium: 190 });
  else if (/\brice\b/.test(normalized)) add('rice', chipotleWhiteRice);

  // Chipotle portions two proteins as half of each unless the person asked for double or extra.
  const splitProteins = proteins.filter((entry) => !entry.doubled(normalized)).length > 1;
  for (const entry of proteins) {
    const doubled = entry.doubled(normalized);
    add(doubled ? `double ${entry.label}` : entry.label, entry.values, doubled ? 2 : splitProteins ? 0.5 : 1);
  }

  // A bowl comes with rice and beans; a salad and a burrito only have what was said.
  if (/\bbowl\b/.test(normalized) && hasProteinComponent && !hasBaseComponent && !/\b(?:only|just|no|without|skip|hold|minus)\b/.test(order.toLowerCase()) && !isBurrito && !isTacos) {
    add('white rice', chipotleWhiteRice);
    add('black beans', chipotleBlackBeans);
  }

  if (/\bqueso\b/.test(normalized)) add('queso blanco', { calories: 120, protein: 5, carbs: 4, fat: 9, sugar: 1, sodium: 250 });
  if (/\bcheese\b/.test(normalized)) add('cheese', chipotleServing('cheese'));
  if (/\bcorn(?: salsa)?\b|\bmedium salsa\b/.test(normalized)) add('corn salsa', chipotleServing('corn_salsa'));
  if (/\blettuce\b/.test(normalized)) add('lettuce', chipotleServing('lettuce'));
  if (/\bgreen salsa\b|\btomatillo green\b/.test(normalized)) add('green salsa', chipotleServing('green_salsa'));
  if (/\b(?:red|hot) salsa\b|\btomatillo red\b/.test(normalized)) add('red salsa', { calories: 30, protein: 0, carbs: 4, fat: 0, fiber: 1, sodium: 500 });
  if (/\bsalsa\b/.test(normalized) && !/\b(?:corn|green|red|hot|medium) salsa\b|\btomatillo (?:green|red)\b/.test(normalized)) add('salsa', { calories: 25, protein: 0, carbs: 4, fat: 0, fiber: 1, sugar: 2, sodium: 260 });
  if (/\bblack beans\b/.test(normalized)) add('black beans', chipotleBlackBeans);
  if (/\bpinto beans\b/.test(normalized)) add('pinto beans', { calories: 130, protein: 8, carbs: 21, fat: 1.5, fiber: 8, sodium: 210 });
  if (/\bfajita(?: veggies| vegetables)?\b/.test(normalized)) add('fajita veggies', { calories: 20, protein: 1, carbs: 5, fat: 0, fiber: 2, sodium: 170 });
  if (/\bsour cream\b/.test(normalized)) add('sour cream', { calories: 110, protein: 2, carbs: 2, fat: 9, sodium: 30 });
  // "Chips and guac" is its own side item, so the guac isn't counted again inside the bowl.
  if (/\bguac(?:amole)?\b/.test(normalized) && !/\bchips?\b/.test(normalized)) add('guacamole', { calories: 230, protein: 2, carbs: 8, fat: 22, fiber: 6, sodium: 370 });
  if (/\b(?:vinaigrette|dressing)\b/.test(normalized)) add('vinaigrette', { calories: 220, protein: 1, carbs: 18, fat: 16, fiber: 1, sugar: 12, sodium: 850 });
  if (/\b(?:extra\s+)?sauce\b/.test(normalized)) add('sauce', { calories: 50, protein: 0, carbs: 6, fat: 2, sugar: 2, sodium: 220 });

  // A burrito with no fillings named is more than its tortilla: estimate a typical one instead.
  if (isBurrito && components.length === 1) {
    return makeGenericEstimate(
      {
        key: 'chipotle burrito',
        label: 'Chipotle burrito',
        quantity: 1,
        unit: 'burrito',
        ...recipeEstimate('chipotle burrito', 1),
        sourceName: 'Chipotle burrito fallback estimate',
        notes: 'Estimate for a typical Chipotle burrito (rice, beans, chicken, salsa, cheese) because the fillings were not listed.',
      },
      message,
    );
  }

  if (components.length < 1) {
    if (/\bchipotle\b/.test(normalized) && /\bbowl\b/.test(normalized)) {
      return makeGenericEstimate(
        {
          key: 'chipotle bowl',
          label: 'Chipotle bowl',
          quantity: 1,
          unit: 'bowl',
          ...recipeEstimate('chipotle bowl', 1),
          sourceName: 'Chipotle bowl fallback estimate',
          notes: 'Fallback estimate for a typical Chipotle bowl when the exact ingredients were not specified.',
        },
        message,
      );
    }

    return null;
  }

  // A supported subset cannot vouch for an unrecognized topping or a changed portion.
  const remainder = normalized
    .replace(/\b(?:i|had|ate|a|an|the|my|from|at|chipotle|bowl|with|and|only|just|of)\b/g, '')
    .replace(/\b(?:double |extra )?(?:chicken|steak)\b|\b(?:white rice|cheese|corn salsa|lettuce|green salsa)\b/g, '')
    .replace(/[\s,.]+/g, '');
  const verified = !remainder && records.length === components.length && !splitProteins;
  const bowl = makeGenericEstimate(
    {
      key: 'chipotle bowl',
      label: isTacos
        ? `Chipotle ${tacoCount} tacos with ${components.join(', ')}`
        : isBurrito
        ? `Chipotle burrito with ${components.filter((component) => component !== 'flour tortilla').join(', ') || 'flour tortilla'}`
        : components.length === 1 ? `Chipotle ${components[0]} bowl` : `Chipotle bowl with ${components.join(', ')}`,
      quantity: 1,
      unit: isTacos ? 'order' : isBurrito ? 'burrito' : 'bowl',
      calories,
      protein,
      carbs,
      fat,
      fiber,
      sugar,
      sodium,
      sourceName: 'Chipotle official nutrition',
      // Tacos with no shell named could be crispy or soft, so the total is an estimate until they say.
      ...(isTacos && !crispyShell && !softShell ? {} : { sourceType: 'OFFICIAL_RESTAURANT' as const }),
      notes: isTacos && !crispyShell && !softShell
        ? 'Estimated from typical portions, assuming soft flour tortillas. Tell me if they were crispy corn.'
        : 'Estimated from typical component portions. Adjust if portions or toppings differ.',
    },
    message,
  );
  if (!verified) return bowl;
  // Every summand above came directly from an active, single-serving menu row.
  return {
    ...bowl, source_type: 'OFFICIAL_RESTAURANT', source_name: 'Chipotle official nutrition',
    provider_used: 'local-verified-catalog', match_type: 'exact_restaurant',
    is_trusted: true, confidence_label: 'Verified', used_ai_fallback: false,
    notes: 'Calculated from Chipotle menu servings for ' + components.join(', ') + '.',
  };
}

export const restaurantIdentityCues = [
  { brand: "Applebee's", message: /\bapplebee'?s?\b|\bapplebees\b/, item: /\bapplebee\b/ },
  { brand: "Arby's", message: /\barby'?s?\b|\barbys\b|\barby\b/, item: /\barby\b|\broast beef\b|\bbeef and cheddar\b/ },
  { brand: 'Buffalo Wild Wings', message: /\bbuffalo\s*wild\s*wings\b|\bbdubs\b/, item: /\bbuffalo wild wings\b|\bbdubs\b/ },
  { brand: 'Burger King', message: /\bburger\s*king\b|\bburgerking\b|\bwhopper\b/, item: /\bburger\s*king\b|\bwhopper\b/ },
  { brand: 'Chick-fil-A', message: /\bchic?k\s*fil\s*a\b|\bchic?kfila\b/, item: /\bchick\s*fil\s*a\b|\bchickfila\b/ },
  { brand: 'Chipotle', message: /\bchipotle\b|\bchipolte\b/, item: /\bchipotle\b|\bbowl\b/ },
  { brand: "Domino's", message: /\bdomino'?s?\b|\bdominos\b|\bdomino\b/, item: /\bdomino\b/ },
  { brand: 'Dunkin', message: /\bdunkin\b/, item: /\bdunkin\b/ },
  { brand: 'Five Guys', message: /\bfive\s*guys\b|\bfiveguys\b/, item: /\bfive\s*guys\b/ },
  { brand: 'IHOP', message: /\bihop\b/, item: /\bihop\b/ },
  { brand: "Jersey Mike's", message: /\bjersey\s*mike'?s?\b|\bjerseymikes\b/, item: /\bjersey\s*mike\b/ },
  { brand: "Jimmy John's", message: /\bjimmy\s*john'?s?\b|\bjimmyjohns\b/, item: /\bjimmy\s*john\b/ },
  { brand: 'KFC', message: /\bkfc\b/, item: /\bkfc\b/ },
  { brand: "McDonald's", message: /\bmc\s*donald'?s?\b|\bmcdonalds?\b|\bmcdouble\b|\bmc\s*double\b|\bmcchicken\b|\bbig\s*mac\b/, item: /\bmcdonald\b|\bmcdouble\b|\bmcchicken\b|\bbig\s*mac\b/ },
  { brand: 'Olive Garden', message: /\bolive\s*garden\b|\bolivegarden\b/, item: /\bolive\s*garden\b/ },
  { brand: 'Panera', message: /\bpanera\b/, item: /\bpanera\b/ },
  { brand: 'Panda Express', message: /\bpanda\s*express\b|\bpandaexpress\b/, item: /\bpanda\s*express\b|\borange chicken\b|\bchow mein\b|\bbroccoli beef\b/ },
  { brand: "Papa John's", message: /\bpapa\s*john'?s?\b|\bpapajohns\b/, item: /\bpapa\s*john\b/ },
  { brand: 'Pizza Hut', message: /\bpizza\s*hut\b|\bpizzahut\b/, item: /\bpizza\s*hut\b/ },
  { brand: 'Popeyes', message: /\bpopeyes\b/, item: /\bpopeyes\b/ },
  { brand: 'Qdoba', message: /\bqdoba\b/, item: /\bqdoba\b/ },
  { brand: "Raising Cane's", message: /\braising\s*cane'?s?\b|\braisingcanes\b|\bcanes\b/, item: /\braising\s*cane\b|\bcane s\b|\bcaniac\b|\bbox combo\b/ },
  { brand: 'Starbucks', message: /\bstarbucks\b/, item: /\bstarbucks\b/ },
  { brand: 'Subway', message: /\bsubway\b/, item: /\bsubway\b|\bfootlong\b|\b6 inch\b|\bmeatball\b|\bbmt\b/ },
  { brand: 'Taco Bell', message: /\btaco\s*bell\b|\btacobell\b/, item: /\btaco\s*bell\b|\bcrunchwrap\b/ },
  { brand: 'Texas Roadhouse', message: /\btexas\s*roadhouse\b|\btexasroadhouse\b/, item: /\btexas\s*roadhouse\b/ },
  { brand: 'Waffle House', message: /\bwaffle\s*house\b|\bwafflehouse\b/, item: /\bwaffle\s*house\b/ },
  { brand: "Wendy's", message: /\bwendy'?s?\b|\bwendys\b|\bbacon+nator\b/, item: /\bwendy\b|\bbaconator\b|\bspicy chicken\b/ },
  { brand: 'White Castle', message: /\bwhite\s*castle\b|\bwhitecastle\b/, item: /\bwhite\s*castle\b|\bslider\b/ },
  { brand: 'Wingstop', message: /\bwingstop\b/, item: /\bwingstop\b/ },
] as const;

export function detectRestaurantCue(message: string) {
  const normalized = normalizeFoodText(message);
  const compact = normalized.replace(/[^a-z0-9]+/g, '');
  return restaurantIdentityCues.find((cue) => cue.message.test(normalized) || cue.message.test(compact)) ?? null;
}

export function messageHasRestaurantCue(message: string) {
  return Boolean(detectRestaurantCue(message));
}

export function messageHasPackagedBrandCue(message: string) {
  return /\b(?:barebells?|celsius|cheez[-\s]?it|chobani|chobanni|clif|coke zero|coca cola|core power|david|doritos|dorittos|dr pepper|dr peper|fairlife|gatorade|goldfish|gold fish|kodiak|kodiac|legendary|legendairy|muscle milk|musclemilk|nature valley|oikos|pop[-\s]?tarts?|poptarts?|premier protein|pure protein|quest|quaker|rxbar|rx bar|trader joe'?s)\b/i.test(message);
}

const chipotleBuildFillerWords = new Set([
  'a', 'an', 'and', 'with', 'of', 'side', 'extra', 'double', 'chipotle', 'mexican', 'grill', 'cilantro', 'lime',
  'white', 'brown', 'black', 'pinto', 'fresh', 'tomato', 'roasted', 'chili', 'mild', 'medium', 'hot', 'red', 'green',
  'tomatillo', 'romaine', 'shredded', 'monterey', 'jack', 'grilled', 'adobo', 'braised', 'blanco', 'serving', 'portion',
  'breast', 'cooked', 'meat', 'boneless', 'skinless', 'chopped', 'diced', 'sliced', 'plain', 'topping', 'scoop',
]);
const chipotleBuildAliases: Record<string, string> = {
  guac: 'guacamole', veggies: 'fajita', vegetables: 'fajita', veggie: 'fajita', bean: 'beans', carnita: 'carnitas', sofrita: 'sofritas',
};

const chipotleComponentWords = new Set([
  'chicken', 'steak', 'barbacoa', 'carnitas', 'sofritas', 'rice', 'beans', 'cheese', 'salsa', 'guacamole', 'queso',
  'sour', 'cream', 'lettuce', 'fajita', 'corn',
]);

function chipotleBuildWords(text: string) {
  return normalizeFoodText(text)
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => chipotleBuildAliases[word] ?? word)
    .filter((word) => !chipotleBuildFillerWords.has(word));
}

/** Food words the person ordered as a separate side ("plus a side of chicken" -> chicken). */
function chipotleSideWords(message: string) {
  return new Set(
    [...normalizeFoodText(message).matchAll(/\b(?:side of|separate(?: side of)?|on the side|extra side of)\s+((?:[a-z]+\s*){1,3})/g)]
      .flatMap((match) => chipotleBuildWords(match[1] ?? '').slice(0, 2)),
  );
}

export function isSeparateChipotleSide(item: { food_name: string }, message: string) {
  if (/\bside\b/i.test(item.food_name)) return true;
  const sideWords = chipotleSideWords(message);
  return chipotleBuildWords(item.food_name).some((word) => sideWords.has(word));
}

export function isChipotleBuildName(name: string) {
  return /^chipotle (?:burrito bowl|bowl|burrito|\d+ tacos) with\b|^chipotle \w+(?: \w+)? bowl$/i.test(name.trim());
}

/**
 * A Chipotle bowl or burrito built from its components already counts every listed topping. Another
 * item that is only one of those toppings ("Chicken", "Chipotle guacamole") is the same food logged
 * twice, so drop it. Only when the current message names Chipotle and a bowl or burrito.
 */
export function dropItemsInsideChipotleBuild<T extends { food_name: string }>(items: T[], message: string): T[] {
  const normalizedMessage = normalizeFoodText(message);
  if (!/\bchipotle\b/.test(normalizedMessage) || !/\b(?:bowl|burrito|salad|tacos?)\b/.test(normalizedMessage)) {
    return items;
  }
  const build = items.find((item) => isChipotleBuildName(item.food_name));
  if (!build) {
    return items;
  }
  const buildWords = new Set(chipotleBuildWords(build.food_name).filter((word) => !['bowl', 'burrito', 'tacos'].includes(word)));
  // The toppings the person listed for the build ("bowl with chicken white rice black beans cheese") are inside it too,
  // even when the build row's own name stops at "with chicken".
  const listed = new Set(chipotleBuildWords(normalizedMessage.split(/\bwith\b/).slice(1).join(' ').split(/\b(?:plus|and a side|side of|separate)\b/)[0] ?? ''));
  return items.filter((item) => {
    if (item === build) {
      return true;
    }
    // "plus a separate side of chicken": a side the person ordered on its own is not a duplicate.
    if (isSeparateChipotleSide(item, message)) {
      return true;
    }
    const words = chipotleBuildWords(item.food_name).filter((word) => !['taco', 'tacos'].includes(word));
    if (!words.length) {
      // A bare "Taco" next to a Chipotle taco order is the same tacos again.
      return !(/\btacos?\b/i.test(item.food_name) && /\btacos with\b/i.test(build.food_name));
    }
    if (words.every((word) => buildWords.has(word))) {
      return false;
    }
    // A lookup row for one listed topping ("Chipotle Rice, White, Cooked", "... Chipotle Cheddar Cheese") is that topping again.
    const component = words.find((word) => chipotleComponentWords.has(word));
    return !(component && listed.has(component) && !/\b(?:chips|drink|soda|lemonade|tea|juice)\b/i.test(item.food_name));
  });
}

/**
 * "Buttered toast" next to its own "butter" and "toast" rows is the same food counted twice. Keep the
 * combination row, which carries the person's wording and count, and drop the parts when two or more
 * rows, each made only of its words, cover all of them.
 */
export function dropCombinationCountedTwice<T extends { food_name: string }>(items: T[]): T[] {
  const filler = new Set(['with', 'and', 'of', 'a', 'on', 'the']);
  const root = (word: string) => word.replace(/(?:ed|s)$/, '');
  const wordsOf = (name: string) => normalizeFoodText(name).split(/\s+/).filter((word) => word && !filler.has(word)).map(root);
  const drop = new Set<T>();
  for (const item of items) {
    const mine = wordsOf(item.food_name);
    if (mine.length < 2) continue;
    const parts = items.filter((other) => {
      const theirs = wordsOf(other.food_name);
      return other !== item && theirs.length > 0 && theirs.length < mine.length && theirs.every((word) => mine.includes(word));
    });
    if (parts.length < 2) continue;
    const covered = new Set(parts.flatMap((other) => wordsOf(other.food_name)));
    if (mine.every((word) => covered.has(word))) parts.forEach((part) => drop.add(part));
  }
  return items.filter((item) => !drop.has(item));
}

export function stripEmotionalPreface(text: string) {
  return text.trim().replace(/^(?:ugh|oops|sorry|my bad|whoops|damn|dang|nvm|nevermind|never mind)[\s,!.-]+/i, '').trim();
}

export function stripCorrectionLeadIn(text: string) {
  return text
    .trim()
    .replace(/^(?:oh|okay|ok|alright|well|yeah|yep|no|nah|nope|wait|hold on)[\s,!-]+/i, '')
    .replace(/^(?:actually|i meant|make that|change that to|change it to|update that to|update it to|instead)[\s,!-]+/i, '')
    .trim();
}

export function cleanMealMutationFoodText(text: string) {
  return text
    .replace(/[.?!]+$/g, '')
    .replace(/\b(?:please|pls|too|also|okay|ok|well|yeah|yep|alright)\b/gi, ' ')
    .replace(/\b(?:to|with)\s+(?:this|that|the)?\s*(?:meal|order)\b.*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const coffeeAddIns: { pattern: RegExp; name: string; calories: number; protein: number; carbs: number; fat: number; sugar: number }[] = [
  { pattern: /\bhalf (?:and|n|&) half\b/, name: 'half and half', calories: 40, protein: 1, carbs: 1, fat: 3.5, sugar: 1 },
  { pattern: /\bcreamer\b/, name: 'creamer', calories: 70, protein: 0, carbs: 10, fat: 3, sugar: 10 },
  { pattern: /\bcream\b/, name: 'cream', calories: 55, protein: 1, carbs: 4, fat: 4, sugar: 3 },
  { pattern: /\boat ?milk\b/, name: 'oat milk', calories: 30, protein: 1, carbs: 4, fat: 1.5, sugar: 2 },
  { pattern: /\balmond ?milk\b/, name: 'almond milk', calories: 10, protein: 0, carbs: 0, fat: 1, sugar: 0 },
  { pattern: /\bsoy ?milk\b/, name: 'soy milk', calories: 25, protein: 2, carbs: 1, fat: 1, sugar: 1 },
  { pattern: /\bcoconut milk\b/, name: 'coconut milk', calories: 12, protein: 0, carbs: 1, fat: 1, sugar: 1 },
  { pattern: /\b(?:skim|nonfat|fat free) milk\b/, name: 'skim milk', calories: 21, protein: 2, carbs: 3, fat: 0, sugar: 3 },
  { pattern: /\bwhole milk\b/, name: 'whole milk', calories: 37, protein: 2, carbs: 3, fat: 2, sugar: 3 },
  { pattern: /\b(?:2%|2 percent|reduced fat) milk\b/, name: '2% milk', calories: 30, protein: 2, carbs: 3, fat: 1, sugar: 3 },
  { pattern: /\bmilk\b|\blatte\b/, name: 'milk', calories: 30, protein: 2, carbs: 3, fat: 1, sugar: 3 },
];

function coffeeAddIn(normalized: string) {
  return coffeeAddIns.find(entry => entry.pattern.test(normalized)) ?? null;
}

const milkKinds: { pattern: RegExp; label: string; calories: number; protein: number; carbs: number; fat: number; sugar: number; sodium: number }[] = [
  { pattern: /\boat ?milk\b/, label: 'Oat milk', calories: 120, protein: 3, carbs: 16, fat: 5, sugar: 7, sodium: 100 },
  { pattern: /\balmond ?milk\b/, label: 'Almond milk', calories: 40, protein: 1, carbs: 2, fat: 3, sugar: 0, sodium: 170 },
  { pattern: /\bsoy ?milk\b/, label: 'Soy milk', calories: 100, protein: 7, carbs: 8, fat: 4, sugar: 6, sodium: 90 },
  { pattern: /\bcoconut milk\b/, label: 'Coconut milk', calories: 75, protein: 0, carbs: 7, fat: 5, sugar: 6, sodium: 45 },
  { pattern: /\b(?:skim|nonfat|fat free) milk\b/, label: 'Skim milk', calories: 85, protein: 8, carbs: 12, fat: 0, sugar: 12, sodium: 105 },
];

function milkKind(normalized: string) {
  const kind = milkKinds.find(entry => entry.pattern.test(normalized));
  if (!kind) return { label: 'Milk', calories: 120, protein: 8, carbs: 12, fat: 5, sugar: 12, sodium: 115 };
  return { label: kind.label, calories: kind.calories, protein: kind.protein, carbs: kind.carbs, fat: kind.fat, sugar: kind.sugar, sodium: kind.sodium };
}
