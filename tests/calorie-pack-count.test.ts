import { describe, expect, it } from 'vitest';

import { applyMealContract } from '@/lib/ai/mealContract';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { deterministicParse } from '@/lib/nutrition/ir/deterministicParse';
import { normalizeFoodQuery } from '@/lib/nutrition/normalizeFoodQuery';
import { readAmount } from '@/lib/nutrition/usdaTable';

const pack: ParsedFoodItem = {
  food_name: 'Emerald 100 Calorie Snack Pack Almonds', quantity: 1, unit: 'serving',
  calories: 100, protein: 3, carbs: 4, fat: 8, fiber: 2, sugar: 1, sodium: 0, normalizedGrams: 20,
  notes: null, is_trusted: false, source_type: 'GENERIC_REFERENCE', source_name: 'USDA', confidence_label: 'Estimated',
  match_type: 'generic_estimate', matched_query: null, original_user_text: null, provider_used: null, used_ai_fallback: false, catalog_food_id: null,
};

describe('a calorie number that names a pack is not a count', () => {
  it.each([
    ['100 calorie pack of cashews', 1],
    ['a 90-cal snack bag of popcorn', 1],
    ['two 100 calorie packs of oreo thins', 2],
  ])('%s', (text, count) => {
    expect(deterministicParse(text)[0]?.count?.value).toBe(count);
    expect(readAmount(text).amount.quantity).toBe(count);
    // The lookup query the resolver scales by: this read 100 and logged 100 packs (10,000 kcal).
    expect(normalizeFoodQuery(text).quantity).toBe(count);
  });

  it('still reads ordinary counts and weights', () => {
    expect(deterministicParse('12 almonds')[0]?.count?.value).toBe(12);
    expect(deterministicParse('100 g almonds')[0]?.amount?.value).toEqual({ qty: 100, unit: 'g' });
  });

  it('keeps one pack on the card', () => {
    const state = { currentMealItems: [pack], pendingMeal: null } as never;
    const out = applyMealContract({ meal: { items: [pack], totals: {} as never, confidence_score: 0.7 }, next_state: state }, '100 calorie pack of cashews');
    expect(out.meal.items[0]!.quantity).toBe(1);
    expect(out.meal.items[0]!.calories).toBe(100);
  });
});
