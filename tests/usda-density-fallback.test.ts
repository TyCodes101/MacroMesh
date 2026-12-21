import { describe, expect, it, vi } from 'vitest';

import type { MealAssistantItem, MealAssistantModelOutput } from '@/lib/ai/mealAssistantSchema';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { usdaDensityEstimate } from '@/lib/nutrition/usdaDensity';

import { buildQaContext, buildQaState } from './utils/assistantQaHarness';

vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));

type Estimate = NonNullable<MealAssistantItem['estimate']>;
const estimate = (grams: number, calories: number): Estimate => ({ grams, calories, protein: calories * 0.2 / 4, carbs: calories * 0.5 / 4, fat: calories * 0.3 / 9 });

async function logWithoutRecord(message: string, item: MealAssistantItem) {
  const response = await runMealAssistant({ message, state: buildQaState(), context: buildQaContext() }, {
    classify: vi.fn(async (): Promise<MealAssistantModelOutput> => ({
      intent: 'new_food_item', action: 'add_food', assistant_reply: 'Got it.', items: [item], corrections: [],
      contains_food_to_log: true, should_lookup_nutrition: true, should_save_meal: false,
      should_ask_clarification: false, clarification_question: null, confidence: 'high',
    })),
    resolveItemNutrition: vi.fn(async () => null),
    generateAssistantReply: vi.fn(async () => null),
  });
  return response.meal.items;
}

describe('a model estimate takes its nutrients from USDA when the food is one USDA row', () => {
  it('uses USDA per-gram nutrients at the model grams, and stays Estimated', async () => {
    const [logged] = await logWithoutRecord('a bowl of chicken noodle soup', {
      name: 'chicken noodle soup', brand: null, quantity: 1, unit: 'bowl', modifiers: [], action: 'add', estimate: estimate(350, 150),
    });
    const usda = usdaDensityEstimate({ name: 'chicken noodle soup', quantity: 1, unit: 'bowl', modelGrams: 350 });
    expect(usda?.gramsFrom).toBe('model');
    expect(logged.calories).toBe(usda!.calories);
    expect(logged.calories).not.toBe(150);
    expect(logged.confidence_label).toBe('Estimated');
    expect(logged.notes).toMatch(/USDA FoodData Central FDC \d+/);
  });

  it("prefers USDA's own household portion over the model grams", () => {
    const usda = usdaDensityEstimate({ name: 'pork sausage', quantity: 2, unit: 'patty', modelGrams: 150 });
    expect(usda?.gramsFrom).toBe('usda_portion');
    expect(usda?.grams).toBe(70);
  });

  it('leaves branded foods and foods with no single USDA row to the estimate', async () => {
    expect(usdaDensityEstimate({ name: 'chicken noodle soup', brand: 'Campbell\'s', quantity: 1, unit: 'can', modelGrams: 300 })).toBeNull();
    const [logged] = await logWithoutRecord('a bowl of dragonfruit poke', {
      name: 'dragonfruit poke', brand: null, quantity: 1, unit: 'bowl', modifiers: [], action: 'add', estimate: estimate(400, 520),
    });
    expect(logged.calories).toBe(520);
    expect(logged.source_type).toBe('AI_ESTIMATE');
  });

  it('never uses a raw row for food the person cooked', async () => {
    // Live: "3 eggs scrambled" was parsed as "Egg, whole, raw" and logged at the raw row's 215 kcal.
    expect(usdaDensityEstimate({ name: 'Egg, whole, raw', quantity: 3, unit: 'large', modelGrams: 150, modifiers: ['preparation: scrambled'] })).toBeNull();
    expect(usdaDensityEstimate({ name: 'Egg, whole, raw', quantity: 2, unit: 'large', modelGrams: 100 })).toBeNull();
    expect(usdaDensityEstimate({ name: 'chicken breast, raw', quantity: 1, unit: 'breast', modelGrams: 170 })).toBeNull();
    const [logged] = await logWithoutRecord('2 eggs over easy', {
      name: 'Egg, whole, raw', brand: null, quantity: 2, unit: 'large', modifiers: ['preparation: fried'], action: 'add', estimate: estimate(92, 180),
    });
    expect(logged.food_name).toBe('Egg, Whole, Fried');
    expect(logged.notes ?? '').not.toMatch(/raw/i);
  });

  it('still uses a raw row when the person said raw, or for produce eaten raw', () => {
    expect(usdaDensityEstimate({ name: 'Egg, whole, raw', quantity: 1, unit: 'large', modelGrams: 50, modifiers: ['preparation: raw'] })).not.toBeNull();
    expect(usdaDensityEstimate({ name: 'pear', quantity: 1, unit: 'large', modelGrams: 230 })).not.toBeNull();
  });

  it("uses USDA's default row only when the model's own number is far from it", () => {
    // Live: "1.5 cups of chili" came back at 240 kcal (about 63 kcal per 100 g); USDA chili is about 119.
    const wrong = usdaDensityEstimate({ name: 'chili', quantity: 1.5, unit: 'cup', modelGrams: 380, modelCalories: 240 });
    expect(wrong?.rowName).toMatch(/chili/i);
    expect(wrong!.calories).toBeGreaterThan(400);
    // A guess near USDA's default keeps the model's own number (a preparation it may know about).
    expect(usdaDensityEstimate({ name: 'chili', quantity: 1.5, unit: 'cup', modelGrams: 380, modelCalories: 430 })).toBeNull();
    expect(usdaDensityEstimate({ name: 'chili', quantity: 1.5, unit: 'cup', modelGrams: 380 })).toBeNull();
  });

  it("takes the amount from USDA, never the model's grams, when it overrules the model", () => {
    // Live on PR 219: "a hot dog on a bun" at the model's 150 g became 444 kcal; one USDA sandwich is 102 g.
    const counted = usdaDensityEstimate({ name: 'Hot Dog On Bun', quantity: 1, unit: 'serving', modelGrams: 150, modelCalories: 300 });
    expect(counted?.gramsFrom).toBe('usda_portion');
    expect(counted!.grams).toBe(102);
    expect(counted!.calories).toBeLessThan(330);
    // A bowl has no USDA amount, so a far-off guess on a default row stays the model's.
    expect(usdaDensityEstimate({ name: 'chili', quantity: 1, unit: 'bowl', modelGrams: 380, modelCalories: 240 })).toBeNull();
  });
});
