import { describe, expect, it, vi } from 'vitest';

import type { MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';
import { createReadyPendingMeal } from '@/lib/ai/mealPendingState';
import { repairMissedFoods, type ParseAlone } from '@/lib/ai/repairMissedFoods';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { sumNutrition } from '@/lib/nutrition';

import { buildQaState, createQaItem } from './utils/assistantQaHarness';

const eggs = createQaItem({ food_name: 'Egg, whole', quantity: 2, unit: 'egg', calories: 143, protein: 12.6, carbs: 0.8, fat: 9.5, original_user_text: '2 eggs' });
const toast = createQaItem({ food_name: 'Toast', quantity: 1, unit: 'slice', calories: 88, protein: 3, carbs: 16, fat: 1, original_user_text: 'toast' });
const banana = createQaItem({ food_name: 'Banana, raw', quantity: 1, unit: 'medium', calories: 105, protein: 1.3, carbs: 27, fat: 0.4, original_user_text: 'a banana' });
const cookie = createQaItem({ food_name: 'Chocolate chip cookie', quantity: 1, unit: 'cookie', calories: 78, protein: 1, carbs: 10, fat: 4, original_user_text: 'cookie' });

function reply(items: ParsedFoodItem[], options: { pending?: boolean; intent?: MealAssistantResponse['intent']; clarification?: string | null } = {}): MealAssistantResponse {
  const base = buildQaState({ currentMealItems: items });
  const state = options.pending === false ? base : createReadyPendingMeal({ state: base, items, rawText: 'test meal' });
  return {
    intent: options.intent ?? 'new_food_item',
    action: 'add_food',
    assistant_reply: 'Ready to review.',
    items: [],
    corrections: [],
    contains_food_to_log: true,
    should_lookup_nutrition: true,
    should_save_meal: false,
    should_ask_clarification: false,
    clarification_question: null,
    confidence: 'high',
    meal: { items, totals: sumNutrition(items), confidence_score: 0.8 },
    next_state: { ...state, lastAssistantReply: 'Ready to review.', pendingClarification: options.clarification ?? null },
  } as MealAssistantResponse;
}

function parser(result: MealAssistantResponse | Error) {
  return vi.fn<ParseAlone>(async () => {
    if (result instanceof Error) throw result;
    return result;
  });
}

describe('one repair for a listed food the reply left out', () => {
  it('parses only the missed words, once, on a fresh meal, and adds the food', async () => {
    const first = reply([eggs, toast]);
    const parseAlone = parser(reply([banana]));
    const { response, repair } = await repairMissedFoods(first, '2 eggs, toast and a banana', parseAlone);

    expect(parseAlone).toHaveBeenCalledTimes(1);
    const [text, freshState] = parseAlone.mock.calls[0]!;
    expect(text).toBe('a banana');
    expect(freshState.currentMealItems).toEqual([]);
    expect(freshState.pendingMeal).toBeNull();

    expect(repair).toEqual({ status: 'accepted', missed: ['a banana'], added: ['Banana, raw'] });
    expect(response.meal.items.map((item) => item.food_name)).toEqual(['Egg, whole', 'Toast', 'Banana, raw']);
    expect(response.meal.totals.calories).toBe(336);
    expect(response.next_state.currentMealItems).toHaveLength(3);
    // The review changed, so it's a new version with a new save key: a save of the old review can't pass as this one.
    expect(response.next_state.pendingMeal?.version).toBe(first.next_state.pendingMeal!.version + 1);
    expect(response.next_state.pendingMeal?.idempotencyKey).not.toBe(first.next_state.pendingMeal!.idempotencyKey);
    expect(response.next_state.pendingMeal?.totals.calories).toBe(336);
    expect(response.assistant_reply).toMatch(/336 calories/);
    expect(response.next_state.lastAssistantReply).toBe(response.assistant_reply);
  });

  it('leaves the foods already logged exactly as they were', async () => {
    const first = reply([eggs, toast]);
    const { response } = await repairMissedFoods(first, '2 eggs, toast and a banana', parser(reply([banana])));
    expect(response.meal.items.slice(0, 2)).toEqual([eggs, toast]);
  });

  it('keeps the note when a restaurant named elsewhere could apply to the missed food', async () => {
    const burger = createQaItem({ food_name: "McDonald's Hamburger", calories: 250, source_type: 'OFFICIAL_RESTAURANT', original_user_text: "McDonald's hamburger" });
    const parseAlone = parser(reply([createQaItem({ food_name: 'French fries', calories: 365, original_user_text: 'large fries' })]));
    const { repair } = await repairMissedFoods(reply([burger]), "McDonald's hamburger and a large fries", parseAlone);
    expect(repair).toMatchObject({ status: 'skipped', reason: 'brand_context', missed: ['a large fries'] });
    expect(parseAlone).not.toHaveBeenCalled();
  });

  it('repairs when the missed words carry their own brand', async () => {
    const { repair } = await repairMissedFoods(reply([eggs]), "2 eggs and a Starbucks grande latte", parser(reply([createQaItem({ food_name: 'Starbucks Caffe Latte Grande', calories: 190, source_type: 'OFFICIAL_RESTAURANT', original_user_text: 'Starbucks grande latte' })])));
    expect(repair.status).toBe('accepted');
  });

  it('drops a repaired item that covers no missed food', async () => {
    const { response, repair } = await repairMissedFoods(reply([eggs, toast]), '2 eggs, toast and a banana', parser(reply([banana, cookie])));
    expect(repair.added).toEqual(['Banana, raw']);
    expect(response.meal.items.map((item) => item.food_name)).not.toContain('Chocolate chip cookie');
  });

  it('adds what it can and reports the rest as partial', async () => {
    const { response, repair } = await repairMissedFoods(reply([eggs]), '2 eggs, a banana, and 6 oz shrimp', parser(reply([banana])));
    expect(repair.status).toBe('partial');
    expect(repair.missed).toEqual(['a banana', '6 oz shrimp']);
    expect(response.meal.items).toHaveLength(2);
  });

  it.each([
    ['the repair call fails', new Error('model unavailable')],
    ['the repair asks a question instead', reply([], { clarification: 'Which banana?' })],
    ['the repair finds nothing', reply([])],
    ['the repair returns only an unrelated food', reply([cookie])],
  ])('keeps the meal unchanged when %s', async (_label, result) => {
    const first = reply([eggs, toast]);
    const parseAlone = parser(result);
    const { response, repair } = await repairMissedFoods(first, '2 eggs, toast and a banana', parseAlone);
    expect(parseAlone).toHaveBeenCalledTimes(1);
    expect(repair.status).toBe('exhausted');
    expect(response).toBe(first);
  });

  it.each([
    ['nothing was missed', '2 eggs and toast', reply([eggs, toast])],
    ['one dish has "and" in its name', 'mac and cheese', reply([createQaItem({ food_name: 'Macaroni and cheese', calories: 310 })])],
    ['the message corrects itself', 'actually no banana, just 2 eggs and toast', reply([eggs, toast])],
    ['the message removes a food', 'remove the toast and the banana', reply([eggs], { intent: 'remove_item' })],
    ['the reply asks a question first', '2 eggs, toast and a banana', reply([eggs, toast], { clarification: 'How was the toast made?' })],
    ['there is no meal under review', '2 eggs, toast and a banana', reply([eggs, toast], { pending: false })],
    ['a restaurant named elsewhere could apply to the missed food', "McDonald's hamburger and a large fries", reply([createQaItem({ food_name: "McDonald's Hamburger", calories: 250, source_type: 'OFFICIAL_RESTAURANT', original_user_text: "McDonald's hamburger" })])],
    ['more than three foods were missed', 'eggs, a banana, an apple, a pear, 2 plums', reply([createQaItem({ food_name: 'Egg, whole', calories: 72, original_user_text: 'eggs' })])],
  ])('makes no repair call when %s', async (_label, message, first) => {
    const parseAlone = parser(reply([banana]));
    const { response, repair } = await repairMissedFoods(first, message, parseAlone);
    expect(parseAlone).not.toHaveBeenCalled();
    expect(repair.status).toBe('skipped');
    expect(response).toBe(first);
  });
});

it('counts a missed food once when repair returns duplicate candidates', async () => {
  const { response } = await repairMissedFoods(reply([eggs]), '2 eggs and a banana', parser(reply([banana, banana])));
  expect(response.meal.items.map(item => item.food_name)).toEqual(['Egg, whole', 'Banana, raw']);
});
