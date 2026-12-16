import type { ParsedFoodItem } from '@/lib/ai/types';
import { applyCountCorrection } from '@/lib/ai/mealContract';
import { normalizeQuantityNotation, normalizeQuantityUnit, parseCount } from './quantityText';
import { readWeight, weighedFood } from './weighedFood';
import { measuredItem, weighedFoods } from './portionReference';

// A correction can reuse the portion only when the target and unit are compatible.
const substitutions: [RegExp, RegExp, RegExp][] = [
  [/^(?:cooked )?(?:white|jasmine|brown) rice$/, /^(?:cooked )?(?:white|brown|jasmine) rice$/, /^(?:cup|g|oz)$/],
  [/^(?:whole|skim|2%) milk$/, /^(?:whole|skim|2%) milk$/, /^(?:cup|fl oz|g)$/],
  [/^(?:baked )?(?:sweet )?potato$/, /^baked (?:sweet )?potato$/, /^(?:potato|g|oz)$/],
  [/^(?:raw )?(?:almonds|cashews)$/, /^(?:raw )?(?:almonds|cashews)$/, /^(?:oz|g)$/],
  [/^(?:(?:fresh|raw) )?(?:strawberries|blueberries|raspberries|blackberries)$/, /^(?:strawberries|blueberries|raspberries|blackberries)$/, /^(?:cup|g|oz)$/],
  [/^(?:regular |light )?beer$/, /^(?:light|regular) beer$/, /^(?:can|fl oz)$/],
  [/^(?:cooked )?(?:80\/20 ground beef|93 percent lean ground turkey)$/, /^(?:93\/7 ground turkey|80\/20 ground beef)$/, /^(?:oz|g)$/],
];

export function portionSwap(item: ParsedFoodItem, message: string) {
  const text = message.toLowerCase().trim()
    .replace(/^swap (.+) for (.+)$/, 'actually $2 not $1')
    .replace(/^make it (.+) instead$/, 'actually $1');
  const match = text.match(/^(?:sorry|(?:oops )?i meant|no wait|actually)[, ]+(?:it was )?(.+?)(?: not (.+?))?[.!]?$/);
  if (!match) return null;
  const [, food, rejected] = match;
  const current = item.food_name.toLowerCase();
  if (rejected && !(' ' + current).endsWith(' ' + rejected)) return null;
  if (!substitutions.some(([from, to, unit]) => from.test(current) && to.test(food) && unit.test(item.unit))) return null;
  const portion = item.unit === 'potato' ? '' : item.unit + ' ';
  return measuredItem(item.quantity + ' ' + portion + food);
}

// Only complete a generic food with a more specific member of that family.
// Unrelated foods, named products and additions stay with the normal intent parser.
const refinements: [RegExp, RegExp, string?][] = [
  [/^burger$/, /^big mac$/],
  [/^burger$/, /^whopper(?: from burger king)?$/, 'whopper'],
  [/^protein bar$/, /^rx ?bar chocolate sea salt$/],
  [/^energy drink$/, /^(?:regular )?8\.4 (?:fl )?oz red bull$/, 'red bull'],
  [/^(?:fried )?chicken sandwich$/, /^original from chick[ -]?fil[ -]?a$/, 'chick fil a original chicken sandwich'],
  [/^coffee(?: drink)?$/, /^grande pumpkin spice latte(?: from starbucks)?$/],
  [/^do(?:ugh)?nut$/, /^krispy kreme original glazed$/],
  [/^taco$/, /^crunchy taco from taco bell$/, 'taco bell crunchy taco'],
  [/^chips$/, /^(?:small )?1 oz bag of nacho cheese doritos$/, '1 oz bag of nacho cheese doritos'],
  [/^candy bar$/, /^(?:regular )?snickers$/, 'snickers bar'],
  [/^cookies?$/, /^[1-9]\d? oreos?$/],
];

export function specificPortion(previous: string, message: string) {
  const family = previous.toLowerCase().trim().replace(/^(?:a|an) /, '');
  const answer = message.toLowerCase().trim().replace(/^(?:it was|i meant|actually)[, ]+/, '')
    .replace(/^(?:the|a|an) /, '').replace(/[.!]$/, '');
  const pair = refinements.find(([from, to]) => from.test(family) && to.test(answer));
  return pair ? measuredItem(pair[2] ?? answer) : null;
}

