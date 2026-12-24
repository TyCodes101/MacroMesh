import { traceValue } from '@/lib/mealTrace';
import { plainNamesInResponse } from '@/lib/nutrition/plainFoodName';
import { exactCountedMenuMention } from '@/lib/ai/foodMentions';
import { readWeight } from '../weighedFood';
import { confirmedReference, explicitWeight } from '../exactWeight';
import { normalizeFoodQuery } from '../normalizeFoodQuery';
import { omittedVariant, ingredientOnlyMatch, namedProduct, productConflict, saysMenuName } from '@/lib/nutrition/trust/identityGate';
import { consistentPortion, sourcePortion, matchesDefaultPanel, matchesReferencePortion } from '@/lib/nutrition/scaling';
import type { MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';
import type { ParsedFoodItem } from '@/lib/ai/types';
import type { FoodSearchResult } from '@/lib/food-search';
import { detectBrands } from '@/lib/nutrition/trust/brandLexicon';
import { fiberAdjustedKcal, hasImpossibleMacros, macroKcal } from '@/lib/nutrition/trust/macroCheck';
import { absurdityOf, guardAbsurdAmount } from '@/lib/nutrition/trust/absurdityGuard';
import { isReferenceChecked, referenceRangeMiss, referenceReason } from '@/lib/nutrition/trust/referenceRanges';
import { statedAmountMiss, statedAmountMissReason } from '@/lib/nutrition/trust/statedAmount';
import { amountAssumed, assumedAmountReason, referenceAmountReason, referenceAmountUsed, sliceCutAssumed, sliceCutReason, unusedAmountMiss, unusedAmountReason } from '@/lib/nutrition/trust/amountEvidence';
import { partialDish, variantMiss, customizationMiss, countMiss, countMissReason, modifierMiss, restaurantItemMiss, restaurantMissReason, sizeMiss, sizeMissReason, sizeUnproven, unsizedReason, statedCountMiss, statedCountMissReason, restaurantCountBecameWeight } from '@/lib/nutrition/trust/restaurantIdentity';

/**
 * The last check before food leaves the server, on every route that returns it. It can only demote
 * a label or add a reason, never promote one:
 * - numbers that can't come from their own macros are never Verified or Matched;
 * - an AI estimate is always labeled Estimated;
 * - an amount nobody said (over 3,000 kcal, 2,000 g or 24 servings) goes back to one serving, Needs Review;
 * - a plainly named food whose numbers fall outside its category's range ("coffee" at 400 kcal per
 *   100 g, a slice of bread at 5 kcal) is never Verified or Matched;
 * - a chain item the person didn't name (a Cheeseburger for "quarter pounder", a Caffe Latte for a
 *   "pumpkin spice latte"), a size they contradicted ("venti" logged as the Grande) or a piece count
 *   they contradicted ("6 count" logged as the 10 piece), is never Verified or Matched.
 */
const impossibleReason = "These label numbers don't add up. Check them before saving.";
export const statedAmountReason = "That's far more than one sitting usually holds. Check the amount before saving.";
const communityDatabase = 'Open Food Facts community database';
const communityMenuReason = "This number comes from other people's entries, not the restaurant.";
const estimateLabels = new Set(['ai_estimate', 'generic_estimate']);

type LabeledItem = Pick<ParsedFoodItem, 'calories' | 'protein' | 'carbs' | 'fat' | 'confidence_label' | 'source_type' | 'match_type' | 'review_status' | 'notes'>
  & Partial<Pick<ParsedFoodItem, 'food_name' | 'catalog_food_id' | 'original_user_text' | 'quantity' | 'unit' | 'matched_query' | 'userTextSpan' | 'normalizedGrams' | 'nutrition_basis' | 'provider_used' | 'source_name' | 'is_trusted'>>;

const countBecameSpoonsReason = "You gave a count for this, but it's logged by the spoonful. Check the amount before saving.";
const spoonUnit = /^(?:tbsps?|tablespoons?|tsps?|teaspoons?)$/;
const spokenCounts = 'two|three|four|five|six|seven|eight|nine|ten|eleven|twelve';

/**
 * "3 pancakes with syrup" logged as "Pancakes With Syrup, 2 tbsp": the person counted the food,
 * and a spoon amount from a neighbor (the syrup) replaced the count. Never confident.
 */
function countBecameSpoons(item: LabeledItem, said?: string | null, message?: string | null) {
  const unit = (item.unit ?? '').toLowerCase().trim();
  if (!spoonUnit.test(unit) || !item.food_name) return false;
  const name = item.food_name.toLowerCase();
  const text = `${said ?? ''} ${message ?? ''}`.toLowerCase();
  if (/\b(?:tbsps?|tablespoons?|tsps?|teaspoons?|spoons?(?:ful)?)\b/.test(said ?? '')) return false;
  for (const match of text.matchAll(new RegExp(`\\b(\\d+|${spokenCounts})\\s+([a-z]+)`, 'g'))) {
    const noun = match[2]!;
    if (/^(?:tbsps?|tablespoons?|tsps?|teaspoons?|cups?|oz|ounces?|g|grams?|ml|slices?|pieces?|strips?|servings?|scoops?|of|small|medium|large)$/.test(noun)) continue;
    const stem = noun.replace(/(?:es|s)$/, '');
    if (stem.length >= 4 && name.includes(stem)) return true;
  }
  return false;
}

const isTypedLabel = (item: LabeledItem) => item.source_name === 'User-provided nutrition label';

// Count words can be part of a chain name. A literal record with its own
// native serving needs no fuzzy dish or count inference.
function exactServing(item: LabeledItem, text?: string | null) {
  if (!text || !item.catalog_food_id || !item.food_name) return false;
  const food = sourcePortion(item)?.food;
  if (!food || food.canonicalName !== item.food_name || food.servingUnit !== item.unit) return false;
  const typed = text.trim().toLowerCase();
  const name = food.canonicalName.toLowerCase();
  return (typed === name && item.quantity === food.servingQuantity)
    || typed === [item.quantity, item.unit, name].join(' ').toLowerCase();
}

export function finalizeFoodItem<T extends LabeledItem>(input: T, said?: string | null, message?: string | null, identityText?: string | null): T {
  const item = guardAbsurdAmount(input, said);
  if (item !== input) return item;
  if (item.confidence_label !== 'Needs Review' && countBecameSpoons(item, said, message)) {
    return {
      ...item,
      confidence_label: 'Needs Review',
      review_status: 'required',
      ...(item.is_trusted ? { is_trusted: false } : {}),
      notes: [item.notes, countBecameSpoonsReason].filter(Boolean).join(' '),
    };
  }
  // A huge amount the person did type ("600 grams of butter", "50 tbsp peanut butter") keeps its
  // numbers, but is never shown as a confident log: they may have meant something else.
  const amountMiss = isReferenceChecked(item) ? referenceRangeMiss(item, said) : null;
  const amountWarning = absurdityOf(item) || amountMiss?.kind === 'amount';
  if (item.confidence_label !== 'Needs Review' && (item.calories > 2500 || amountWarning)) {
    // A high-energy serving alone doesn't prove the user specified its size.
    const stated = amountWarning || item.normalizedGrams || Number(item.quantity) > 1;
    return {
      ...item,
      confidence_label: 'Needs Review',
      review_status: 'required',
      ...(item.is_trusted ? { is_trusted: false } : {}),
      notes: stated ? [item.notes, statedAmountReason].filter(Boolean).join(' ') : item.notes,
    };
  }
  const isEstimate = item.source_type === 'AI_ESTIMATE' || estimateLabels.has(item.match_type ?? '');
  if (isEstimate && item.confidence_label !== 'Estimated' && item.confidence_label !== 'Needs Review') {
    return { ...item, confidence_label: 'Estimated', is_trusted: false };
  }
  // A package's label rounding allowance applies per serving. Scaling a
  // corroborated panel must not turn it into an impossible single serving.
  const source = item.catalog_food_id ? sourcePortion(item) : null;
  const panel = source?.food && source.factor > 1 && consistentPortion(item) ? source.food : item;
  if (!isEstimate && (item.confidence_label === 'Verified' || item.confidence_label === 'Matched') && hasImpossibleMacros(panel)) {
    return {
      ...item,
      confidence_label: 'Needs Review',
      review_status: 'required',
      is_trusted: false,
      notes: [item.notes, impossibleReason].filter(Boolean).join(' '),
    };
  }
  const trusted = item.confidence_label === 'Verified' || item.confidence_label === 'Matched';
  if (trusted && item.source_type === 'OFFICIAL_RESTAURANT' && source?.food
      && /^(?:g|oz|lb|kg)$/i.test(item.unit ?? '')
      && !/^(?:g|oz|lb|kg)$/i.test(source.food.servingUnit)
      && (!('servingGrams' in source.food && Number(source.food.servingGrams) > 0)
        || (message && item.food_name && restaurantCountBecameWeight(item.food_name, message, item.catalog_food_id)))) {
    return { ...item, confidence_label:'Needs Review', review_status:'required', is_trusted:false,
      notes:[item.notes, 'Check that the portion belongs to this restaurant item.'].filter(Boolean).join(' ') };
  }
  if (trusted && said && item.food_name && !exactServing(item, message ?? said)) {
    const isRestaurant = item.source_type === 'OFFICIAL_RESTAURANT' || item.match_type === 'exact_restaurant' || item.match_type === 'fuzzy_restaurant';
    const wrongDish = isRestaurant && (
      variantMiss(item.food_name, message || said, item.catalog_food_id) ||
      customizationMiss(item.food_name, message || said, item.catalog_food_id) ||
      restaurantItemMiss(item.food_name, said, item.catalog_food_id) ||
      (!item.catalog_food_id && partialDish(item.food_name, said)) ||
      modifierMiss(item.food_name, said, item.catalog_food_id)
    );
    const reason = wrongDish ? restaurantMissReason
      : isRestaurant && sizeMiss(item.food_name, item.unit, said, item.catalog_food_id, message) ? sizeMissReason
        : countMiss(item.food_name, said) ? countMissReason
          : isRestaurant && statedCountMiss(item.food_name, item.quantity, item.unit, message, item.catalog_food_id) ? statedCountMissReason : null;
    if (reason) {
      return {
        ...item,
        confidence_label: 'Needs Review',
        review_status: 'required',
        ...(item.is_trusted ? { is_trusted: false } : {}),
        notes: [item.notes, reason].filter(Boolean).join(' '),
      };
    }
    if (isRestaurant && sizeUnproven(item.food_name, item.unit, message || said, item.catalog_food_id)) {
      return { ...item, confidence_label: 'Estimated', ...(item.is_trusted ? { is_trusted: false } : {}), notes: [item.notes, unsizedReason].filter(Boolean).join(' ') };
    }
  }
  if ((item.confidence_label === 'Verified' || item.confidence_label === 'Matched') && amountMiss) {
    return {
      ...item,
      confidence_label: 'Needs Review',
      review_status: 'required',
      ...(item.is_trusted ? { is_trusted: false } : {}),
      notes: [item.notes, referenceReason].filter(Boolean).join(' '),
    };
  }
  if (trusted && item.food_name) {
    const food = source?.food;
    // A menu row may show one of the record's own reviewed names ("McDouble", "McDonald's medium fries").
    // A generic record's names are looser: "toast" also stands for rye toast.
    const shown = item.food_name.trim().toLowerCase();
    const sameFood = food && (food.canonicalName.toLowerCase() === shown
      || (item.source_type === 'OFFICIAL_RESTAURANT' && food.aliases.some(alias => alias.toLowerCase() === shown)));
    const phrase = identityText === undefined ? message ?? said : identityText;
    // A complete, exact menu name proves identity more specifically than the packaged-food matcher.
    const exactMenuIdentity = sameFood && item.source_type === 'OFFICIAL_RESTAURANT' && phrase
      && (exactCountedMenuMention(phrase)?.catalog_food_id === item.catalog_food_id || saysMenuName(phrase, food.canonicalName));
    const named = !exactMenuIdentity && phrase && namedProduct(phrase);
    const wrongProduct = phrase && named ? productConflict(phrase, item.food_name) :
      phrase && !food?.brand && ingredientOnlyMatch(phrase, item.food_name);
    if (wrongProduct || (!exactMenuIdentity && phrase && food?.brand && omittedVariant(phrase, item.food_name, food.brand))) return { ...item, confidence_label: 'Needs Review', review_status: 'required',
      is_trusted: false, notes: [item.notes, identityReason].filter(Boolean).join(' ') };
    const identitySaid = identityText === undefined ? said : identityText;
    if (!exactMenuIdentity && identitySaid && food && productConflict(identitySaid, item.food_name, food.brand)
        && !identitySaid.toLowerCase().includes(item.food_name.toLowerCase()) && !/[,+;]|\band\b/i.test(identitySaid)) {
      return { ...item, confidence_label: 'Needs Review', review_status: 'required', is_trusted: false,
        notes: [item.notes, identityReason].filter(Boolean).join(' ') };
    }
    // Source energy can differ from the general Atwater factors (e.g. fiber).
    // Retain the printed numbers but surface large differences for review.
    if (!food && item.nutrition_basis && Math.abs(macroKcal(item) - item.calories) > item.calories * 0.15
        && !confirmedReference(item)) {
      return { ...item, confidence_label: 'Needs Review', review_status: 'required', is_trusted: false,
        notes: [item.notes, 'Check the listed calories against the macros.'].filter(Boolean).join(' ') };
    }
    // Numbers the person copied from a label are the source. They need a look only when the calories
    // don't fit the macros, which also catches carbs or fat left blank.
    if (isTypedLabel(item) && item.is_trusted && item.review_status !== 'required') {
      if (Math.abs(fiberAdjustedKcal(item) - item.calories) <= Math.max(25, item.calories * 0.2)
        || Math.abs(macroKcal(item) - item.calories) <= Math.max(25, item.calories * 0.2)) return item;
      return { ...item, confidence_label: 'Needs Review', review_status: 'required', is_trusted: false,
        notes: [item.notes, "The calories don't match the protein, carbs and fat. Check for a number you left out."].filter(Boolean).join(' ') };
    }
    const unsupported = item.confidence_label === 'Verified' && !sameFood;
    if (unsupported && item.is_trusted && item.review_status !== 'required') {
      if (matchesDefaultPanel(item)) return item;
      if (matchesReferencePortion(item)) return { ...item, confidence_label: 'Matched' };
    }
    if (unsupported || (item.catalog_food_id && !sameFood) || item.review_status === 'required'
        || item.is_trusted === false || ((food || item.nutrition_basis) && !consistentPortion(item))) {
      return { ...item, confidence_label: 'Needs Review', review_status: 'required', is_trusted: false,
        notes: [item.notes, 'Check the product and serving against the source.'].filter(Boolean).join(' ') };
    }
  }
  // Anyone can type a chain's menu item into the community database. Only the chain's own numbers are trusted for it.
  if (trusted && item.source_name === communityDatabase && item.food_name && detectBrands(item.food_name).some(brand => brand.kind === 'restaurant')) {
    return { ...item, confidence_label: 'Estimated', is_trusted: false, notes: [item.notes, communityMenuReason].filter(Boolean).join(' ') };
  }
  return item;
}

type Totals = { calories: number; protein: number; carbs: number; fat: number; fiber: number; sugar: number; sodium: number };

function sumTotals(items: Array<LabeledItem & Partial<Pick<ParsedFoodItem, 'fiber' | 'sugar' | 'sodium'>>>): Totals {
  const add = (key: keyof Totals) => Math.round(items.reduce((sum, item) => sum + Number(item[key] ?? 0), 0) * 10) / 10;
  return { calories: Math.round(add('calories')), protein: add('protein'), carbs: add('carbs'), fat: add('fat'), fiber: add('fiber'), sugar: add('sugar'), sodium: Math.round(add('sodium')) };
}

const homemadeCue = /\b(?:home ?made|i made|made (?:it )?at home|my (?:mom|mum|dad|grandma|wife|husband|partner)'?s?|cooked at home)\b/i;
const homemadeReason = 'Homemade, so the recipe and portion are estimated.';

/** A homemade dish's recipe and portion are unknowable, so none of its parts can be Verified or Matched. */
function asHomemade<T extends LabeledItem>(item: T): T {
  if (item.confidence_label !== 'Verified' && item.confidence_label !== 'Matched') return item;
  if (!isReferenceChecked(item)) return item;
  return { ...item, confidence_label: 'Estimated', ...(item.is_trusted ? { is_trusted: false } : {}), notes: [item.notes, homemadeReason].filter(Boolean).join(' ') };
}

/**
 * Homemade is about this meal, not the whole conversation: the item's own words or the current
 * message decide (never an earlier meal's "homemade bread" for today's canned Coke).
 */
function isHomemadeItem(item: LabeledItem, message?: string | null) {
  // The item's own words, or this message ("homemade sourdough with butter": the butter is part of it).
  return [item.userTextSpan, item.original_user_text, message].some((text) => Boolean(text && homemadeCue.test(text)));
}

/**
 * An item whose amount clearly differs from the amount the person typed for it in this message
 * ("1/2 c rice" logged as 1 cup, "600 grams of butter" as 1 tbsp) is wrong, not just uncertain, so
 * it goes to Needs Review whatever its label: an estimate of the wrong amount is still wrong.
 */
function checkStatedAmount<T extends LabeledItem>(item: T, text: string | null | undefined, siblings: LabeledItem[], said = text): T {
  if (item.confidence_label === 'Needs Review') return item;
  // The label form has its own serving fields.
  if (exactServing(item, text) || isTypedLabel(item)) return item;
  const demote = (reason: string) => ({
    ...item,
    confidence_label: 'Needs Review' as const,
    review_status: 'required' as const,
    ...(item.is_trusted ? { is_trusted: false } : {}),
    notes: [item.notes, reason].filter(Boolean).join(' '),
  });
  if (statedAmountMiss(item, text, siblings)) return demote(statedAmountMissReason);
  // Trust needs evidence for the amount too: an amount the person typed that no row uses means
  // this row's number isn't proven, however sure the food match is.
  if ((item.confidence_label === 'Verified' || item.confidence_label === 'Matched') && unusedAmountMiss(item, text, siblings)) {
    return demote(unusedAmountReason);
  }
  if ((item.confidence_label === 'Verified' || item.confidence_label === 'Matched') && referenceAmountUsed(item, said)) {
    return demote(referenceAmountReason);
  }
  const assumed = amountAssumed(item, text, said) ? assumedAmountReason : sliceCutAssumed(item, text) ? sliceCutReason : null;
  if ((item.confidence_label === 'Verified' || item.confidence_label === 'Matched') && assumed) {
    return { ...item, confidence_label: 'Estimated' as const, ...(item.is_trusted ? { is_trusted: false } : {}), notes: [item.notes, assumed].filter(Boolean).join(' ') };
  }
  return item;
}

// A food mentioned only as part of a different product is not a standalone serving.
function conflictingServing(item: LabeledItem, message: string) {
  const name = item.food_name?.trim().toLowerCase();
  if (name === 'peanut butter') {
    const parts = message.split(/[,;+]|\band\b/i);
    return parts.some(p => /\b(?:pb\s*&\s*j|peanut butter cups?)\b/i.test(p)) &&
      !parts.some(p => /\bpeanut butter\b(?!\s+cups?\b)/i.test(p));
  }
  if (name === 'dry oats') return /\bcooked (?:oats|oatmeal)\b/i.test(message) && !/\bdry oats\b/i.test(message);
  if (name === 'white rice, cooked') return /\b(?:brown|wild) rice\b/i.test(message) && !/\bwhite rice\b/i.test(message);
  return false;
}

/** `said` is the person's words (this message and earlier turns); `message` is this message alone. */
function finalizeItemInMeal<T extends LabeledItem>(item: T, said?: string | null, message?: string | null, siblings: LabeledItem[] = []): T {
  const thisMessage = message === undefined ? said : message;
  if (thisMessage && (item.confidence_label === 'Matched' || item.confidence_label === 'Verified') &&
      conflictingServing(item, thisMessage)) {
    return { ...item, confidence_label: 'Needs Review', review_status: 'required', is_trusted: false,
      notes: [item.notes, 'Check the product and serving before saving.'].filter(Boolean).join(' ') };
  }
  // A comma can be part of a source name. A failed brand lookup must not
  // leave a whole sandwich trusted beside an uncounted weight fragment.
  if (thisMessage && item.catalog_food_id && (item.confidence_label === 'Verified' || item.confidence_label === 'Matched')
      && !siblings.some(other => other !== item && other.calories > 0)) {
    const weight = explicitWeight(thisMessage);
    if (weight && !/\b(?:and|plus|with)\b/i.test(weight.name)) {
      const grams = sourcePortion(item)?.grams ?? item.normalizedGrams
        ?? (item.quantity && item.unit ? readWeight(item.quantity + ' ' + item.unit)?.grams : null);
      if (!grams || Math.abs(grams - weight.grams) > Math.max(1, weight.grams * 0.02)) {
        return { ...item, confidence_label: 'Needs Review', is_trusted: false, review_status: 'required',
          notes: [item.notes, statedAmountMissReason].filter(Boolean).join(' ') };
      }
    }
  }
  // A full product-name answer addresses its replacement, not every other food in the meal.
  // Only scope away when a sibling actually satisfies it; a wrong lone replacement still fails.
  const requested = thisMessage ? namedProduct(thisMessage) : undefined;
  const isRequested = (candidate: LabeledItem) => candidate.food_name?.toLowerCase() === requested?.canonicalName.toLowerCase();
  const identityText = requested && !isRequested(item) && siblings.some(isRequested)
    ? item.userTextSpan ?? item.original_user_text ?? null : undefined;
  const finalized = finalizeFoodItem(isHomemadeItem(item, thisMessage) ? asHomemade(item) : item, said, thisMessage, identityText);
  return checkStatedAmount(finalized, thisMessage, siblings.filter((other) => other !== item), said);
}

type Settled = (item: LabeledItem) => boolean;

const sameFood = (a: LabeledItem, b: LabeledItem) => a.food_name === b.food_name && a.quantity === b.quantity && a.unit === b.unit
  && Math.round(a.calories) === Math.round(b.calories) && a.confidence_label === b.confidence_label;

/**
 * "Large fries" after a Big Mac is about the fries. A food that was already on the card, is unchanged and isn't
 * named keeps the label it earned from its own message. When nothing on the card changed, the message may be
 * about any of them, so none is settled.
 */
export function settledFoods(before: LabeledItem[], after: LabeledItem[], message?: string | null): Settled {
  const kept = after.filter((item) => before.some((old) => sameFood(old, item)));
  if (!before.length || (kept.length === after.length && before.length === after.length)) return () => false;
  const words = new Set((message ?? '').toLowerCase().match(/[a-z]{3,}/g)?.map((word) => word.replace(/s$/, '')));
  return (item) => kept.some((food) => sameFood(food, item)) && !(item.food_name ?? '').toLowerCase().match(/[a-z]{3,}/g)?.some((word) => words.has(word.replace(/s$/, '')));
}

export function finalizeMealResponse<T extends { items: LabeledItem[]; totals?: Totals }>(meal: T, said?: string | null, message?: string | null, settled: Settled = () => false): T {
  const items = meal.items.map((item) => settled(item) ? finalizeFoodItem(item) : finalizeItemInMeal(item, said, message, meal.items));
  // Totals follow the items only when the absurdity guard changed an amount.
  const amountsChanged = items.some((item, index) => item.calories !== meal.items[index]!.calories);
  return { ...meal, items, ...(amountsChanged && meal.totals ? { totals: sumTotals(items) } : {}) };
}

/**
 * `said` is the person's own words (this message and earlier user turns), the only text that can
 * allow a large amount. Runs the whole exit check over everything a meal-assistant reply carries
 * (the meal, the pending meal and the items kept for follow-ups), so a label the check took away
 * can't come back when the pending meal is saved. Runs before the implausible-amount check writes its reply.
 */
export function guardAssistantAmounts<T extends {
  meal: { items: ParsedFoodItem[]; totals: Totals };
  next_state: { currentMealItems?: ParsedFoodItem[] | null; pendingMeal?: { items?: ParsedFoodItem[] | null; totals?: Totals } | null };
}>(response: T, said?: string | null, message?: string | null, before: ParsedFoodItem[] = []): T {
  const settled = settledFoods(before, response.meal.items, message);
  // A large amount the person already set stays as it is when a later message is about another food.
  const check = (item: ParsedFoodItem, all: ParsedFoodItem[]) => {
    const checked = settled(item) ? finalizeFoodItem(item) : finalizeItemInMeal(item, said, message, all);
    return before.some((old) => sameFood(old, item)) ? preserveReviewedAmount(item, checked) : checked;
  };
  const items = response.meal.items.map((item) => check(item, response.meal.items));
  const amountsChanged = items.some((item, index) => item.calories !== response.meal.items[index]!.calories);
  const meal = { ...response.meal, items, ...(amountsChanged && response.meal.totals ? { totals: sumTotals(items) } : {}) };
  const state = response.next_state;
  const current = state.currentMealItems?.map((item, _index, all) => check(item, all));
  const pendingItems = state.pendingMeal?.items?.map((item, _index, all) => check(item, all));
  const same = (next: ParsedFoodItem[] | undefined, prev: ParsedFoodItem[] | null | undefined) => !next || next.every((item, index) => item === prev?.[index]);
  if (same(meal.items, response.meal.items) && same(current, state.currentMealItems) && same(pendingItems, state.pendingMeal?.items)) return response;
  const pending = pendingItems && state.pendingMeal
    ? { ...state.pendingMeal, items: pendingItems, ...(state.pendingMeal.totals ? { totals: sumTotals(pendingItems) } : {}) }
    : state.pendingMeal;
  return {
    ...response,
    meal,
    next_state: {
      ...state,
      ...(current ? { currentMealItems: current } : {}),
      ...(pending ? { pendingMeal: pending } : {}),
    },
  };
}

export const identityReason = 'Check the brand and product before saving.';

// A corrected catalog alias may be useful for review. It cannot restore trust
// or excuse an ID mismatch, a dropped modifier or a missing variant word.
function reviewableAlias(query: string, result: FoodSearchResult) {
  const [item] = result.items ?? [];
  if (!item || result.items.length !== 1 || result.id !== 'catalog:' + item.catalog_food_id) return false;
  const food = sourcePortion(item)?.food;
  if (!food || food.canonicalName !== result.name || item.food_name !== result.name) return false;
  const { normalizedText, requestedModifiers } = normalizeFoodQuery(query);
  let base = normalizedText.toLowerCase();
  for (const modifier of requestedModifiers ?? []) {
    if (!item.requested_modifiers?.includes(modifier)) return false;
    base = base.replace(modifier.toLowerCase(), ' ').trim();
  }
  return food.aliases.some(alias => alias.toLowerCase() === base);
}

export function finalizeSearchResults(results: FoodSearchResult[], query?: string): FoodSearchResult[] {
  return results.map((result) => {
    const original = result.items ?? [];
    const nativeServing = original.length === 1 && result.name === original[0].food_name && exactServing(original[0], query);
    const conflicting = (query && !nativeServing && productConflict(query, result.name, result.brand))
      || (result.id?.startsWith('catalog:') && original.some(item => item.catalog_food_id !== result.id.slice(8)));
    if (conflicting) {
      const reason = query && reviewableAlias(query, result) ? 'Confirm the product and any changes.' : identityReason;
      return { ...result, estimated: true, needsReview: true, sourceLabel: 'Estimated' as const, reason,
        items: original.map(item => ({ ...item, confidence_label: 'Needs Review' as const, review_status: 'required' as const, is_trusted: false })) };
    }
    if (query && !nativeServing && (result.restaurant || result.sourceType === 'OFFICIAL_RESTAURANT') && partialDish(result.name, query)) {
      return { ...result, estimated: true, needsReview: true, sourceLabel: 'Estimated' as const, reason: restaurantMissReason,
        items: original.map(item => ({ ...item, confidence_label: 'Needs Review' as const, review_status: 'required' as const, is_trusted: false })) };
    }
    const items = original.map((item) => finalizeFoodItem(item, query));
    const demoted = items.some((item, index) => item !== original[index]);
    const sourceLabel = (result.estimated || demoted || items.some(i => i.confidence_label === 'Needs Review')) && result.sourceLabel !== 'Estimated' ? 'Estimated' as const : result.sourceLabel;
    const impossible = !result.estimated && typeof result.calories === 'number' && hasImpossibleMacros(result);
    if (!demoted && sourceLabel === result.sourceLabel && !impossible) return result;
    return {
      ...result,
      sourceLabel,
      items,
      needsReview: result.needsReview || demoted || impossible,
      reason: result.reason ?? (impossible ? impossibleReason : null),
    };
  });
}

/** One food above this many calories is almost always a typo or a joke ("10,000 eggs"), not a real meal. */
export const IMPLAUSIBLE_ITEM_CALORIES = 10_000;
/** A whole holiday dinner with dessert and wine is about 5,000. */
export const IMPLAUSIBLE_MEAL_CALORIES = 15_000;

const isImplausibleItem = (item: ParsedFoodItem) => Number(item.calories) > IMPLAUSIBLE_ITEM_CALORIES;
const formatCalories = (value: number) => Math.round(value).toLocaleString('en-US');

function flagItems(items: ParsedFoodItem[], flagAll: boolean) {
  return items.map((item) => (flagAll || isImplausibleItem(item)
    ? { ...item, review_status: 'required' as const, confidence_label: 'Needs Review' as const, is_trusted: false }
    : item));
}

/**
 * When an amount is far past anything a person eats in one sitting ("10000 eggs"), mark it for review
 * and ask the person to check it. Nothing is changed or dropped: they may really mean it, and they can
 * still save. Runs after guardAssistantAmounts, which has already put unstated blow-ups back to one serving.
 */
export function askToCheckLargeAmounts(response: MealAssistantResponse): MealAssistantResponse {
  const items = response.meal?.items ?? [];
  if (!items.length) return response;
  const total = Number(response.meal.totals?.calories ?? 0);
  const itemFlag = items.some(isImplausibleItem);
  if (!itemFlag && total <= IMPLAUSIBLE_MEAL_CALORIES) return response;

  const flagAll = !itemFlag;
  const target = itemFlag
    ? items.reduce((largest, item) => (Number(item.calories) > Number(largest.calories) ? item : largest))
    : null;
  const reply = target
    ? `That comes to ${formatCalories(total)} calories, with ${formatCalories(Number(target.calories))} from ${target.food_name}. Check the amount before you save.`
    : `That comes to ${formatCalories(total)} calories for one meal. Check the amounts before you save.`;

  const nextState = response.next_state;
  return {
    ...response,
    assistant_reply: reply,
    meal: { ...response.meal, items: flagItems(items, flagAll) },
    next_state: {
      ...nextState,
      lastAssistantReply: reply,
      currentMealItems: flagItems(nextState.currentMealItems ?? [], flagAll),
      ...(nextState.pendingMeal
        ? { pendingMeal: { ...nextState.pendingMeal, items: flagItems(nextState.pendingMeal.items ?? [], flagAll) } }
        : {}),
    },
  };
}

/** The whole exit check for a meal-assistant reply: labels on every copy of the items, then the large-amount reply. */
export function finalizeAssistantResponse(response: MealAssistantResponse, said?: string | null, message?: string | null, before: ParsedFoodItem[] = []): MealAssistantResponse {
  return plainNamesInResponse(alignAssistantTrustCopy(askToCheckLargeAmounts(guardAssistantAmounts(response, said, message, before))));
}

export function alignAssistantTrustCopy<T extends MealAssistantResponse>(response: T): T {
  const items = response.meal?.items ?? [];
  if (!items.length || items.every(item => item.confidence_label === 'Verified')) return response;
  const summary = items.some(item => item.confidence_label === 'Needs Review' || item.review_status === 'required')
    ? 'Check the flagged items' : items.some(item => item.confidence_label === 'Estimated') ? 'Includes estimates' : 'Review source details';
  const reply = response.assistant_reply.replace(/\b(?:Mixed sources with restaurant verified items|Restaurant verified|Verified (?:meal|items|nutrition)|Everything is verified)\b/gi, summary);
  if (reply === response.assistant_reply) return response;
  return { ...response, assistant_reply:reply, next_state:{...response.next_state,lastAssistantReply:reply} };
}

export function finalizeReview<T extends { items: ParsedFoodItem[]; needsReview: boolean }>(review: T) {
  const checked = finalizeMealResponse(review);
  const items = review.items.map((item, index) => preserveReviewedAmount(item, checked.items[index]!));
  return { ...review, items, needsReview: review.needsReview || items.some(i => i.review_status === 'required') };
}

// Revalidation and saving may demote trust, but may not rewrite reviewed portions or totals.
function preserveReviewedAmount<T extends LabeledItem>(item: T, checked: T): T {
  if (checked === item) return item;
  const resized = checked.quantity !== item.quantity || checked.calories !== item.calories;
  return { ...item, confidence_label: resized ? 'Needs Review' : checked.confidence_label, review_status: resized ? 'required' : checked.review_status,
    notes: resized ? (item.notes?.includes(statedAmountReason) ? item.notes : [item.notes, statedAmountReason].filter(Boolean).join(' ')) : checked.notes, is_trusted: false };
}

export function finalizeForStorage(item: ParsedFoodItem): ParsedFoodItem {
  return preserveReviewedAmount(item, finalizeFoodItem(item));
}

export function hasSavedDecision(item: ParsedFoodItem) {
  return traceValue(item.notes, 'checked') === 'yes' && Boolean(traceValue(item.notes, 'confidence'));
}

/** History, dashboard and favorite projections may nest meals. Never rewrite saved amounts. */
export function finalizeStoredFoods<T>(value: T): T {
  if (Array.isArray(value)) return value.map(finalizeStoredFoods) as T;
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return value;
  if ('food_name' in value && 'calories' in value) {
    const item = value as unknown as ParsedFoodItem;
    if (hasSavedDecision(item)) return value;
    const checked = finalizeFoodItem(item);
    return checked === item ? value : { ...value, confidence_label: checked.confidence_label,
      review_status: checked.review_status, is_trusted: false };
  }
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, finalizeStoredFoods(entry)])) as T;
}
