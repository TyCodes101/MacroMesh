import { describe, expect, it, vi } from 'vitest';

import type { MealAssistantItem, MealAssistantModelOutput } from '@/lib/ai/mealAssistantSchema';
import { runMealAssistant, withConsistentEstimate } from '@/lib/ai/runMealAssistant';
import type { ParsedFoodItem } from '@/lib/ai/types';

import { buildQaContext, buildQaMealResponse, buildQaState, createQaItem } from './utils/assistantQaHarness';

type Estimate = NonNullable<MealAssistantItem['estimate']>;

function item(name: string, quantity: number, unit: string | null, estimate: Estimate | null, brand: string | null = null): MealAssistantItem {
  return { name, brand, quantity, unit, modifiers: [], action: 'add', estimate };
}

function decisionFor(items: MealAssistantItem[]): MealAssistantModelOutput {
  return {
    intent: 'new_food_item',
    action: 'add_food',
    assistant_reply: 'Got it.',
    items,
    corrections: [],
    contains_food_to_log: true,
    should_lookup_nutrition: true,
    should_save_meal: false,
    should_ask_clarification: false,
    clarification_question: null,
    confidence: 'high',
  };
}

async function logWith(message: string, items: MealAssistantItem[], record: ParsedFoodItem | null) {
  return runMealAssistant({ message, state: buildQaState(), context: buildQaContext() }, {
    classify: vi.fn(async () => decisionFor(items)),
    resolveItemNutrition: vi.fn(async () => (record ? buildQaMealResponse([record]) : null)),
    generateAssistantReply: vi.fn(async () => null),
  });
}

const impossibleShake: Estimate = { grams: 414, calories: 150, protein: 42, carbs: 6, fat: 3 };

describe('estimate sanity', () => {
  it('raises calories that come in below the macros', () => {
    expect(withConsistentEstimate(item('protein shake', 1, 'bottle', impossibleShake)).estimate?.calories).toBe(219);
    const fine = item('apple', 1, null, { grams: 180, calories: 95, protein: 0.5, carbs: 25, fat: 0.3 });
    expect(withConsistentEstimate(fine)).toBe(fine);
  });

  it('logs the branded 42 g shake from the database instead of an impossible estimate', async () => {
    const record: ParsedFoodItem = {
      ...createQaItem({
      food_name: 'Fairlife Core Power Elite 42g Protein Shake',
      quantity: 1,
      unit: 'bottle',
      calories: 230,
      protein: 42,
      carbs: 8,
      fat: 3.5,
        source_type: 'GENERIC_REFERENCE',
      }),
      match_type: 'exact_branded',
      confidence_label: 'Matched',
    };
    const response = await logWith('No the 42 gram one', [item('Protein Shake', 1, 'bottle', impossibleShake, 'Fairlife')], record);
    expect(response.meal.items[0].calories).toBe(230);
    expect(response.meal.items[0].food_name).toMatch(/Core Power Elite/);

    const unlabeled = await logWith('No the 42 gram one', [item('Protein Shake', 1, 'bottle', impossibleShake, 'Fairlife')], { ...record, match_type: null, confidence_label: 'Estimated' });
    expect(unlabeled.meal.items[0].calories).toBe(230);
  });

  it('never logs an estimate with fewer calories than its macros', async () => {
    const response = await logWith('fairlife 42 gram shake', [item('Protein Shake', 1, 'bottle', impossibleShake, 'Fairlife')], null);
    const logged = response.meal.items[0];
    expect(logged.calories).toBeGreaterThanOrEqual(4 * logged.protein + 4 * logged.carbs + 9 * logged.fat - 1);
  });
});

it('does not replace a resolver clarification with an unverified model estimate', async () => { const entry = item('mysteryfruit puree', 1, 'serving', { grams: 100, calories: 100, protein: 4, carbs: 20, fat: 1 }); const question = 'The nutrition total did not match the items. Can you confirm the foods and portions?'; const resolver = vi.fn(async () => ({ ...buildQaMealResponse([]), needs_clarification: true, clarifying_question: question })); const response = await runMealAssistant({ message: 'I ate 1 serving mysteryfruit puree', state: buildQaState(), context: buildQaContext() }, { classify: vi.fn(async () => decisionFor([entry])), resolveItemNutrition: resolver, generateAssistantReply: vi.fn(async () => null) }); expect(resolver).toHaveBeenCalled(); expect(response.meal.items).toEqual([]); expect(response.assistant_reply).toContain(question); });