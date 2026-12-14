import type { ParsedFoodItem } from '@/lib/ai/types';
import { applyCountCorrection } from '@/lib/ai/mealContract';
import { normalizeQuantityNotation, normalizeQuantityUnit, parseCount } from './quantityText';
import { measuredItem } from './portionReference';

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

// The amount is absolute, not a multiplier. Only replace like units and
// only when the food name (or a single existing row) determines the target.
export function revisePortion(items: ParsedFoodItem[], message: string) {
  const text = normalizeQuantityNotation(message.toLowerCase().trim()).replace(/[.!]$/, '');
  const match = text.match(/^(?:actually[ ,]+(?:just )?|only |change (?:just )?(?:the )?([a-z ]+) to )(\d+(?:\.\d+)?|one|two|three|four|half)(?: a)?\s*(grams?|g|oz|ounces?|cups?|slices?)(?: total| actually|, sorry)?$/);
  if (!match) return null;
  const [, food, count, rawUnit] = match;
  const targets = items.filter(item => !food || (' ' + item.food_name.toLowerCase() + ' ').includes(' ' + food + ' '));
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
