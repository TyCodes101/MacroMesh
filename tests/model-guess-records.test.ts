import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createFoodPipelineTrace } from '@/lib/ai/foodPipelineTrace';
import { findMissingFoods } from '@/lib/ai/missingFoods';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { usdaNamedRow } from '@/lib/ai/missingFoods';
import { finalizeFoodItem } from '@/lib/nutrition/trust/finalize';
import { gradeCase } from '../scripts/grade-match.mjs';
import { buildQaState } from './utils/assistantQaHarness';

beforeEach(() => { vi.stubEnv('OPENAI_API_KEY', ''); });
afterEach(() => { vi.unstubAllEnvs(); });

type Food = { name: string; quantity: number; unit: string; calories: number; brand?: string };

/** The model read these foods and no lookup found them, so its own calories would be logged. */
const say = (message: string, foods: Food[], records: Record<string, ParsedFoodItem> = {}, trace = createFoodPipelineTrace()) => runMealAssistant({ message, state: buildQaState() }, {
  trace,
  classify: async () => { trace.decisionPath = 'model'; return {
    intent: 'new_food_item', action: 'add_food', operations: [], assistant_reply: '', contains_food_to_log: true, contains_quantity_update: false,
    target_item: null, target_item_id: null, target_item_index: null, should_mutate_pending_meal: true, assistant_reply_goal: '',
    items: foods.map(({ calories, brand = null, ...food }) => ({ ...food, brand, modifiers: [], action: 'add' as const,
      estimate: { calories, protein: calories / 16, carbs: calories / 8, fat: calories / 36, grams: 150 } })) as never,
    corrections: [], should_lookup_nutrition: true, should_save_meal: false, should_ask_clarification: false, clarification_question: null, confidence: 'medium',
  }; },
  generateAssistantReply: async () => null,
  resolveItemNutrition: async ({ item }) => {
    const known = records[item.name];
    return known ? { items: [known], assumptions: [], confidence_score: 0.9 } as never : null;
  },
});
const rows = async (message: string, foods: Food[]) => (await say(message, foods)).meal.items.map(item => [item.food_name, Math.round(item.calories), item.source_type === 'AI_ESTIMATE']);

describe('records before the model\'s own calories', () => {
  it('uses the USDA record for a food the model guessed', async () => {
    expect(await rows('5 oz grilled pork chop', [{ name: 'Grilled pork chop', quantity: 5, unit: 'oz', calories: 200 }]))
      .toEqual([['Grilled pork chop', 259, false]]);
  });

  it('keeps the model\'s row when the record is far from its estimate', async () => {
    expect(await rows('half cup cooked buckwheat', [{ name: 'Cooked buckwheat', quantity: 0.5, unit: 'cup', calories: 80 }]))
      .toEqual([['Cooked Buckwheat', 80, true]]);
  });

  it('keeps the number of foods the model found', async () => {
    expect(await rows('baked salmon, 1 large fillet', [{ name: 'Baked salmon fillet', quantity: 1, unit: 'fillet', calories: 350 }])).toHaveLength(1);
  });

  it('never lets one record stand in for two foods', async () => {
    const message = '1 cup white rice, 1 cup brown rice, 5 oz grilled pork chop';
    const meal = await say(message, [
      { name: 'White rice', quantity: 1, unit: 'cup', calories: 205 }, { name: 'Brown rice', quantity: 1, unit: 'cup', calories: 218 },
      { name: 'Grilled pork chop', quantity: 5, unit: 'oz', calories: 200 },
    ], { 'White rice': usdaNamedRow('1 cup white rice', message)!, 'Brown rice': usdaNamedRow('1 cup brown rice', message)! });
    expect(meal.meal.items.map(item => item.food_name.toLowerCase())).toEqual([expect.stringContaining('white'), expect.stringContaining('brown'), 'grilled pork chop']);
    expect(meal.meal.items[2]!.source_type).not.toBe('AI_ESTIMATE');
  });

  it('leaves a food USDA cannot read to the model', async () => {
    expect(await rows('1 cup zorbin stew', [{ name: 'Zorbin stew', quantity: 1, unit: 'cup', calories: 240 }])).toEqual([['Zorbin Stew', 240, true]]);
  });
});

it('never trusts a community entry for a restaurant item', () => {
  const row = { food_name: "Dunkin' Donuts Glazed", calories: 260, protein: 4, carbs: 31, fat: 13, confidence_label: 'Matched' as const, source_type: 'COMMERCIAL_DATABASE' as never,
    match_type: null as never, review_status: undefined as never, notes: null as never, source_name: 'Open Food Facts community database', quantity: 1, unit: 'piece' };
  expect(finalizeFoodItem(row, 'a dunkin glazed donut').confidence_label).toBe('Estimated');
  expect(finalizeFoodItem({ ...row, food_name: "McDonald's Chicken McNuggets 10 Piece", calories: 410, protein: 23, carbs: 26, fat: 24 }, '6 count mcdonalds nuggets').confidence_label).toBe('Needs Review');
  expect(finalizeFoodItem({ ...row, food_name: 'Glazed Donut' }, 'a glazed donut').notes ?? '').not.toMatch(/other people/);
});

it.each([
  ['a large bannana and 2 eggs', ['Banana', 'Eggs'], []],
  ['movie night, had 3 tacos and a beer', ['Tacos', 'Beer'], []],
  ['1 cup dry oats, before cooking', ['Dry oats'], []],
  ['a cheese omelette, nothing else in it', ['Cheese omelette'], []],
  // Still reported: a real food, a food nobody knows, and a food whose name is one letter from another.
  ['2 eggs, a zorbin wrap', ['Eggs'], ['a zorbin wrap']],
  ['chicken soup, had 2 rolls', ['Rolls'], ['chicken soup']],
  ['a peach, 2 oz peanuts and a pear', ['Peanuts', 'Pear'], ['a peach']],
])('%s', (message, logged, missing) => {
  expect(findMissingFoods(message, logged)).toEqual(missing);
});

it('never scores a failed request as right', () => {
  const failed = { turns: [{ text: 'soup', error: 500, actual: [] }] };
  for (const mode of ['vague', 'no_match', 'match']) expect(gradeCase({ mode, expect: [] }, failed)).toMatchObject({ pass: false, reason: 'request_failed' });
});