// An explicit replacement weight is absolute, even after an earlier edit.
// Resolve the target first. Never apply a weight to an arbitrary neighbor.
export function replaceWeight(items: ParsedFoodItem[], message: string): PortionEdit {
  const text = message.toLowerCase().trim().replace(/[.!]$/, '')
    .replace(/(?: (?:total|instead|please|actually|sorry))+$/, '');
  const edit = text.match(/^(?:(?:actually|wait|sorry|oops|correction|i checked(?: (?:again|the scale))?|make (?:that|it)|change (?:that|it) to)[ ,]+)+(?:it was |just |only )?(.+)$/);
  const named = edit ? null : text.match(/^(?:change|set|make|update) (?:just )?(?:the )?(.+?) (?:to )?(\d.+)$/);
  const requested = readWeight(edit?.[1] ?? named?.[2] ?? '');
  if (!requested) return null;
  const targets = items.filter(item => !named || mentions(item, named[1]));
  const target = targets[0];
  if (!target || targets.length !== 1 || requested.grams <= 0 || requested.grams > 2000) return 'ask';
  const basis = target.nutrition_basis;
  const previous = readWeight(target.quantity + ' ' + target.unit)?.grams ?? target.normalizedGrams
    ?? (basis?.provider_weight_grams ? basis.provider_weight_grams * basis.scale_factor : null);
  if (!previous || previous <= 0) return 'ask';
  // Scale from the original serving when available so repeated edits don't compound rounding.
  const original = weighedFood(target.original_user_text ?? '')?.name ?? target.food_name;
  const record = target.catalog_food_id ?? target.sourceId;
  const fresh = !basis && record && !target.requested_modifiers?.length && !target.modifiers?.length
    ? weighedFoods(requested.quantity + ' ' + requested.unit + ' ' + original) : null;
  const source = fresh?.length === 1 && (fresh[0].catalog_food_id ?? fresh[0].sourceId) === record
    && fresh[0].food_name === target.food_name ? fresh[0] : null;
  const changed = source ? {
    ...target, calories: source.calories, protein: source.protein, carbs: source.carbs,
    fat: source.fat, fiber: source.fiber, sugar: source.sugar, sodium: source.sodium,
  } : basis?.provider_weight_grams && basis.base_nutrition
    ? applyCountCorrection({ ...target, ...basis.base_nutrition, nutrition_basis: { ...basis, scale_factor: 1 } },
        { factor: requested.grams / basis.provider_weight_grams })
    : applyCountCorrection(target, { factor: requested.grams / previous });
  if (!changed || changed.calories > 5000 || !Number.isFinite(changed.calories)) return 'ask';
  const label = requested.quantity + ' ' + requested.unit + ' ' + target.food_name;
  return items.map(item => item === target ? {
    ...changed, quantity: requested.quantity, unit: requested.unit, normalizedGrams: requested.grams,
    normalizedOunces: requested.grams / 28.349523125, userQuantity: requested.quantity,
    userUnit: requested.unit, userTextSpan: label, original_user_text: label, matched_query: label,
    notes: [target.notes?.replace(/Scaled to the corrected weight using the previous serving basis\./g, '').trim().replace(/^Estimated as .+ using about [\d.]+ g\.$/, ''),
      'Scaled to the corrected weight using the previous serving basis.'].filter(Boolean).join(' '),
  } : item);
}

