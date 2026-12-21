import { describe, expect, it, vi } from 'vitest';

import type { MealAssistantItem, MealAssistantModelOutput } from '@/lib/ai/mealAssistantSchema';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';

import { buildQaContext, buildQaState, createQaItem } from './utils/assistantQaHarness';

vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: vi.fn(async () => []), rememberFoodChoice: vi.fn(async () => false) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));

const part = (name: string, quantity: number, unit: string, grams: number, calories: number): MealAssistantItem => ({
  name, brand: null, quantity, unit, modifiers: [], action: 'add', estimate: { grams, calories, protein: calories * 0.2 / 4, carbs: calories * 0.5 / 4, fat: calories * 0.3 / 9 },
});
const addParts = (items: MealAssistantItem[]): MealAssistantModelOutput => ({
  intent: 'add_to_current_meal', action: 'add_food', target_item: null, assistant_reply: 'Added.', corrections: [], contains_food_to_log: true, items,
  should_lookup_nutrition: true, should_save_meal: false, should_ask_clarification: false, clarification_question: null, confidence: 'high',
});

async function followUp(message: string, logged: ReturnType<typeof createQaItem>, items: MealAssistantItem[]) {
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
  const response = await runMealAssistant({ message, state: buildQaState({ currentMealItems: [logged] }), context: buildQaContext() }, {
    classify: vi.fn(async () => addParts(items)), generateAssistantReply: vi.fn(async () => null), saveMeal: async () => undefined,
  });
  return response.next_state.currentMealItems;
}

const bowl = createQaItem({ food_name: 'Burrito bowl, chicken', quantity: 450, unit: 'g', calories: 725, protein: 60, carbs: 60, fat: 25 });
const parts = [part('brown rice', 0.5, 'cup', 100, 110), part('black beans', 0.5, 'cup', 86, 115), part('grilled chicken', 4, 'oz', 113, 180), part('guacamole', 4, 'oz', 113, 230)];

// Live on PR 219: "a chicken burrito bowl" then "with brown rice, black beans, chicken and guac" kept the
// 725 kcal bowl beside its own parts (1,224 kcal).
describe('a follow-up listing what was in the dish replaces the dish with its parts', () => {
  it('logs the parts in place of the bowl', async () => {
    const items = await followUp('with brown rice, black beans, chicken and guac', bowl, parts);
    expect(items.some((item) => /burrito bowl/i.test(item.food_name))).toBe(false);
    expect(items.filter((item) => /chicken/i.test(item.food_name))).toHaveLength(1);
    expect(items.some((item) => /guac/i.test(item.food_name))).toBe(true);
  });

  it('keeps the dish when the follow-up adds sides', async () => {
    const sandwich = createQaItem({ food_name: 'Turkey sandwich', quantity: 1, unit: 'sandwich', calories: 320 });
    const items = await followUp('with chips and a pickle', sandwich, [part('potato chips', 1, 'oz', 28, 150), part('dill pickle', 1, 'spear', 35, 5)]);
    expect(items.some((item) => /turkey sandwich/i.test(item.food_name))).toBe(true);
    expect(items).toHaveLength(3);
  });

  it('keeps the dish when the person says add', async () => {
    const items = await followUp('add rice and chicken too', bowl, parts.slice(0, 3));
    expect(items.some((item) => /burrito bowl/i.test(item.food_name))).toBe(true);
  });
});
