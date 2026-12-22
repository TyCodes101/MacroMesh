import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { buildFoodSearchResponse, type FoodSearchResolverOutput } from '@/lib/food-search';
import { usdaTableProvider } from '@/lib/nutrition/providers/usdaTable';
import type { NutritionLookupProvider } from '@/lib/nutrition/types';
import { buildQaState } from './utils/assistantQaHarness';

beforeEach(() => { vi.stubEnv('OPENAI_API_KEY', ''); });
afterEach(() => { vi.unstubAllEnvs(); });

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const slowDatabase = (ms: number): NutritionLookupProvider => ({ id: 'usda-fdc', lookup: async () => { await wait(ms); return null; } });
const rewrite = (query: string): FoodSearchResolverOutput => ({ normalizedQuery: query, aliases: [], brandIntent: null, restaurantIntent: null,
  servingHint: null, amountHint: null, modifiers: [], category: 'generic', confidence: 0.9, needsDatabaseLookup: true,
  shouldAskClarification: false, clarificationQuestion: null }) as FoodSearchResolverOutput;

async function search(query: string, databaseMs: number, headStart: number | undefined) {
  const events: string[] = [];
  const database = slowDatabase(databaseMs);
  const result = await buildFoodSearchResponse({ query, customFoods: [], favoriteMeals: [], recentMeals: [] }, {
    resolverHeadStartMs: headStart,
    catalogFoods: [],
    providers: [{ ...database, lookup: async context => { const found = await database.lookup(context); events.push('database done'); return found; } }],
    ai: { resolveQuery: async ({ rawQuery }) => { events.push('rewrite asked'); return rewrite(rawQuery); }, rankCandidates: async () => null },
  });
  return { events, result };
}

it('asks for the rewrite while slow databases are still answering, once', async () => {
  const { events, result } = await search('zorbin crumble one', 120, 10);
  expect(events[0]).toBe('rewrite asked');
  expect(events.filter(event => event === 'rewrite asked')).toHaveLength(1);
  expect(result.usedResolver).toBe(true);
});

it('still waits for databases that answer quickly, and by default', async () => {
  expect((await search('zorbin crumble two', 0, 200)).events[0]).toBe('database done');
  expect((await search('zorbin crumble three', 30, undefined)).events[0]).toBe('database done');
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
