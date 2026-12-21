import { describe, expect, it, vi } from 'vitest';

import type { MealAssistantModelOutput } from '@/lib/ai/mealAssistantSchema';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { splitHomemadeDish } from '@/lib/nutrition/homemadeDishes';

import { buildQaContext, buildQaState } from './utils/assistantQaHarness';

vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: vi.fn(async () => []), rememberFoodChoice: vi.fn(async () => false) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));

const item = (name: string, quantity: number, unit: string, calories: number) => ({
  name, brand: null, quantity, unit, modifiers: [], action: 'add' as const, estimate: { grams: null, calories, protein: 0, carbs: 0, fat: 0 },
});

// Live 2026-12-21: "grilled cheese with 2 slices of cheddar and butter" logged a whole grilled cheese (398)
// plus the cheddar and butter again (672 total).
describe('a dish listed with its own parts is not counted twice', () => {
  const message = 'grilled cheese with 2 slices of cheddar and butter';

  it('keeps the named parts and adds only the bread', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
    const decision: MealAssistantModelOutput = {
      intent: 'new_food_item', action: 'add_food', assistant_reply: 'Logged.', corrections: [], contains_food_to_log: true,
      items: [item('grilled cheese sandwich', 1, 'sandwich', 398), item('cheddar cheese', 2, 'slice', 226), item('butter', 1, 'tbsp', 102)],
      should_lookup_nutrition: true, should_save_meal: false, should_ask_clarification: false, clarification_question: null, confidence: 'high',
    };
    const response = await runMealAssistant({ message, state: buildQaState(), context: buildQaContext() }, {
      classify: vi.fn(async () => decision), generateAssistantReply: vi.fn(async () => null), saveMeal: async () => undefined,
    });
    const items = response.next_state.currentMealItems;
    expect(items.some((row) => /grilled cheese/i.test(row.food_name))).toBe(false);
    expect(items.filter((row) => /bread/i.test(row.food_name))).toHaveLength(1);
    expect(items.filter((row) => /cheddar|cheese/i.test(row.food_name))).toHaveLength(1);
    expect(items.filter((row) => /butter/i.test(row.food_name))).toHaveLength(1);
    const total = items.reduce((sum, row) => sum + row.calories, 0);
    expect(total).toBeGreaterThan(380);
    expect(total).toBeLessThan(550);
  });

  it('leaves a plain grilled cheese whole', () => {
    expect(splitHomemadeDish(item('grilled cheese sandwich', 1, 'sandwich', 398), 'a grilled cheese')).toBeNull();
  });

  it('splits a grilled cheese whose parts the parser kept inside it', () => {
    const split = splitHomemadeDish(item('grilled cheese sandwich', 1, 'sandwich', 398), 'grilled cheese with american cheese and butter');
    expect(split?.items.map((part) => part.name)).toEqual(['white bread', 'cheese slices', 'butter']);
  });
});
