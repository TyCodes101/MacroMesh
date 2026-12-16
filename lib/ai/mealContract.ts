import type { ParsedFoodItem } from '@/lib/ai/types';
import type { MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';
import { weighedFood } from '@/lib/nutrition/weighedFood';
import { snackLabel } from '@/lib/nutrition/catalog';
import { parseCount } from '@/lib/nutrition/quantityText';
import { deterministicParse } from '@/lib/nutrition/ir/deterministicParse';
import { sumNutrition } from '@/lib/nutrition';
import type { MealIrItem } from '@/lib/nutrition/ir/mealIr';
import { irItemFor } from '@/lib/nutrition/ir/matchItem';

export { irItemFor };
import { checkFields } from '@/lib/nutrition/trust/fieldContract';
import { detectBrands, normalizeBrandText } from '@/lib/nutrition/trust/brandLexicon';

const genericFormWords = new Set(['shake', 'shakes', 'drink', 'drinks', 'protein', 'bar', 'bars', 'milk', 'bottle', 'the', 'a', 'one', 'gram', 'grams', 'g']);

/**
 * The field contract on chat's logged items, judged against the person's own words in this message,
 * never against the AI's lookup text. Items this message doesn't name (earlier turns, a bare
 * correction like "it was a small actually") are left to the correction path. Labels only:
 * - a record that contradicts a stated field (size, fat level, brand, version, protein line) is Needs Review;
 * - a record that adds an identity field nobody said (whole milk, kids size, "Elite", fried) is Estimated;
 * - otherwise nothing changes.
 * It never raises a label and never changes an amount.
 */
const trustedLabels = new Set(['Verified', 'Matched']);

export function applyFieldContractToItem<T extends ParsedFoodItem>(item: T, irItems: MealIrItem[]): T {
  if (!trustedLabels.has(item.confidence_label ?? '') || item.source_type === 'AI_ESTIMATE') return item;
  const ir = irItemFor(item, irItems);
  if (!ir) return item;
  // The unit carries the size on restaurant rows ("McDonald's Fries", "medium order").
  // A fully named, weighed snack is different from "the 42 gram shake".
  // Only disambiguate when the exact label and the weight both agree.
  const portion = ir.nutrientLine && item.catalog_food_id && item.unit === 'g' ? weighedFood(ir.text) : null;
  const weighedLabel = portion && portion.grams === item.quantity && snackLabel(portion.name)?.id === item.catalog_food_id;
  const result = checkFields(weighedLabel ? { ...ir, nutrientLine: null } : ir, { name: `${item.food_name} ${item.unit ?? ''}`.trim() }, { withIdentity: false });
  const values = Object.values(result.verdicts);
  const note = (reason: string | null) => [item.notes, reason].filter(Boolean).join(' ');
  if (values.includes('conflict')) {
    return { ...item, confidence_label: 'Needs Review', review_status: 'required', is_trusted: false, notes: note(result.reason) };
  }
  if (values.includes('unstated_added')) {
    return { ...item, confidence_label: 'Estimated', is_trusted: false, notes: note(result.reason) };
  }
  return item;
}

const packPattern = /\b(?:lot de|pack of|box of)\s+(\d{1,2})\b|\b(\d{1,2})\s*-?\s*(?:piece|pieces|pc|pcs|count|ct|pack|pk)\b/i;

/**
 * "10 piece mcnuggets" matched to a "Chicken McNuggets, 4 piece" record was logged as 10 packs
 * (1,740 kcal). When the person counted pieces and the record is an N-piece pack, the amount is
 * count / N packs, from the record's own numbers.
 */
export function applyPackCount<T extends ParsedFoodItem>(item: T, irItems: MealIrItem[]): T {
  const pack = item.food_name.match(packPattern);
  const size = pack ? Number(pack[1] ?? pack[2]) : 0;
  if (size < 2) return item;
  const ir = irItemFor(item, irItems);
  const count = ir?.count?.value ?? null;
  if (!ir || !count || count < 2 || item.quantity !== count) return item;
  if (!/^(?:pieces?|pcs?|nuggets?|count|ct|items?|each|)$/i.test((item.unit ?? '').trim())) return item;
  // Only when the record's own pack was multiplied by the count (scale = count packs).
  const scale = item.nutrition_basis?.scale_factor;
  if (!scale || Math.abs(scale - count) > 0.01 || item.nutrition_basis?.type === 'per_100g') return item;
  const factor = 1 / size;
  const r1 = (value: number) => Math.round(value * factor * 10) / 10;
  return {
    ...item,
    calories: Math.round(item.calories * factor),
    protein: r1(item.protein),
    carbs: r1(item.carbs),
    fat: r1(item.fat),
    fiber: r1(item.fiber ?? 0),
    sugar: r1(item.sugar ?? 0),
    sodium: Math.round((item.sodium ?? 0) * factor),
    normalizedGrams: typeof item.normalizedGrams === 'number' ? Math.round(item.normalizedGrams * factor * 100) / 100 : item.normalizedGrams,
    nutrition_basis: item.nutrition_basis ? { ...item.nutrition_basis, scale_factor: item.nutrition_basis.scale_factor * factor } : item.nutrition_basis,
    notes: [item.notes, `That record is a ${size}-piece pack, so ${count} pieces is ${Math.round((count / size) * 100) / 100} packs.`].filter(Boolean).join(' '),
  };
}

const formatKcal = (value: number) => Math.round(value).toLocaleString('en-US');

export function applyMealContract<T extends Pick<MealAssistantResponse, 'meal' | 'next_state'> & { assistant_reply?: string }>(
  response: T,
  message: string,
): T {
  const irItems = deterministicParse(message);
  if (!irItems.length) return response;
  const fix = (item: ParsedFoodItem) => applyFieldContractToItem(applyPackCount(applyContainerCup(item, message), irItems), irItems);
  const items = response.meal.items.map(fix);
  if (items.every((item, index) => item === response.meal.items[index])) return response;
  const state = response.next_state;
  const apply = (list?: ParsedFoodItem[] | null) => list?.map(fix);
  // The reply quoted the old numbers: say the new ones.
  const amountsChanged = items.some((item, index) => item.calories !== response.meal.items[index]!.calories);
  const reply = amountsChanged
    ? `I logged ${items.map((item) => item.food_name).join(', ')}: about ${formatKcal(sumNutrition(items).calories)} calories. Review it below before saving.`
    : null;
  return {
    ...response,
    ...(reply && typeof response.assistant_reply === 'string' ? { assistant_reply: reply } : {}),
    meal: { ...response.meal, items, totals: sumNutrition(items) },
    next_state: {
      ...state,
      ...(reply && 'lastAssistantReply' in state ? { lastAssistantReply: reply } : {}),
      currentMealItems: apply(state.currentMealItems) ?? state.currentMealItems,
      pendingMeal: state.pendingMeal
        ? (() => {
          const pendingItems = apply(state.pendingMeal.items) ?? state.pendingMeal.items;
          return { ...state.pendingMeal, items: pendingItems, ...(state.pendingMeal.totals ? { totals: sumNutrition(pendingItems) } : {}) };
        })()
        : state.pendingMeal,
    },
  };
}

/**
 * "the 42 gram fairlife shake": 42 g is the protein line that names the product, not the weight.
 * Before lookup, the item's name carries the line ("... 42g protein") so the exact product is found;
 * the existing protein-line rule then logs one serving of it.
 */
export function applyStatedProteinLine<T extends { name: string; brand?: string | null }>(item: T, message: string): T {
  const irItems = deterministicParse(message).filter((ir) => ir.nutrientLine);
  if (!irItems.length) return item;
  const ir = irItemFor({ food_name: [item.brand ?? '', item.name].filter(Boolean).join(' ') }, irItems)
    ?? (irItems.length === 1 && deterministicParse(message).length === 1 ? irItems[0]! : null);
  const grams = ir?.nutrientLine?.value.grams;
  if (!grams || new RegExp(`\\b${grams}\\s*(?:g|grams?)\\b`, 'i').test(item.name)) return item;
  // Only a generic name ("Fairlife Shake"): a product the parser already named ("Core Power Elite") is left alone.
  const brandWords = new Set(detectBrands(`${item.brand ?? ''} ${item.name}`).flatMap((entry) => [entry.canonical, ...entry.aliases])
    .flatMap((alias) => normalizeBrandText(alias).trim().split(/\s+/)));
  const rest = normalizeBrandText(item.name).trim().split(/\s+/).filter((word) => word && !brandWords.has(word) && !genericFormWords.has(word));
  if (rest.length) return item;
  return { ...item, name: `${item.name} ${grams}g protein` };
}

const sizeLabels: Record<string, string> = { kids: 'kids', mini: 'mini', small: 'small', medium: 'medium', large: 'large', extra_large: 'extra large', family: 'family size', tall: 'tall', grande: 'grande', venti: 'venti', trenta: 'trenta' };
const sizeWordPattern = /\b(?:kids?|mini|fun size|small|medium|regular|large|extra large|xl|family size|tall|grande|venti|trenta)\b/gi;
const correctionFiller = new Set(['it', 'was', 'that', 'actually', 'no', 'nah', 'meant', 'make', 'change', 'one', 'size', 'instead', 'sorry', 'oh', 'wait', 'oops', 'mine', 'just', 'only', 'mean', 'to', 'is', 'they', 'were', 'those', 'my', 'bad', 'lol', 'all']);

/**
 * "it was a small actually", "no, a large", "make it a medium": a correction that only changes the
 * size of the item already logged. Returns the new size, or null when the message names a food or
 * isn't a correction.
 */
export function parseSizeOnlyCorrection(message: string): string | null {
  const said = message.toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
  // "oops, small not medium", "venti instead of grande": the size after "not" is the one being replaced.
  const replaced = new RegExp(`\\s+(?:not|instead of|rather than)\\s+(?:a |an |the )?(?:${sizeWordPattern.source})`, 'g');
  const named = said.replace(replaced, ' ').replace(/\s+/g, ' ').trim();
  // "they were medium my bad": a sign-off after the size changes nothing.
  const text = named.replace(/\s+(?:my bad|sorry|lol|oops)$/, '');
  if (!/^(?:it was|that was|they were|those were|actually|no|nah|i meant|make it|make that|change it to|change that to|oh|wait|oops|sorry)\b/.test(text)) return null;
  const irItems = deterministicParse(text);
  if (irItems.length !== 1) return null;
  const size = irItems[0]!.size?.value;
  if (!size || !sizeLabels[size]) return null;
  const others = text.replace(sizeWordPattern, ' ').split(/\s+/).filter((word) => word && !['a', 'an', 'the', 'i'].includes(word));
  if (others.some((word) => !correctionFiller.has(word))) return null;
  return size;
}

/** The logged item's name with its size word set to `size` ("Large French Fries" -> "small French Fries"). */
export function withSize(foodName: string, size: string) {
  const label = sizeLabels[size] ?? size;
  const stripped = foodName.replace(sizeWordPattern, ' ').replace(/\s+/g, ' ').replace(/^[\s,]+|[\s,]+$/g, '');
  return `${label} ${stripped}`.trim();
}

const containerCupFoods = /\b(?:yogurt|yoghurt|skyr|pudding|applesauce|apple sauce|fruit cup|jello|jell o|cottage cheese)\b/;
/** A single-serve cup, by the size most of these are sold in (Greek yogurt and skyr: 5.3 oz). */
const containerCupGrams = (text: string) => (/\b(?:pudding|jello|jell o)\b/.test(text) ? 99 : /\b(?:applesauce|apple sauce|fruit cup)\b/.test(text) ? 113 : 150);

/**
 * "nonfat greek yogurt cup": a cup after the food is the container, not a measuring cup (245 g).
 * An item logged as one measuring cup is rescaled to a single-serve container, labeled Estimated
 * with the size in the note. A stated "1 cup of yogurt" is left alone.
 */
export function applyContainerCup<T extends ParsedFoodItem>(item: T, message: string): T {
  const text = ` ${message.toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ')} `;
  if (!containerCupFoods.test(text) || !/\b(?:yogurt|yoghurt|skyr|pudding|applesauce|apple sauce|fruit|jello|jell o|cheese) cups?\b/.test(text)) return item;
  if (/\b(?:\d+(?:\.\d+)?|a|one|half a|1\/2)\s+cups?\s+of\b/.test(text)) return item;
  if (!containerCupFoods.test(item.food_name.toLowerCase()) || !/^cups?$/i.test(item.unit.trim()) || item.quantity !== 1) return item;
  const basis = item.nutrition_basis;
  const grams = item.normalizedGrams ?? (basis?.provider_weight_grams && basis.scale_factor ? basis.provider_weight_grams * basis.scale_factor : null);
  const target = containerCupGrams(text);
  if (!grams || grams <= target * 1.15) return item;
  const factor = target / grams;
  const r1 = (value: number) => Math.round(value * factor * 10) / 10;
  return {
    ...item,
    unit: 'container',
    calories: Math.round(item.calories * factor),
    protein: r1(item.protein),
    carbs: r1(item.carbs),
    fat: r1(item.fat),
    fiber: r1(item.fiber ?? 0),
    sugar: r1(item.sugar ?? 0),
    sodium: Math.round((item.sodium ?? 0) * factor),
    normalizedGrams: target,
    normalizedOunces: Math.round((target / 28.35) * 10) / 10,
    nutrition_basis: basis ? { ...basis, scale_factor: basis.scale_factor * factor } : basis,
    confidence_label: item.confidence_label === 'Needs Review' ? 'Needs Review' : 'Estimated',
    is_trusted: false,
    notes: [item.notes, `Logged a single-serve cup (${target} g). Say the size if it was different.`].filter(Boolean).join(' '),
  };
}

const countWords: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, a: 1, an: 1 };
/** Units where a bare count means servings, not this many units (28 g of bread, "make that 2" is 2 slices). Cups and spoons are counted as given. */
const weightOrVolumeUnits = /^(?:g|grams?|gm|kg|oz|ounces?|fl\.? ?oz|fluid ounces?|lbs?|pounds?|ml|milliliters?|l|liters?)$/i;

