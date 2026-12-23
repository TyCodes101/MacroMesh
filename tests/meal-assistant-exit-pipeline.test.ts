import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { createReadyPendingMeal } from '@/lib/ai/mealPendingState';
import { sumNutrition } from '@/lib/nutrition';
import { getCatalogFoods, scaleCatalogFood } from '@/lib/nutrition/catalog';

import { buildQaState, createQaItem } from './utils/assistantQaHarness';

/**
 * End-to-end check of everything the meal-assistant route does to a reply after the assistant runs:
 * advice screen, meal contract, the exit check, the large-amount reply, the missed-food note and
 * hotfixes. The assistant itself is replaced so the input is fixed; the route's own code is real.
 * Written before the de-bloat cuts so the cuts can't change what a person sees.
 */
const mocks = vi.hoisted(() => ({ runMealAssistant: vi.fn(), favorites: vi.fn(async () => []), recent: vi.fn(async () => []) }));

vi.mock('@/lib/ai/runMealAssistant', () => ({ runMealAssistant: mocks.runMealAssistant }));
vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: vi.fn(async () => ({ id: 'fixture' })), hasDatabaseConnectionString: () => true }));
vi.mock('@/lib/prisma', () => ({ prisma: { reusableMeal: { findMany: mocks.favorites }, meal: { findMany: mocks.recent } } }));
vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: vi.fn(async () => []), rememberFoodChoice: vi.fn(async () => false) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: vi.fn(async () => null), aiLogIdentity: () => 'anon' }));

import { POST } from '@/app/api/meal-assistant/route';

function assistantReply(items: ParsedFoodItem[], options: { pending?: boolean } = {}): MealAssistantResponse {
  const state = buildQaState({ currentMealItems: items });
  const totals = sumNutrition(items);
  return {
    intent: 'new_food_item',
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
    meal: { items, totals, confidence_score: 0.8 },
    next_state: {
      ...state,
      lastAssistantReply: 'Ready to review.',
      ...(options.pending ? { pendingMeal: { items, totals, mealType: 'lunch', rawText: 'pending' } } : {}),
    },
  } as MealAssistantResponse;
}

async function send(message: string, reply: MealAssistantResponse, ...later: MealAssistantResponse[]) {
  mocks.runMealAssistant.mockResolvedValueOnce(reply);
  for (const next of later) mocks.runMealAssistant.mockResolvedValueOnce(next);
  const response = await POST(new Request('http://localhost/api/meal-assistant', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message, state: buildQaState(), context: {} }),
  }));
  expect(response.status).toBe(200);
  return await response.json() as MealAssistantResponse;
}

const labels = (body: MealAssistantResponse) => body.meal.items.map((item) => [item.food_name, item.calories, item.confidence_label, item.review_status ?? null]);