export function revisePortion(items: ParsedFoodItem[], message: string) {
  // Count-based slice edits already have a dedicated correction reply.
  if (/^make (?:that|it) .*slices?\b/i.test(message)) return null;
  const text = normalizeQuantityNotation(message.toLowerCase().trim()).replace(/[.!]$/, '')
    .replace(/ (?:please|pls|instead)$/, '')
    .replace(/^just (?=\d)/, 'actually ')
    .replace(/^(?:make (?:it|that)|change it to) /, 'actually ')
    .replace(/^make (?:the )?([a-z ]+?) (\d)/, 'change $1 to $2')
    .replace(/ (?:instead|in total|and (?:leave|keep) .{1,40} (?:alone|unchanged))$/, '')
    .replace(/\bhalf an? /, 'half ');
  const match = text.match(/^(?:actually[ ,]+(?:just )?|only |change (?:just )?(?:the )?([a-z ]+) to )(\d+(?:\.\d+)?|one|two|three|four|half)(?: a)?\s*(grams?|g|oz|ounces?|cups?|slices?)(?: total| actually|, sorry)?$/);
  if (!match) return null;
  const [, food, count, rawUnit] = match;
  const targets = items.filter(item => !food || mentions(item, food));
  const target = targets[0];
  const quantity = parseCount(count);
  const unit = normalizeQuantityUnit(rawUnit) ?? rawUnit.replace(/s$/, '');
  if (targets.length !== 1 || !target || target.unit !== unit || target.quantity <= 0 ||
      !(quantity > 0 && quantity <= (unit === 'g' ? 2000 : 24))) return null;
  const updated = applyCountCorrection(target, { factor: quantity / target.quantity });
  if (!updated || updated.calories > 5000) return null;
  const label = quantity + ' ' + unit + ' ' + target.food_name;
  return items.map(item => item !== target ? item : {
    ...updated, quantity, userQuantity: quantity, userUnit: unit, userTextSpan: label, original_user_text: label,
    notes: [target.notes?.replace(/^Estimated as .+ using about [\d.]+ g\.$/, ''),
      'Updated to ' + quantity + ' ' + unit + ' using the previous serving basis.'].filter(Boolean).join(' '),
  });
}

function mentions(item: ParsedFoodItem, name: string) {
  const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(w => w.replace(/s$/, ''));
  const target = words(name);
  return target.length > 0 && target.every(w => words(item.food_name).includes(w));
}

const number = '(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|half|a|an)';
const subtract = new RegExp('^(take|remove|subtract) ' + number + '(?: (.+))?$');
const absolute = new RegExp('^(?:actually |sorry,? |make (?:it|that) |i only ate |only )+(?:just )?' + number + '(?: (.+?))?(?: please)?$');

export type PortionEdit = ParsedFoodItem[] | 'ask' | null;

// Apply a delta once, never interpret "remove one" as "set the total to one".
export function editPortions(items: ParsedFoodItem[], message: string): PortionEdit {
  if (!items.length) return null;
  const text = normalizeQuantityNotation(message.toLowerCase().trim()).replace(/[.!]$/, '')
    .replace(/ (?:pls|my bad|btw)$/, '').replace(/^actually,? (?=swap|switch|replace|scratch)/, '');
  const delta = text.replace(/ off$/, '').replace(/(\d)(g|oz|ml|grams?|ounces?)\b/, '$1 $2').match(subtract);
  const set = text.match(absolute);
  if (delta || set) {
    const value = parseCount(delta?.[2] ?? set![1]);
    const noun = (delta?.[3] ?? set?.[2] ?? '').replace(/^(?:of )?(?:them|those|these|it)$/, '');
    // Only touch an unqualified count when it is a genuine subtraction or a
    // new phrasing. Keep the existing count focus and ordinal logic otherwise.
    if (!delta && !/\b(?:just|please|i only ate)\b/.test(text)) return null;
    const unit = normalizeQuantityUnit(noun);
    const targets = items.filter(item => !noun || mentions(item, noun) ||
      noun.replace(/(?:es|s)$/, '') === item.unit.replace(/(?:es|s)$/, '') || (unit && item.unit === unit));
    if (targets.length !== 1) return delta ? 'ask' : null;
    const item = targets[0]!;
    if (/^(?:g|oz|cup|tbsp|tsp|fl oz|ml)$/.test(item.unit) && unit !== item.unit) return delta ? 'ask' : null;
    const qty = delta ? item.quantity - value : value;
    if (qty === 0 && delta && items.length > 1) return items.filter(i => i !== item);
    if (!(value > 0 && qty > 0 && qty <= (unit === 'g' ? 2000 : 24))) return 'ask';
    const updated = applyCountCorrection(item, { factor: qty / item.quantity });
    if (!updated) return 'ask';
    const label = qty + ' ' + (unit ? item.unit + ' ' : '') + item.food_name;
    return items.map(i => i === item ? { ...updated, userQuantity: qty, userUnit: item.unit,
      original_user_text: label, userTextSpan: label } : i);
  }

  const remove = text.match(/^(?:actually,? no|remove just|leave out|scratch|drop) (?:the )?([a-z ]+)$/);
  if (remove && items.length > 1 && !items.some(i => /\bbowl\b/i.test(i.food_name))) {
    const targets = items.filter(item => mentions(item, remove[1]));
    if (targets.length === 1) return items.filter(i => i !== targets[0]);
  }
  const swap = text.match(/^(?:swap|switch|change|replace) (?:the )?(.+?) (?:to|for|with) (.+?)(?:,? same (?:amount|quantity))?$/);
  if (swap) {
    const targets = /^(?:it|that)$/.test(swap[1]) && items.length === 1 ? items : items.filter(item => mentions(item, swap[1]));
    if (targets.length === 1 && targets[0].confidence_label === 'Estimated') {
      const item = targets[0];
      const food = /^(brown|white)$/.test(swap[2]) && mentions(item, 'rice') ? swap[2] + ' rice' : swap[2];
      const candidate = /^\d/.test(food) ? measuredItem(food) : portionSwap(item, 'sorry, ' + food);
      if (candidate) return items.map(i => i === item ? candidate : i);
    }
  }
  if (items.length !== 1) return null;
  const item = items[0]!;
  const replacement = text.match(/^(?:that was|it was|i meant|actually) (\d+(?:\.\d+)?\s*(?:g|grams?|oz|cups?) .+) instead$/);
  if (replacement) {
    const candidate = measuredItem(replacement[1]);
    if (candidate) return [candidate];
  }
  const resize = text.match(/^(?:actually,? )?they were (?:both |all )?(small|medium|large)$/);
  if (resize && /^(small|medium|large) /i.test(item.food_name)) {
    const sized = measuredItem(item.quantity + ' ' + item.food_name.replace(/^\w+ /, resize[1] + ' ').replace(/ with skin$/i, ''));
    if (sized) return [sized];
  }
  return null;
}

