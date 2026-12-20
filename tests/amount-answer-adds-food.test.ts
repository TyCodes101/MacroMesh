import { describe, expect, it, vi } from 'vitest';

import type { MealAssistantItem, MealAssistantModelOutput } from '@/lib/ai/mealAssistantSchema';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';

import { buildQaContext, buildQaState } from './utils/assistantQaHarness';

vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));

const decision = (items: MealAssistantItem[], intent: MealAssistantModelOutput['intent']): MealAssistantModelOutput => ({
  intent, action: 'add_food', assistant_reply: 'ok', items, corrections: [], contains_food_to_log: true, should_lookup_nutrition: true,
  should_save_meal: false, should_ask_clarification: false, clarification_question: null, confidence: 'high',
});
const food = (name: string, quantity: number, unit: string, grams: number, calories: number): MealAssistantItem => ({
  name, brand: null, quantity, unit, modifiers: [], action: 'add', estimate: { grams, calories, protein: 2, carbs: calories / 8, fat: 1 },
});

async function twoTurns(first: string, firstItem: MealAssistantItem, second: string, secondItems: MealAssistantItem[]) {
  const classify = vi.fn()
    .mockResolvedValueOnce(decision([firstItem], 'new_food_item'))
    .mockResolvedValueOnce(decision(secondItems, 'add_to_current_meal'));
  const deps = { classify, generateAssistantReply: vi.fn(async () => null) };
  const one = await runMealAssistant({ message: first, state: buildQaState(), context: buildQaContext() }, deps);
  return runMealAssistant({
    message: second, state: one.next_state, context: buildQaContext(),
    conversationHistory: [{ role: 'user', text: first }, { role: 'assistant', text: one.assistant_reply }],
  }, deps);
}

describe('an amount answer that also adds a food keeps both', () => {
  it('sets the amount on the logged food and adds the new one', async () => {
    const response = await twoTurns(
      'breakfast was grits', food('grits', 1, 'cup', 240, 150),
      '1.5 cups, with a sliced peach', [food('peach', 1, 'medium', 150, 59)],
    );
    const names = response.meal.items.map((item) => item.food_name.toLowerCase());
    expect(names.some((name) => name.includes('grits'))).toBe(true);
    expect(names.some((name) => name.includes('peach'))).toBe(true);
    expect(response.meal.items.find((item) => /grits/i.test(item.food_name))?.quantity).toBe(1.5);
  });

  it('an amount alone still only changes the amount', async () => {
    const response = await twoTurns(
      'breakfast was grits', food('grits', 1, 'cup', 240, 150),
      'actually 2 cups', [food('grits', 2, 'cup', 480, 300)],
    );
    expect(response.meal.items).toHaveLength(1);
    expect(response.meal.items[0]!.quantity).toBe(2);
  });
});
