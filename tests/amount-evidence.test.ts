import { describe, expect, it } from 'vitest';

import type { ParsedFoodItem } from '@/lib/ai/types';
import { statedAmounts, unusedAmountMiss } from '@/lib/nutrition/trust/amountEvidence';
import { finalizeMealResponse } from '@/lib/nutrition/trust/finalize';

function item(overrides: Partial<ParsedFoodItem>): ParsedFoodItem {
  return {
    food_name: 'Classic Sandwich', quantity: 1, unit: 'sandwich', calories: 360, protein: 23, carbs: 37, fat: 14,
    fiber: 2, sugar: 5, sodium: 900, notes: '', is_trusted: true, source_type: 'OFFICIAL_RESTAURANT', source_name: 'Chain',
    confidence_label: 'Verified', match_type: 'exact_restaurant', review_status: undefined, ...overrides,
  } as ParsedFoodItem;
}

describe('stated amounts', () => {
  it.each([
    ['3 sandwiches', [3]],
    ['two orders of fries', [2]],
    ['1 1/2 cups rice', [1.5]],
    ['2¾ ounces of tuna', [2.75]],
    ['half of it at 7pm with 2% milk', []],
    ['4 oz 80/20 ground beef', [4]],
    ['a bar with 30g protein and 230 calories', []],
    ['my 2nd coffee', []],
  ] as const)('%s', (text, values) => {
    expect(statedAmounts(text).map((amount) => amount.value)).toEqual(values);
  });
});

// The shape of every trusted miss on the held-out 60 at fd1592c: the food was right, the count was dropped.
describe('a trusted row needs evidence for its amount', () => {
  it.each([
    ['My order was 3 sandwiches', [item({})]],
    ['Dinner order: 2 orders of large fries', [item({ food_name: 'Waffle Fries Large', unit: 'large order', calories: 600 })]],
    ['I finished all 2 6-inch subs', [item({ food_name: 'Meatball Marinara 6-Inch', unit: '6-inch sub', calories: 400 })]],
  ] as const)('%s loses Verified when the count is dropped', (message, items) => {
    const meal = finalizeMealResponse({ items: [...items] }, message, message);
    expect(meal.items[0]!.confidence_label).toBe('Needs Review');
  });

  it('demotes only the row the leftover amount could belong to, never a row the person pinned', () => {
    const message = 'With 2.25 tablespoons of peanut butter, I had 2 servings of orange chicken';
    const chicken = item({ food_name: 'Orange Chicken', quantity: 2, unit: 'serving', calories: 1120, confidence_label: 'Matched', source_type: 'GENERIC_REFERENCE', match_type: 'verified_database' });
    const butter = item({ food_name: 'Peanut butter', quantity: 1, unit: 'tbsp', calories: 96, confidence_label: 'Matched', source_type: 'GENERIC_REFERENCE', match_type: 'verified_database' });
    const meal = finalizeMealResponse({ items: [chicken, butter] }, message, message);
    expect(meal.items.map((row) => row.confidence_label), meal.items[0]!.notes ?? '').toEqual(['Matched', 'Needs Review']);
  });

  it.each([
    ['3 sandwiches', item({ quantity: 3, calories: 1080 })],
    ['one 6-inch sub', item({ food_name: 'Turkey 6-Inch', unit: '6-inch sub' })],
    ['10 piece nuggets', item({ food_name: 'Nuggets 10 Piece', unit: 'serving', calories: 410 })],
    ['8 oz grilled chicken breast', item({ food_name: 'Chicken breast', quantity: 8, unit: 'oz', calories: 374, confidence_label: 'Matched' })],
    ['226 g grilled chicken breast', item({ food_name: 'Chicken breast', quantity: 8, unit: 'oz', calories: 374, confidence_label: 'Matched' })],
    ['subtract 86g', item({ food_name: 'Quinoa', quantity: 64, unit: 'g', calories: 77, confidence_label: 'Matched' })],
    ['a sandwich at 7pm', item({})],
    ['2¾ ounces of tuna', item({ food_name: 'Tuna', quantity: 2.75, unit: 'oz', calories: 67, confidence_label: 'Matched' })],
  ] as const)('keeps the label when the amount is accounted for: %s', (message, row) => {
    expect(unusedAmountMiss(row, message)).toBe(false);
  });
});