// Resolve a modifier against the existing order, including when the user
// does not repeat the brand. Never reuse a standard row as a custom order.
export function customizeOrder(items: ParsedFoodItem[], message: string): PortionEdit {
  const text = message.toLowerCase().trim().replace(/[.!]$/, '')
    .replace(/^(?:actually,? |forgot to say |both |i meant |it was |i )+/, '');
  const change = text.match(/^(no|without|hold|remove|with|added|extra) (?:the )?((?:big mac |special |tartar )?sauce|mayo(?:nnaise)?|cheese|pickles?|bacon|mustard|lettuce|onions?|ketchup|egg|tomatoes?)$/);
  if (!change) return null;
  const menus = items.filter(i => i.source_type === 'OFFICIAL_RESTAURANT' ||
    /\b(?:mcdonald'?s|burger king|whopper|big mac|mcchicken|filet.o.fish|kfc|taco bell|wendy'?s|subway|popeyes)\b/i.test(i.food_name));
  if (menus.some(i => /\bbowl\b/i.test(i.food_name))) return null;
  if (!menus.length || items.some(i => mentions(i, change[2]) && !menus.includes(i))) return null;
  if (menus.length !== 1) return 'ask';
  const target = menus[0];
  if (/\bboth\b/i.test(message) && target.quantity !== 2) return 'ask';
  const ingredient = change[2].replace('mayonnaise', 'mayo');
  const action = /^(no|without|hold|remove)$/.test(change[1]) ? 'without' : change[1] === 'extra' ? 'with extra' : 'with';
  const name = target.food_name.toLowerCase().replace('mayonnaise', 'mayo');
  const prior = name.match(/ (?:with|without) (cheese|egg|big mac sauce|tartar sauce|mayo)$/);
  if (prior && prior[1] !== ingredient) return 'ask';
  const base = prior ? name.slice(0, prior.index) : name;
  const requested = base + ' ' + action + ' ' + ingredient;
  const replacement = measuredItem(target.quantity + ' ' + requested);
  if (!replacement || !replacement.source_name?.startsWith('USDA FoodData Central SR Legacy') ||
      replacement.quantity !== target.quantity || /^(?:g|oz|slice|cup|serving)$/.test(target.unit)) return 'ask';
  return items.map(i => i === target ? replacement : i);
}