/** `servings`: the count is of orders or packs as logged ("two of those" after a 6 piece), not single pieces. */
export type CountCorrection = { count: number; servings?: true } | { factor: number } | { add: number; target?: string };

// An extra serving is one addition. If it explicitly repeats the same
// reviewed portion, that addition is worth the entire prior amount.
export function parsePortionCorrection(message: string): CountCorrection | null {
  const edit = parseCountOnlyCorrection(message);
  if (edit && 'add' in edit && /serving same size[.!]?$/i.test(message.trim())) return { factor: 2 };
  return edit;
}

function relativeCount(text: string): CountCorrection | null {
  if (/^(?:i had )?(?:a second|another) serving same size$/.test(text)) return { add: 1 };
  if (/^(?:actually )?(?:i )?(?:shared|split) (?:it |that )?equally with (?:my|one|a) [a-z]+$/.test(text)
      || /^(?:(?:no |actually )?(?:make it |ate )?)half(?: portion actually| only| that many)$/.test(text)) return { factor: 0.5 };
  const phrase = text.replace(/(?: (?:lol|pls|btw|please|sorry))+$/, '').replace(/^(?:i (?:also )?(?:had|ate|drank)|add|actually) /, '')
    .replace(/ (?:too|as well|please|same thing)$/, '');
  if (/^second(?: one)?$/.test(text)) return null; // ordinal answer, not another serving
  const match = phrase.match(/^(another|(?:a )?second|(?:\d+|one|two|three|four|five|six) more)(?: (?:of )?([a-z ]+))?$/);
  if (!match) return null;
  const add = match[1].endsWith(' more') ? parseCount(match[1].split(' ')[0]) : 1;
  if (!(add >= 1 && add <= 24)) return null;
  const target = match[2];
  return !target || /^(?:one|those|these|them|it)$/.test(target) ? { add } : { add, target };
}

