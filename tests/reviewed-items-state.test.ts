import { describe, expect, it } from 'vitest';

import { createReadyPendingMeal, migratePendingMealState, withReviewedItems } from '@/lib/ai/mealPendingState';
import type { MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import type { ParsedFoodItem } from '@/lib/ai/types';

const food = (food_name: string, quantity = 1): ParsedFoodItem => ({
  food_name, quantity, unit: 'serving', calories: 100 * quantity, protein: 5, carbs: 10, fat: 2, fiber: 0, sugar: 0, sodium: 0, notes: null,
});

const reviewing = (...items: ParsedFoodItem[]): MealAssistantState => createReadyPendingMeal({
  state: {
    currentMealItems: items, pendingClarification: null, lastAssistantQuestion: null, userCorrections: [], saved: false,
    mealType: 'lunch', userName: null, currentMealText: 'lunch', confidenceScore: 0.8, sourceReusableMealId: null, editingMealId: null,
  },
  items,
  rawText: 'lunch',
});

/** What the server works from on the next message. */
const seenByServer = (state: MealAssistantState, items: ParsedFoodItem[]) => migratePendingMealState(withReviewedItems(state, items))
  .currentMealItems.map((item) => `${item.quantity} ${item.food_name}`);

describe('foods changed by hand before the next message', () => {
  const state = reviewing(food('Rice'), food('Chicken'));

  it('keeps an added food', () => {
    expect(seenByServer(state, [food('Rice'), food('Chicken'), food('Protein bar')])).toEqual(['1 Rice', '1 Chicken', '1 Protein bar']);
  });

  it('keeps a changed amount', () => {
    expect(seenByServer(state, [food('Rice', 2), food('Chicken')])).toEqual(['2 Rice', '1 Chicken']);
  });

  it('does not bring back a removed food', () => {
    expect(seenByServer(state, [food('Chicken')])).toEqual(['1 Chicken']);
    expect(seenByServer(state, [])).toEqual([]);
  });

  it('leaves an untouched meal and an open question as they were', () => {
    expect(withReviewedItems(state, state.currentMealItems).pendingMeal).toBe(state.pendingMeal);
    const asked = { ...state, lastAssistantQuestion: 'Which rice was it?' };
    expect(withReviewedItems(asked, [food('Chicken')]).lastAssistantQuestion).toBe('Which rice was it?');
  });
});
