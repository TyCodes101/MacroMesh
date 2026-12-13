import { describe, expect, it } from 'vitest';

import { askToCheckLargeAmounts as flagImplausibleAmounts } from '@/lib/nutrition/trust/finalize';
import type { MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';
import { sumNutrition } from '@/lib/nutrition';

import { buildQaState, createQaItem } from './utils/assistantQaHarness';

function responseWith(items: ReturnType<typeof createQaItem>[]): MealAssistantResponse {
  const state = buildQaState({ currentMealItems: items });
  return {
    intent: 'new_food_item',
    action: 'add_food',
    assistant_reply: 'Ready to review.',
    items: [],
    corrections: [],
    contains_food_to_log: true,
    should_lookup_nutrition: true,
    should_save_meal: false,
    should_ask_clarification: false,
    clarification_question: null,
    confidence: 'high',
    meal: { items, totals: sumNutrition(items), confidence_score: 0.8 },
    next_state: { ...state, lastAssistantReply: 'Ready to review.' },
  } as MealAssistantResponse;
}

describe('flagImplausibleAmounts', () => {
  it('leaves a normal meal alone', () => {
    const response = responseWith([createQaItem({ food_name: 'Large egg', quantity: 2, unit: 'egg', calories: 143 })]);
    expect(flagImplausibleAmounts(response)).toBe(response);
  });

  it('leaves a big but real meal alone', () => {
    const response = responseWith([
      createQaItem({ food_name: 'Butter', quantity: 1000, unit: 'g', calories: 7170 }),
      createQaItem({ food_name: 'Turkey dinner', quantity: 1, unit: 'plate', calories: 2500 }),
    ]);
    expect(flagImplausibleAmounts(response)).toBe(response);
  });

  it('asks the person to check 10,000 eggs and marks only that item for review', () => {
    const response = responseWith([
      createQaItem({ food_name: 'Egg, whole, raw', quantity: 10000, unit: 'count', calories: 715000 }),
      createQaItem({ food_name: 'Toast', quantity: 1, unit: 'slice', calories: 88 }),
    ]);
    const flagged = flagImplausibleAmounts(response);

    expect(flagged.assistant_reply).toBe('That comes to 715,088 calories, with 715,000 from Egg, whole, raw. Check the amount before you save.');
    expect(flagged.next_state.lastAssistantReply).toBe(flagged.assistant_reply);
    expect(flagged.meal.items[0]).toMatchObject({ review_status: 'required', confidence_label: 'Needs Review', is_trusted: false });
    expect(flagged.meal.items[1].review_status).not.toBe('required');
    expect(flagged.next_state.currentMealItems[0].review_status).toBe('required');
    expect(flagged.meal.items[0].calories).toBe(715000);
  });

  it('flags a meal whose items are each plausible but add up to far too much', () => {
    const response = responseWith(Array.from({ length: 4 }, () => createQaItem({ food_name: 'Pizza', quantity: 1, unit: 'pie', calories: 4500 })));
    const flagged = flagImplausibleAmounts(response);

    expect(flagged.assistant_reply).toBe('That comes to 18,000 calories for one meal. Check the amounts before you save.');
    expect(flagged.meal.items.every((entry) => entry.review_status === 'required')).toBe(true);
  });
});
