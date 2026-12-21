import { describe, expect, it, vi } from 'vitest';

import type { MealAssistantModelOutput } from '@/lib/ai/mealAssistantSchema';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { foodIdentityViolations } from '@/lib/nutrition/trust/identityGate';

import { buildQaContext, buildQaState } from './utils/assistantQaHarness';

vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: vi.fn(async () => []), rememberFoodChoice: vi.fn(async () => false) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));

type ModelItem = { name: string; brand: string | null; quantity: number; unit: string };

async function logWithModel(message: string, item: ModelItem) {
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
  const decision: MealAssistantModelOutput = {
    intent: 'new_food_item', action: 'add_food', assistant_reply: 'Got it.', corrections: [], contains_food_to_log: true,
    items: [{ ...item, modifiers: [], action: 'add', estimate: null }],
    should_lookup_nutrition: true, should_save_meal: false, should_ask_clarification: false, clarification_question: null, confidence: 'high',
  };
  return runMealAssistant({ message, state: buildQaState(), context: buildQaContext() }, {
    classify: vi.fn(async () => decision), generateAssistantReply: vi.fn(async () => null), saveMeal: async () => undefined,
  });
}

describe('count words the parser uses as a unit', () => {
  it('are not part of the food name the record must match', () => {
    expect(foodIdentityViolations("1 item McDonald's Big Mac", "McDonald's Big Mac", "McDonald's")).toEqual([]);
    expect(foodIdentityViolations('2 items Burger King Whopper', 'Whopper', 'Burger King')).toEqual([]);
  });

  // Live 2026-12-21: "big mac" came back as "1 item McDonald's Big Mac" and the app asked "Which big mac was it?".
  it('log an official chain item named with "item" as verified, without a question', async () => {
    const response = await logWithModel('big mac', { name: "McDonald's Big Mac", brand: "McDonald's", quantity: 1, unit: 'item' });
    expect(response.meal?.items).toHaveLength(1);
    expect(response.meal?.items[0]).toMatchObject({ food_name: "McDonald's Big Mac", calories: 580, confidence_label: 'Verified' });
    expect(response.assistant_reply).not.toMatch(/not sure|Which big mac/i);
  });

  it('scale a counted chain item', async () => {
    const response = await logWithModel('2 whoppers', { name: 'Whopper', brand: 'Burger King', quantity: 2, unit: 'items' });
    expect(response.meal?.items[0]).toMatchObject({ quantity: 2, calories: 1320, confidence_label: 'Verified' });
  });
});
