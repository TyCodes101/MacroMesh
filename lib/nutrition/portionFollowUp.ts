import type { ParsedFoodItem } from '@/lib/ai/types';
import { measuredItem } from './portionReference';

// A correction can reuse the portion only when the target and unit are compatible.
const substitutions: [RegExp, RegExp, RegExp][] = [
  [/^(?:cooked )?(?:white|jasmine|brown) rice$/, /^(?:cooked )?(?:white|brown|jasmine) rice$/, /^(?:cup|g|oz)$/],
  [/^(?:whole|skim|2%) milk$/, /^(?:whole|skim|2%) milk$/, /^(?:cup|fl oz|g)$/],
  [/^(?:baked )?(?:sweet )?potato$/, /^baked (?:sweet )?potato$/, /^(?:potato|g|oz)$/],
  [/^(?:raw )?(?:almonds|cashews)$/, /^(?:raw )?(?:almonds|cashews)$/, /^(?:oz|g)$/],
  [/^(?:fresh )?(?:strawberries|blueberries)$/, /^(?:strawberries|blueberries)$/, /^(?:cup|g|oz)$/],
  [/^(?:regular |light )?beer$/, /^(?:light|regular) beer$/, /^(?:can|fl oz)$/],
  [/^(?:cooked )?(?:80\/20 ground beef|93 percent lean ground turkey)$/, /^(?:93\/7 ground turkey|80\/20 ground beef)$/, /^(?:oz|g)$/],
];

export function portionSwap(item: ParsedFoodItem, message: string) {
  const match = message.toLowerCase().trim().match(/^(?:sorry|(?:oops )?i meant|no wait|actually)[, ]+(?:it was )?(.+?)(?: not (.+?))?[.!]?$/);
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
