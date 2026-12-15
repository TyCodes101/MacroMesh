import { describe, expect, it, vi } from 'vitest';

import type { MealAssistantModelOutput, MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import type { ParsedFoodItem, ParsedMealResponse } from '@/lib/ai/types';

function buildState(): MealAssistantState {
  return {
    currentMealItems: [], pendingClarification: null, lastAssistantQuestion: null, userCorrections: [], saved: false,
    mealType: 'lunch', userName: 'Tyler', currentMealText: null, confidenceScore: 0.82, sourceReusableMealId: null,
    editingMealId: null, lastAssistantReply: null, activeTopic: null, activeMode: null, activeQuestion: null,
    previousIntent: null, previousUserMessage: null,
  };
}

async function log(message: string) {
  const response = await runMealAssistant({ message, state: buildState() });
  return response.meal.items;
}

const total = (items: Array<{ calories: number }>) => items.reduce((sum, item) => sum + item.calories, 0);

describe('Chipotle bowls and burritos built from official components', () => {
  it('counts carnitas instead of dropping it (1,000-chat cc0380)', async () => {
    const items = await log('chipotle bowl, carnitas, white rice, sour cream, mild salsa and lettuce');
    expect(items).toHaveLength(1);
    expect(items[0]?.food_name).toMatch(/carnitas/i);
    // 210 rice + 210 carnitas + 110 sour cream + 25 salsa + 5 lettuce
    expect(items[0]?.calories).toBe(560);
  });

  it('does not log the guac or chicken a second time next to the bowl (cc0373)', async () => {
    const items = await log('chipotle bowl, chicken, brown rice, pinto beans, guac, fajita veggies and lettuce');
    expect(items).toHaveLength(1);
    expect(total(items)).toBe(775);
  });

  it.each([
    ['chipotle bowl with steak and white rice', /steak/i, 360],
    ['chipotle bowl with barbacoa and white rice', /barbacoa/i, 380],
    ['chipotle bowl with sofritas, brown rice and black beans', /sofritas/i, 490],
    ['chipotle bowl with double chicken and white rice', /double chicken/i, 570],
  ])('knows every protein: %s', async (message, name, calories) => {
    const items = await log(message);
    expect(items).toHaveLength(1);
    expect(items[0]?.food_name).toMatch(name);
    expect(items[0]?.calories).toBe(calories);
  });

  it('splits two proteins half and half the way Chipotle portions them', async () => {
    const items = await log('chipotle bowl with chicken and steak and white rice');
    expect(items).toHaveLength(1);
    expect(items[0]?.calories).toBe(210 + 90 + 75);
  });

  it('adds the flour tortilla to a burrito and keeps steak inside it', async () => {
    const items = await log('chipotle burrito with steak, black beans, cheese');
    expect(items).toHaveLength(1);
    expect(items[0]?.food_name).toMatch(/^Chipotle burrito with steak/i);
    expect(items[0]?.unit).toBe('burrito');
    expect(items[0]?.calories).toBe(320 + 150 + 110 + 130);
  });

  it('never builds a Verified total around a protein it has no numbers for', async () => {
    const items = await log('chipotle bowl with chicken al pastor and white rice');
    expect(items.every((item) => item.confidence_label !== 'Verified')).toBe(true);
  });

  it('builds tacos from the shells and fillings, and keeps it an estimate when the shell is unknown', async () => {
    const crispy = await log('2 crispy chicken tacos from chipotle with cheese and lettuce');
    expect(crispy).toHaveLength(1);
    expect(crispy[0]?.calories).toBe(2 * 70 + 180 + 110 + 5);
    // The shell is a fallback constant without a catalog record.
    expect(crispy[0]?.confidence_label).toBe('Estimated');

    const unknownShell = await log('chipotle tacos with steak');
    expect(unknownShell).toHaveLength(1);
    expect(unknownShell[0]?.food_name).toMatch(/3 tacos.*steak/i);
    expect(unknownShell[0]?.confidence_label).toBe('Estimated');
  });

  it('does not guess one component for a bowl with no ingredients', async () => {
    const items = await log('a chipotle bowl');
    expect(items).toHaveLength(1);
    expect(items[0]?.food_name).toBe('Chipotle bowl');
  });

  it('labels a bowl with no listed ingredients as an estimate, not Verified', async () => {
    const items = await log('a chipotle bowl');
    expect(items[0]?.confidence_label).not.toBe('Verified');
  });

  it('drops a separate topping item the model returned next to a complete Chipotle bowl', async () => {
    const bowl: ParsedFoodItem = {
      food_name: 'Chipotle bowl with brown rice, chicken, lettuce, pinto beans, fajita veggies, guacamole',
      quantity: 1, unit: 'bowl', calories: 775, protein: 47, carbs: 71, fat: 36.5, fiber: 19, sugar: 0, sodium: 1250,
      notes: 'Built from Chipotle official component nutrition.', is_trusted: true, source_type: 'OFFICIAL_RESTAURANT',
      source_name: 'Chipotle official nutrition', confidence_label: 'Verified', matched_query: null, original_user_text: null,
      provider_used: 'local-verified-catalog', used_ai_fallback: false, catalog_food_id: null,
    };
    const chicken: ParsedFoodItem = {
      ...bowl, food_name: 'Chicken breast, grilled', unit: 'serving', calories: 187, protein: 35, carbs: 0, fat: 4,
      fiber: 0, sodium: 80, source_type: 'GENERIC_REFERENCE', confidence_label: 'Matched', source_name: 'USDA', provider_used: 'usda',
    };
    const resolved: ParsedMealResponse = {
      needs_clarification: false, clarifying_question: null, meal_type: 'lunch', confidence_score: 0.9, items: [bowl, chicken],
      totals: { calories: 962, protein: 82, carbs: 71, fat: 40.5, fiber: 19, sugar: 0, sodium: 1330 },
    };
    const decision: MealAssistantModelOutput = {
      intent: 'new_food_item', assistant_reply: 'Got it.', corrections: [], should_lookup_nutrition: true,
      should_save_meal: false, should_ask_clarification: false, clarification_question: null, confidence: 'high',
      items: [
        { name: 'Chipotle bowl', brand: 'Chipotle', quantity: 1, unit: 'bowl', modifiers: ['brown rice', 'pinto beans', 'guac', 'fajita veggies', 'lettuce'], action: 'add' },
        { name: 'chicken', brand: null, quantity: 1, unit: 'serving', modifiers: [], action: 'add' },
      ],
    };
    const response = await runMealAssistant(
      { message: 'chipotle bowl, chicken, brown rice, pinto beans, guac, fajita veggies and lettuce', state: buildState() },
      { classify: vi.fn().mockResolvedValue(decision), resolveItemNutrition: vi.fn().mockResolvedValue(resolved) },
    );
    expect(response.meal.items.map((item) => item.food_name)).toEqual([bowl.food_name]);
  });

  it('keeps a separately ordered side when the message adds one later', async () => {
    const response = await runMealAssistant({
      message: 'add a side of chicken',
      state: { ...buildState(), currentMealItems: [], currentMealText: null },
    });
    expect(response.meal.items.some((item) => /chicken/i.test(item.food_name))).toBe(true);
  });
});

describe('Chipotle review findings', () => {
  it('estimates a burrito with no fillings instead of logging only the tortilla as Verified', async () => {
    const items = await log('a chipotle burrito');
    expect(items).toHaveLength(1);
    expect(items[0]?.calories).toBeGreaterThan(700);
    expect(items[0]?.confidence_label).not.toBe('Verified');
  });

  it('leaves out a protein or topping the person said no to', async () => {
    const items = await log('chipotle bowl with chicken, white rice, no steak');
    expect(items[0]?.calories).toBe(390);
    expect(items[0]?.food_name).not.toMatch(/steak/i);
    const noSourCream = await log('chipotle bowl with chicken, white rice, without sour cream');
    expect(noSourCream[0]?.food_name).not.toMatch(/sour cream/i);
  });

  it('does not add rice and beans to a salad', async () => {
    const items = await log('chipotle salad with chicken and lettuce');
    expect(items[0]?.calories).toBe(185);
  });

  it('keeps a separately ordered side of the same protein', async () => {
    const message = 'chipotle bowl with chicken and white rice plus a separate side of chicken';
    const base = {
      quantity: 1, fiber: 0, sugar: 0, sodium: 0, notes: '', is_trusted: true, source_type: 'OFFICIAL_RESTAURANT' as const,
      source_name: 'Chipotle official nutrition', confidence_label: 'Verified' as const, matched_query: null, original_user_text: null,
      provider_used: 'local-verified-catalog', used_ai_fallback: false, catalog_food_id: null,
    };
    const bowl: ParsedFoodItem = { ...base, food_name: 'Chipotle bowl with white rice, chicken', unit: 'bowl', calories: 390, protein: 36, carbs: 40, fat: 11 };
    const side: ParsedFoodItem = { ...base, food_name: 'Chipotle chicken', unit: 'serving', calories: 180, protein: 32, carbs: 0, fat: 7 };
    const resolved: ParsedMealResponse = {
      needs_clarification: false, clarifying_question: null, meal_type: 'lunch', confidence_score: 0.9, items: [bowl, side],
      totals: { calories: 570, protein: 68, carbs: 40, fat: 18, fiber: 0, sugar: 0, sodium: 0 },
    };
    const decision: MealAssistantModelOutput = {
      intent: 'new_food_item', assistant_reply: 'Got it.', corrections: [], should_lookup_nutrition: true,
      should_save_meal: false, should_ask_clarification: false, clarification_question: null, confidence: 'high',
      items: [
        { name: 'Chipotle bowl', brand: 'Chipotle', quantity: 1, unit: 'bowl', modifiers: ['chicken', 'white rice'], action: 'add' },
        { name: 'side of chicken', brand: 'Chipotle', quantity: 1, unit: 'serving', modifiers: [], action: 'add' },
      ],
    };
    const response = await runMealAssistant(
      { message, state: buildState() },
      { classify: vi.fn().mockResolvedValue(decision), resolveItemNutrition: vi.fn().mockResolvedValue(resolved) },
    );
    expect(total(response.meal.items)).toBe(570);
  });
});
