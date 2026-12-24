import portions from '@/data/household-portions.json';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { mealDescription } from './weighedFood';
import { parseCount } from './quantityText';
import { scalePortion } from './scaling';
import { detectBrands } from './trust/brandLexicon';
import { namedTopping } from './namedToppings';

type Panel = Pick<ParsedFoodItem, 'calories' | 'protein' | 'carbs' | 'fat'>;
function estimate(name: string, unit: string, panel: Panel, notes: string, text: string): ParsedFoodItem {
  return {
    food_name: name, quantity: 1, unit, calories: panel.calories, protein: panel.protein,
    carbs: panel.carbs, fat: panel.fat, fiber: 0, sugar: 0, sodium: 0,
    source_type: 'GENERIC_REFERENCE', match_type: 'generic_estimate',
    confidence_label: 'Estimated', is_trusted: false, source_name: 'Household portion estimate',
    original_user_text: text, userTextSpan: text, notes,
  };
}

const sized = /^(?:a |one |the )?(personal|small|medium|large|extra[- ]large|xl|6[- ]?inch|foot[- ]?long|12[- ]?inch)(?: (.+))?$/;
const half = /^(?:half|1\/2|½)(?: of)?\s+/;
const share = /[, ]+(?:(?:i )?(?:only )?(?:ate|had) (?:half|1\/2|½)|(?:we )?(?:shared|split)(?: it)? with (?:one|a|my) friend)$/;

function sizedWhole(text: string, previous?: ParsedFoodItem) {
  const fraction = half.test(text) || share.test(text) ? 0.5 : 1;
  const match = text.replace(half, '').replace(share, '').match(sized);
  if (!match) return null;
  const size = match[1].replace(/^extra[- ]large$/, 'xl').replace(/^(?:12[- ]?inch|foot[- ]?long)$/, 'footlong').replace(/^6[- ]?inch$/, '6 inch');
  const prior = previous?.food_name.toLowerCase().match(sized)?.[2] ?? previous?.food_name.toLowerCase();
  const name = match[2] ?? prior;
  if (!name || /[,;+]|\b(?:and|with|slices?|pieces?|without|except|no|plus)\b/.test(name) || detectBrands(name).length) return null;
  const kind = name.split(' ').at(-1)!;
  if (!Object.hasOwn(portions.whole, kind)) return null;
  if (previous && prior?.split(' ').at(-1) !== kind) return null;
  const row = portions.whole[kind as keyof typeof portions.whole];
  const factor = (row.sizes as Record<string, number>)[size];
  if (!factor) return null;
  const label = (size === 'xl' ? 'XL' : size[0].toUpperCase() + size.slice(1)) + ' ' + name;
  const whole = scalePortion(estimate(label, 'whole', row, row.basis, text), factor);
  // The size changes the whole item's panel, never the number of items.
  const { calories, protein, carbs, fat, fiber, sugar, sodium } = whole;
  return scalePortion({
    ...whole, quantity: 1, userQuantity: 1,
    nutrition_basis: {
      type: 'per_unit', provider_quantity: 1, provider_unit: 'whole', scale_factor: 1,
      base_nutrition: { calories, protein, carbs, fat, fiber, sugar, sodium },
    },
  }, fraction);
}

function breakfast(text: string) {
  const parts = text.replace(/omelette\b/g, 'omelet').split(/\s+(?:with|and)\s+/);
  const items: ParsedFoodItem[] = [];
  for (const part of parts) {
    const match = part.match(/^(?:(\d+|one|two|three|four|five|six|a|an) )?(.+)$/);
    if (!match) return null;
    const [, count, name] = match;
    const row = portions.breakfast.find(r => r.name.toLowerCase().replace(/s$/, '') === name.replace(/s$/, ''));
    if (row) {
      // "Pancakes with syrup" had been one pancake, 90 calories. Three of these are USDA's 110 g serving.
      const several = !count && /^pancakes$/.test(name);
      const n = count ? parseCount(count) : several ? 3 : 1;
      if (n <= 0 || n > 24) return null;
      items.push(scalePortion(estimate(row.name, row.unit, row, several ? `${row.basis}. You didn't say how many, so this counts 3.` : row.basis, part), n));
    } else {
      const topping = items.length && namedTopping(part);
      if (!topping) return null;
      items.push({ ...estimate(topping.name, topping.unit, topping, 'Estimated standard topping portion.', part),
        quantity: topping.quantity, normalizedGrams: topping.grams });
    }
  }
  return items;
}

export function householdPortions(message: string, current: ParsedFoodItem[] = []) {
  if (current.length > 1 || !message.trim() || message.includes('?')) return null;
  if (current.length && /^(?:add|also|plus|another)\b/i.test(message.trim())) return null;
  const text = mealDescription(message).replace(/^(?:actually|make it|it was)[, ]+/, '');
  if (!text) return null;
  const whole = sizedWhole(text, current[0]);
  if (whole) return [whole];
  return current.length ? null : breakfast(text);
}
