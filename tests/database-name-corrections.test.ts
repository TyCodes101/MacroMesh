import { describe, expect, it, vi } from 'vitest';

import type { MealAssistantModelOutput } from '@/lib/ai/mealAssistantSchema';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';

import { buildQaContext, buildQaState, createQaItem } from './utils/assistantQaHarness';

vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: vi.fn(async () => []), rememberFoodChoice: vi.fn(async () => false) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));

const decision = (name: string, quantity: number, unit: string): MealAssistantModelOutput => ({
  intent: 'quantity_change', action: 'update_item_quantity', assistant_reply: 'Updated.', corrections: [], contains_food_to_log: true,
  items: [{ name, brand: null, quantity, unit, modifiers: [], action: 'update', estimate: null }],
  should_lookup_nutrition: true, should_save_meal: false, should_ask_clarification: false, clarification_question: null, confidence: 'high',
});

async function correct(message: string, items: ReturnType<typeof createQaItem>[], model: MealAssistantModelOutput) {
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
  return runMealAssistant({ message, state: buildQaState({ currentMealItems: items }), context: buildQaContext() }, {
    classify: vi.fn(async () => model), generateAssistantReply: vi.fn(async () => null), saveMeal: async () => undefined,
  });
}

// Live 2026-12-21: "3 eggs fried" then "actually make that 2 eggs" left 3 eggs and replied that nothing changed,
// because the logged row was named the database way, "Egg, Whole, Fried, Cooked In Oil".
describe('a count correction finds a food logged under its database name', () => {
  const eggs = createQaItem({ food_name: 'Egg, Whole, Fried, Cooked In Oil', quantity: 3, unit: 'large egg', calories: 270, protein: 18, carbs: 2, fat: 21 });

  for (const message of ['actually make that 2 eggs', 'make that 2 eggs', 'it was 2 eggs']) {
    it(message, async () => {
      const response = await correct(message, [eggs], decision('Egg, Whole, Fried, Cooked In Oil', 2, 'large egg'));
      expect(response.next_state.currentMealItems).toHaveLength(1);
      expect(response.next_state.currentMealItems[0]).toMatchObject({ quantity: 2, calories: 180 });
      expect(response.assistant_reply).not.toMatch(/I don.t see|nothing changed/);
    });
  }

  it('changes only the named food in a meal with two database rows', async () => {
    const rice = createQaItem({ food_name: 'Rice, White, Long-grain, Regular, Cooked', quantity: 1, unit: 'cup', calories: 205, protein: 4, carbs: 45, fat: 0 });
    const response = await correct('make that 2 eggs', [rice, eggs], decision('Egg, Whole, Fried, Cooked In Oil', 2, 'large egg'));
    const [riceAfter, eggsAfter] = response.next_state.currentMealItems;
    expect(riceAfter).toMatchObject({ food_name: rice.food_name, quantity: 1, calories: 205 });
    expect(eggsAfter).toMatchObject({ quantity: 2, calories: 180 });
  });
});

// Review on #217: a database-name head must not outrank another row that also fits the words.
it('asks instead of guessing when two rows are eggs', async () => {
  const fried = createQaItem({ food_name: 'Egg, Whole, Fried, Cooked In Oil', quantity: 2, unit: 'large egg', calories: 180, protein: 12, carbs: 1, fat: 14 });
  const scrambled = createQaItem({ food_name: 'Scrambled eggs', quantity: 2, unit: 'large egg', calories: 182, protein: 12, carbs: 2, fat: 13 });
  const response = await correct('the eggs were 140 calories', [fried, scrambled], decision('eggs', 1, 'serving'));
  const [friedAfter, scrambledAfter] = response.next_state.currentMealItems;
  expect(friedAfter).toMatchObject({ calories: 180 });
  expect(scrambledAfter).toMatchObject({ calories: 182 });
});