describe('meal-assistant route exit pipeline', () => {
  beforeEach(() => mocks.runMealAssistant.mockReset());

  it('keeps an unrelated food trusted in every review copy after a product choice', async () => {
    const food = getCatalogFoods().find(food => food.canonicalName === 'Mini Babybel Original')!;
    const cheese = scaleCatalogFood(food, food.servingQuantity, food.servingUnit);
    const egg = createQaItem({ food_name: 'Large egg', quantity: 1, unit: 'egg', calories: 70,
      protein: 6, carbs: 0, fat: 5, original_user_text: 'one egg' });
    const body = await send('Mini Babybel Original', assistantReply([egg, cheese], { pending: true }));
    for (const items of [body.meal.items, body.next_state.currentMealItems, body.next_state.pendingMeal?.items]) {
      expect(items?.[0]).toMatchObject({ food_name: egg.food_name, calories: egg.calories, confidence_label: 'Matched' });
      expect(items?.[1]).toMatchObject({ food_name: cheese.food_name, calories: cheese.calories });
    }
    expect(body.assistant_reply).not.toContain("I'm not sure");
    expect(body.should_save_meal).toBe(false);
  });

  it.each([[1, 1], [1, 0], [0, 1], [0, 0]])('reads only missing meal lists (favorites %i, recent %i)', async (favorites, recent) => {
    mocks.favorites.mockClear();
    mocks.recent.mockClear();
    const meal = { id: 'fixture', title: 'Toast', mealType: 'breakfast' };
    const context = { favoriteMeals: favorites ? [meal] : [], recentMeals: recent ? [meal] : [] };
    mocks.runMealAssistant.mockResolvedValueOnce(assistantReply([createQaItem({ food_name: 'Toast', calories: 90 })]));
    const response = await POST(new Request('http://localhost/api/meal-assistant', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'Toast', state: buildQaState(), context }),
    }));
    expect(response.status).toBe(200);
    expect(mocks.runMealAssistant.mock.calls[0][0].context).toMatchObject(context);
    expect(mocks.favorites).toHaveBeenCalledTimes(1 - favorites);
    expect(mocks.recent).toHaveBeenCalledTimes(1 - recent);
  });

  it('passes a normal meal through with its labels', async () => {
    const body = await send('2 eggs and toast', assistantReply([
      createQaItem({ food_name: 'Egg, whole', quantity: 2, unit: 'egg', calories: 143, protein: 12.6, carbs: 0.8, fat: 9.5, original_user_text: '2 eggs' }),
      createQaItem({ food_name: 'Toast', quantity: 1, unit: 'slice', calories: 88, protein: 3, carbs: 16, fat: 1, original_user_text: 'toast' }),
    ]));
    expect(body.assistant_reply).toBe('Ready to review.');
    expect(labels(body)).toEqual([['Egg', 143, 'Matched', null], ['Toast', 88, 'Estimated', null]]);
    expect(body).toMatchSnapshot();
  });

  it('keeps a stated huge amount, marks it Needs Review and asks the person to check it', async () => {
    const body = await send('10000 eggs and toast', assistantReply([
      createQaItem({ food_name: 'Egg, whole', quantity: 10000, unit: 'egg', calories: 715000, protein: 63000, carbs: 3600, fat: 47500, original_user_text: '10000 eggs' }),
      createQaItem({ food_name: 'Toast', quantity: 1, unit: 'slice', calories: 88, protein: 3, carbs: 16, fat: 1, original_user_text: 'toast' }),
    ], { pending: true }));
    expect(body.assistant_reply).toBe('That comes to 715,088 calories, with 715,000 from egg. Check the amount before you save.');
    expect(body.next_state.lastAssistantReply).toBe(body.assistant_reply);
    expect(body.meal.items[0]).toMatchObject({ calories: 715000, confidence_label: 'Needs Review', review_status: 'required', is_trusted: false });
    expect(body.next_state.currentMealItems[0]).toMatchObject({ confidence_label: 'Needs Review', review_status: 'required' });
    expect(body.next_state.pendingMeal?.items[0]).toMatchObject({ confidence_label: 'Needs Review', review_status: 'required' });
    // "Toast" names no amount, so its one slice is an assumption.
    expect(body.meal.items[1].confidence_label).toBe('Estimated');
    expect(body).toMatchSnapshot();
  });

  it('puts an unstated blow-up back to one serving for review', async () => {
    const body = await send('a quest bar', assistantReply([
      createQaItem({ food_name: 'Quest protein bar', quantity: 60, unit: 'bar', calories: 11400, protein: 1200, carbs: 1260, fat: 480, original_user_text: 'a quest bar' }),
    ]));
    expect(body.meal.items[0].confidence_label).toBe('Needs Review');
    expect(body.meal.items[0].calories).toBeLessThan(3000);
    expect(body).toMatchSnapshot();
  });

  it('says why a one-unit blow-up needs review', async () => {
    const body = await send('a quest bar', assistantReply([
      createQaItem({ food_name: 'Quest protein bar', quantity: 1, unit: 'bar', calories: 11400, protein: 1200, carbs: 1260, fat: 480, original_user_text: 'a quest bar' }),
    ]));
    expect(body.meal.items[0].confidence_label).toBe('Needs Review');
    // The exit check used to run twice on the meal, so this reason was written twice.
    expect(body.meal.items[0].notes?.match(/looked far too large/g)).toHaveLength(1);
  });

  it('flags every item when each is plausible but the meal adds up to far too much', async () => {
    const plate = (index: number) => createQaItem({ food_name: `Holiday plate ${index}`, quantity: 1, unit: 'plate', calories: 2600, protein: 100, carbs: 250, fat: 133, original_user_text: 'holiday plate' });
    const body = await send('6 holiday plates', assistantReply(Array.from({ length: 6 }, (_, index) => plate(index + 1))));
    expect(body.assistant_reply).toBe('That comes to 15,600 calories for one meal. Check the amounts before you save.');
    expect(body.meal.items.every((item) => item.review_status === 'required' && item.confidence_label === 'Needs Review')).toBe(true);
    expect(body).toMatchSnapshot();
  });

  it('notes a named food the reply missed', async () => {
    const body = await send('2 eggs and a banana', assistantReply([
      createQaItem({ food_name: 'Egg, whole', quantity: 2, unit: 'egg', calories: 143, protein: 12.6, carbs: 0.8, fat: 9.5, original_user_text: '2 eggs' }),
    ]));
    expect(body).toMatchSnapshot();
  });

  it('adds a missed food with one repair parse of just those words', async () => {
    const eggs = createQaItem({ food_name: 'Egg, whole', quantity: 2, unit: 'egg', calories: 143, protein: 12.6, carbs: 0.8, fat: 9.5, original_user_text: '2 eggs' });
    const banana = createQaItem({ food_name: 'Banana, raw', quantity: 1, unit: 'medium', calories: 105, protein: 1.3, carbs: 27, fat: 0.4, original_user_text: 'a banana' });
    const first = assistantReply([eggs]);
    first.next_state = { ...createReadyPendingMeal({ state: first.next_state, items: [eggs], rawText: '2 eggs and a banana' }), lastAssistantReply: 'Ready to review.' };
    const body = await send('2 eggs and a banana', first, assistantReply([banana]));
    expect(mocks.runMealAssistant).toHaveBeenCalledTimes(2);
    const [firstCall, repairCall] = mocks.runMealAssistant.mock.calls;
    expect(firstCall[1].trace).not.toBe(repairCall[1].trace);
    expect(firstCall[1].trace.requestId).toBe(repairCall[1].trace.requestId);
    expect(mocks.runMealAssistant.mock.calls[1]![0]).toMatchObject({ message: 'a banana', conversationHistory: [] });
    expect(labels(body)).toEqual([['Egg', 143, 'Matched', null], ['Banana', 105, 'Matched', null]]);
    expect(body.meal.totals.calories).toBe(248);
    expect(body.assistant_reply).not.toMatch(/I missed/);
    expect(body.assistant_reply).toMatch(/248 calories/);
  });
});