const fractionWords: [RegExp, number][] = [
  [/^(?:a |one )?half$|^halve$|^in half$|^50 50$/, 1 / 2],
  [/^(?:a |one )?third$/, 1 / 3],
  [/^two thirds$/, 2 / 3],
  [/^(?:a |one )?quarter$/, 1 / 4],
  [/^three quarters$/, 3 / 4],
];

/**
 * "i only ate half", "half of it", "halve it", "split that evenly so half", "we shared it in half":
 * the person ate a fraction of the item already logged. Null when the message names a food
 * ("half a cup of rice") or the share is unclear ("split it with friends").
 */
function fractionOnly(text: string): number | null {
  const filler = '(?:(?:no|nah|oh|wait|actually|oops|sorry|i meant|correction|ok|okay)\\s+)*';
  // A bare "third" or "quarter" can answer "Which food?" (the third item) or name a Quarter Pounder, so those
  // need "a" or "one". "Half the meal" or "the plate" is meal-wide, not one item: left to the full assistant.
  const amount = '(a half|one half|half|a third|one third|two thirds|a quarter|one quarter|three quarters|in half|50 50)';
  const tail = '(?:\\s+(?:of\\s+)?(?:it|that|this|those|them|these|the (?:portion|serving)))?(?:\\s+actually)?';
  const ate = new RegExp(`^${filler}(?:i\\s+|we\\s+)?(?:only\\s+)?(?:had|ate|eaten|drank|finished|got through|make (?:it|that)|it was|that was|just|only)?\\s*(?:only\\s+)?(?:about\\s+|like\\s+|maybe\\s+)?${amount}${tail}$`);
  const halve = new RegExp(`^${filler}(halve)\\s+(?:it|that|this|those)(?:\\s+actually)?$`);
  const split = new RegExp(`^${filler}(?:i\\s+|we\\s+)?(?:split|shared|share|cut)\\s+(?:it|that|this|those|them)(?:\\s+(?:evenly|equally|with (?:a|one|my) [a-z]+))?(?:\\s+(?:so|and)\\s+(?:i\\s+(?:only\\s+)?(?:had|ate)\\s+|just\\s+|only\\s+)?(?:a\\s+)?)?\\s*${amount}(?:\\s+(?:each|of it|for me))?$`);
  const match = text.match(ate) ?? text.match(halve) ?? text.match(split);
  if (!match) return null;
  const word = match[1]!.replace(/^(?:a|one) /, '').replace(/^in /, 'in ');
  return fractionWords.find(([pattern]) => pattern.test(word === 'in half' ? 'in half' : word))?.[1] ?? null;
}

