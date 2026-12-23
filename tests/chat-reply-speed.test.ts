import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { warmFoodTables } from '@/lib/ai/warmFoodTables';
import { buildFoodSearchResponse } from '@/lib/food-search';
import { resolveNutritionEstimate } from '@/lib/nutrition/resolver';
import { usdaTableProvider } from '@/lib/nutrition/providers/usdaTable';
import type { NutritionLookupProvider } from '@/lib/nutrition/types';
import { buildQaState } from './utils/assistantQaHarness';

beforeEach(() => { vi.stubEnv('OPENAI_API_KEY', ''); });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

it('spends no second AI call on a food the chat already read', async () => {
  vi.stubEnv('OPENAI_API_KEY', 'sk-test');
  const asked: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    asked.push(new URL(input instanceof Request ? input.url : input).hostname);
    return new Response('{}', { status: 404 });
  }));
  const lookup = (text: string, alreadyRead: boolean) => resolveNutritionEstimate({ text, mealType: 'lunch', alreadyRead });
  await lookup('zorbin crumble one', true);
  expect(asked).not.toContain('api.openai.com');
  await lookup('zorbin crumble two', false);
  expect(asked).toContain('api.openai.com');
});

it('runs the second search for each food side by side and keeps the same foods in order', async () => {
  const foods = ['zorbin stew', 'quimbo salad', 'farlo bake'];
  let running = 0;
  let most = 0;
  const looked: string[] = [];
  const reply = await runMealAssistant({ message: foods.join(', '), state: buildQaState() }, {
    classify: async () => ({
      intent: 'new_food_item', action: 'add_food', operations: [], assistant_reply: '', contains_food_to_log: true, contains_quantity_update: false,
      target_item: null, target_item_id: null, target_item_index: null, should_mutate_pending_meal: true, assistant_reply_goal: '',
      items: foods.map(name => ({ name, brand: null, quantity: 1, unit: 'cup', modifiers: [], action: 'add' as const, databaseName: `${name}, prepared`,
        estimate: { calories: 200, protein: 10, carbs: 20, fat: 8, grams: 240 } })) as never,
      corrections: [], should_lookup_nutrition: true, should_save_meal: false, should_ask_clarification: false, clarification_question: null, confidence: 'medium',
    }),
    generateAssistantReply: async () => null,
    resolveItemNutrition: async ({ item }) => {
      looked.push(item.name);
      if (item.name.endsWith('prepared')) { running += 1; most = Math.max(most, running); await wait(20); running -= 1; }
      return null;
    },
  });
  expect(most).toBe(3);
  expect(looked.filter(name => name.endsWith('prepared'))).toHaveLength(3);
  expect(reply.meal.items.map(item => item.food_name.toLowerCase())).toEqual(foods);
});

it('does not wait on outside databases for a food the bundled USDA table has', async () => {
  const called: string[] = [];
  const outside = (id: string): NutritionLookupProvider => ({ id, lookup: async () => { called.push(id); return null; } });
  const run = (query: string, bundledAnswerIsEnough: boolean) => buildFoodSearchResponse({ query, customFoods: [], favoriteMeals: [], recentMeals: [] }, {
    bundledAnswerIsEnough, providers: [usdaTableProvider, outside('open-food-facts'), outside('fatsecret')],
    ai: { resolveQuery: async () => { called.push('rewrite'); return null; }, rankCandidates: async () => null },
  });
  const chat = await run('2 tbsp olive oil', true);
  expect(called).toEqual([]);
  expect(chat.results[0]).toMatchObject({ id: 'provider:usda-fdc:usda 2710186', calories: 252 });
  // Search still lists what the other databases have, and an unknown food still asks them.
  expect((await run('2 tbsp olive oil', false)).results[0]?.id).toBe('provider:usda-fdc:usda 2710186');
  expect(called).toEqual(expect.arrayContaining(['open-food-facts', 'fatsecret']));
  called.length = 0;
  await run('zorbin crumble four', true);
  expect(called).toEqual(expect.arrayContaining(['open-food-facts', 'fatsecret', 'rewrite']));
});

it('starts the second search while a slow first one is still waiting', async () => {
  const looked: string[] = [];
  let secondStartedEarly = false;
  let firstDone = false;
  await runMealAssistant({ message: 'zorbin stew', state: buildQaState() }, {
    classify: async () => ({
      intent: 'new_food_item', action: 'add_food', operations: [], assistant_reply: '', contains_food_to_log: true, contains_quantity_update: false,
      target_item: null, target_item_id: null, target_item_index: null, should_mutate_pending_meal: true, assistant_reply_goal: '',
      items: [{ name: 'zorbin stew', brand: null, quantity: 1, unit: 'cup', modifiers: [], action: 'add' as const, databaseName: 'zorbin stew, prepared',
        estimate: { calories: 200, protein: 10, carbs: 20, fat: 8, grams: 240 } }] as never,
      corrections: [], should_lookup_nutrition: true, should_save_meal: false, should_ask_clarification: false, clarification_question: null, confidence: 'medium',
    }),
    generateAssistantReply: async () => null,
    resolveItemNutrition: async ({ item }) => {
      looked.push(item.name);
      if (item.name.endsWith('prepared')) secondStartedEarly = !firstDone;
      else { await wait(600); firstDone = true; }
      return null;
    },
  });
  expect(secondStartedEarly).toBe(true);
  expect(looked.filter(name => name.endsWith('prepared'))).toHaveLength(1);
});

it('warms the food lists without asking anything outside the server', async () => {
  const fetchMock = vi.fn(async () => new Response('{}', { status: 404 }));
  vi.stubGlobal('fetch', fetchMock);
  await warmFoodTables();
  expect(fetchMock).not.toHaveBeenCalled();
});
