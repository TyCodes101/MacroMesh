import { describe, expect, it, vi } from 'vitest';

import type { MealAssistantModelOutput } from '@/lib/ai/mealAssistantSchema';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';

import { buildQaContext, buildQaState, createQaItem } from './utils/assistantQaHarness';

vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: vi.fn(async () => []), rememberFoodChoice: vi.fn(async () => false) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));

const message = 'about 2 cups of penne with 4 oz grilled chicken';
const pasta = createQaItem({ food_name: 'Cooked pasta', quantity: 1, unit: 'cup', calories: 220, protein: 8, carbs: 43, fat: 1 });
const chicken = createQaItem({ food_name: 'Chicken, Breast, Roasted, Skin Not Eaten', quantity: 3, unit: 'oz', calories: 142, protein: 27, carbs: 0, fat: 3 });

const switchDecision: MealAssistantModelOutput = {
  intent: 'correction', action: 'update_item_name', target_item: 'Cooked pasta', assistant_reply: 'Updated.', corrections: [], contains_food_to_log: true,
  items: [
    { name: 'penne pasta, cooked', brand: null, quantity: 2, unit: 'cup', modifiers: [], action: 'replace', estimate: { grams: 280, calories: 390, protein: 14, carbs: 76, fat: 2 } },
    { name: 'grilled chicken breast', brand: null, quantity: 4, unit: 'oz', modifiers: [], action: 'replace', estimate: { grams: 113, calories: 188, protein: 35, carbs: 0, fat: 4 } },
  ],
  should_lookup_nutrition: true, should_save_meal: false, should_ask_clarification: false, clarification_question: null, confidence: 'high',
};

async function followUp(model: MealAssistantModelOutput) {
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
  return runMealAssistant({ message, state: buildQaState({ currentMealItems: [pasta, chicken] }), context: buildQaContext() }, {
    classify: vi.fn(async () => model), generateAssistantReply: vi.fn(async () => null), saveMeal: async () => undefined,
  });
}

// Live 2026-12-21: "pasta with chicken" then "about 2 cups of penne with 4 oz grilled chicken" kept the first
// chicken row beside the new one (720 kcal), or put "2 cups" on the chicken.
describe('a follow-up that restates every food replaces the rows instead of adding to them', () => {
  it('sets each food to its own amount, with one chicken row', async () => {
    const response = await followUp(switchDecision);
    const items = response.next_state.currentMealItems;
    expect(items.filter((item) => /chicken/i.test(item.food_name))).toHaveLength(1);
    expect(items.filter((item) => /pasta|penne/i.test(item.food_name))).toHaveLength(1);
    const chickenRow = items.find((item) => /chicken/i.test(item.food_name))!;
    expect(chickenRow.calories).toBeGreaterThan(150);
    expect(chickenRow.calories).toBeLessThan(210);
    expect(chickenRow.unit).toBe('oz');
    expect(items.find((item) => /pasta|penne/i.test(item.food_name))!.unit).toMatch(/cup/);
  });

  it('still adds a second chicken when the person says so', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
    const response = await runMealAssistant({ message: 'add another 4 oz grilled chicken', state: buildQaState({ currentMealItems: [pasta, chicken] }), context: buildQaContext() }, {
      classify: vi.fn(async () => ({ ...switchDecision, intent: 'add_to_current_meal', action: 'add_food', target_item: null, items: [{ ...switchDecision.items[1]!, action: 'add' }] }) as MealAssistantModelOutput),
      generateAssistantReply: vi.fn(async () => null), saveMeal: async () => undefined,
    });
    expect(response.next_state.currentMealItems.filter((item) => /chicken/i.test(item.food_name))).toHaveLength(2);
  });
});