/** Sign-offs that carry no amount ("just two sorry", "second one too lol"). */
const countChatter = / (?:lol|lmao|haha|sorry|my bad|pls|please|btw|oops|thx|thanks)$/;

/**
 * The same correction said the way people text it, rewritten to the forms below: "one more same
 * thing", "same again", "plus another serving" and "i had a second serving same size" add one;
 * "actually i got ten" and "just two" are totals; "half that many" and "shared equally with my
 * brother" are halves. Anything that names a food is left alone.
 */
function tidyCountChatter(text: string) {
  let out = text;
  while (countChatter.test(out)) out = out.replace(countChatter, '');
  out = out.replace(/^(?:ok|okay|oh|wait|and)\s+/, '');
  if (/^(?:(?:i had |i ate |plus |and )?(?:one more|another|a second)(?: one| serving| order| of (?:the )?same| (?:of )?(?:the )?same(?: thing| size)?)*(?: same (?:thing|size))?(?: too| as well| again)?|second (?:one|serving|order)(?: same (?:thing|size))? (?:too|as well|again)|same (?:thing )?again|(?:the )?same thing again|one more of those)$/.test(out)) return 'another';
  out = out.replace(/^((?:no|nah|oh|wait|actually|oops|sorry)\s+)*(?:i\s+)?got\s+(?=(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$)/, '$1i had ');
  out = out.replace(/^((?:no|nah|oh|wait|actually|oops|sorry)\s+)*just\s+(?=(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)$)/, '$1only ');
  out = out.replace(/^((?:no|nah|oh|wait|actually|oops|sorry)\s+)*(?:i\s+)?(?:only\s+)?(?:ate|had)\s+half\s+only$/, '$1i only ate half');
  out = out.replace(/\bhalf (?:that many|as many|that much|as much)$/, 'half');
  out = out.replace(/^((?:no|nah|oh|wait|actually|oops|sorry)\s+)*(?:i\s+|we\s+)?(?:split|shared)(?:\s+(?:it|that))?\s+(?:equally|evenly|50 50)\s+with (?:my|a|one) [a-z]+$/, '$1split it in half');
  return out;
}

/**
 * "make that 2", "i had 2 of those actually", "actually 3", "double it": a correction that only
 * changes how many of the item already logged. Null when the message names a food.
 */
export function parseCountOnlyCorrection(message: string): CountCorrection | null {
  const text = tidyCountChatter(message.toLowerCase().replace(/[^a-z0-9.\s]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.+$/, ''));
  const relative = relativeCount(text);
  if (relative) return relative;
  if (/^(?:same (?:thing )?again|(?:plus )?another serving)$/.test(text)) return { add: 1 };
  if (/^(?:(?:no|oh|wait|actually|oops|sorry)\s+)*(?:make it|make that|it was|i had|i ate)?\s*(?:a\s+)?double(?:\s+(?:it|that|those))?(?:\s+actually)?$/.test(text)
    || /^(?:(?:no|oh|wait|actually|oops|sorry)\s+)*(?:double|twice)\s+(?:it|that|those|that amount)(?:\s+actually)?$/.test(text)) return { factor: 2 };
  if (/^(?:(?:no|oh|wait|actually)\s+)*triple\s+(?:it|that|those)(?:\s+actually)?$/.test(text)) return { factor: 3 };
  if (/^(?:(?:i )?(?:ate |had |kept )?(?:only )?)?1\/2(?: of (?:it|that))?[.!]?$/i.test(message.trim())) return { factor: 0.5 };
  if (/^(?:i )?(?:ate|had|drank) (?:twice|double) (?:that|the) (?:amount|portion|much)$/.test(text)) return { factor: 2 };
  const fraction = fractionOnly(text);
  if (fraction) return { factor: fraction };
  const match = text.replace(/(?: (?:lol|pls|btw|please|sorry))+$/, '').match(/^(?:(?:no|nah|oh|wait|actually|oops|sorry|just|i meant|correction)\s+)*(?:make (?:it|that)|change (?:it|that) to|update (?:it|that) to|it was|that was|there were|(?:i\s+)?(?:only\s+)?(?:had|ate|drank|got)(?:\s+only)?|only)?\s*(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:\s+(?:of\s+(?:those|them|these|it)|total|in total|orders?|packs?|boxes))?(?:\s+actually)?$/);
  if (!match) return null;
  const value = /^\d/.test(match[1]!) ? Number(match[1]) : countWords[match[1]!] ?? null;
  if (!value || value < 1 || value > 24) return null;
  return /\bof\s+(?:those|them|these)\b|\b(?:orders?|packs?|boxes)\b/.test(text) ? { count: value, servings: true } : { count: value };
}

function spokenItemCount(item: ParsedFoodItem) {
  const text = item.userTextSpan ?? item.original_user_text ?? '';
  if (!text.trim()) return null;
  // "0.5 12 oz beer" after "i only ate half": keep the fraction so "actually 1" restores a whole beer.
  // Only a leading 0.x is a count; "8.4 oz red bull" is a size.
  const fractional = text.match(/^\s*(0?\.\d+)\s+\S/)?.[1];
  if (fractional) {
    const value = Number(fractional);
    return value > 0 && value < 1 ? value : null;
  }
  const parsed = deterministicParse(text);
  const count = parsed.length === 1 ? parsed[0]!.count?.value ?? null : null;
  return count && count >= 1 && count <= 24 ? count : null;
}

const leadingCount = /^\s*(?:\d+(?:\.\d+)?|a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\s+/i;

/** The person's words at the new count ("3 12 oz beers" -> "2 12 oz beers"), so the next correction starts from it. */
function respokenAtCount<T extends ParsedFoodItem>(item: T, count: number): Partial<T> {
  const key = item.userTextSpan ? 'userTextSpan' : 'original_user_text';
  const text = item[key];
  if (!text || !leadingCount.test(text)) return {};
  return { [key]: text.replace(leadingCount, `${count} `) } as Partial<T>;
}

/** The logged item at the corrected count, from its own numbers (no new lookup). */
const packWords: Record<string, number> = { four: 4, five: 5, six: 6, eight: 8, nine: 9, ten: 10, twelve: 12, twenty: 20 };

/** The order size the person named ("a 6 piece", "10 pc", "an 8 count"), or null. */
function spokenPackSize(item: ParsedFoodItem, context = '') {
  const text = [item.userTextSpan, item.original_user_text, context].filter(Boolean).join(' ').toLowerCase();
  const match = text.match(/\b(\d{1,2}|four|five|six|eight|nine|ten|twelve|twenty)\s*-?\s*(?:piece|pc|pcs|count|ct)\b/);
  if (!match) return null;
  const size = /^\d/.test(match[1]!) ? Number(match[1]) : packWords[match[1]!] ?? null;
  return size && size > 1 && size <= 50 ? size : null;
}

/** `context`: earlier words about this one item, for an order size its own text no longer carries. */
export function applyCountCorrection<T extends ParsedFoodItem>(item: T, correction: CountCorrection, context = ''): T | null {
  const unit = (item.unit ?? '').trim();
  const measured = weightOrVolumeUnits.test(unit);
  const userCountable = item.userUnit && !weightOrVolumeUnits.test(item.userUnit.trim()) && item.userQuantity && item.userQuantity > 0;
  // "3 12 oz beers" logged as 36 oz: the count lives in the person's words, not the unit.
  const spokenCount = measured && !userCountable ? spokenItemCount(item) : null;
  const currentCount = measured ? (userCountable ? item.userQuantity! : spokenCount ?? 1) : (item.quantity > 0 ? item.quantity : 1);
  // "two of those" after "a 6 piece": two orders of six, not two pieces.
  if ('count' in correction && correction.servings && !measured) {
    const pack = spokenPackSize(item, context);
    if (pack && pack === currentCount) correction = { count: correction.count * pack };
  }
  if ('add' in correction && currentCount + correction.add > 100) return null;
  const factor = 'factor' in correction ? correction.factor
    : ('add' in correction ? currentCount + correction.add : correction.count) / currentCount;
  if (!Number.isFinite(factor) || factor <= 0) return null;
  if (factor === 1) return item;
  const nextCount = 'count' in correction ? correction.count : Math.round(currentCount * factor * 100) / 100;
  const r1 = (value: number | null | undefined) => Math.round((value ?? 0) * factor * 10) / 10;
  return {
    ...item,
    quantity: measured ? Math.round(item.quantity * factor * 100) / 100 : nextCount,
    calories: Math.round(item.calories * factor),
    protein: r1(item.protein),
    carbs: r1(item.carbs),
    fat: r1(item.fat),
    fiber: r1(item.fiber),
    sugar: r1(item.sugar),
    sodium: Math.round((item.sodium ?? 0) * factor),
    normalizedGrams: typeof item.normalizedGrams === 'number' ? Math.round(item.normalizedGrams * factor) : item.normalizedGrams,
    normalizedOunces: typeof item.normalizedOunces === 'number' ? Math.round(item.normalizedOunces * factor * 100) / 100 : item.normalizedOunces,
    nutrition_basis: item.nutrition_basis ? { ...item.nutrition_basis, scale_factor: item.nutrition_basis.scale_factor * factor } : item.nutrition_basis,
    userQuantity: measured && !userCountable ? Math.round(item.quantity * factor * 100) / 100 : nextCount,
    ...(measured && !userCountable ? { userUnit: unit } : {}),
    ...(spokenCount ? respokenAtCount(item, nextCount) : {}),
  };
}
