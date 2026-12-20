import { describe, expect, it, vi } from 'vitest';
import { tidyMessyMeal } from '@/lib/ai/messyInput';
import { buildQaState } from './utils/assistantQaHarness';
import { resolveCorpusNutrition } from './utils/corpusNutrition';

vi.mock('@/lib/ai/runMealAssistant', async (orig) => {
  const real = await orig<typeof import('@/lib/ai/runMealAssistant')>();
  return {
    ...real,
    runMealAssistant: (input: Parameters<typeof real.runMealAssistant>[0], deps: Parameters<typeof real.runMealAssistant>[1] = {}) =>
      real.runMealAssistant(input, { ...deps, resolveItemNutrition: resolveCorpusNutrition, saveMeal: async () => undefined }),
  };
});
vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: vi.fn(async () => null), hasDatabaseConnectionString: () => false }));
vi.mock('@/lib/prisma', () => ({ prisma: { reusableMeal: { findMany: async () => [] }, meal: { findMany: async () => [] } } }));
vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: vi.fn(async () => []), rememberFoodChoice: vi.fn(async () => false) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: vi.fn(async () => null), aiLogIdentity: () => 'anon' }));

describe('tidyMessyMeal', () => {
  it.each([
    ['um so i had like 90 grams of cooked oatmeal', '90 grams of cooked oatmeal'],
    ['uh let\'s see I ate one cup of milk', '1 cup of milk'],
    ['2 eggs 1 cup milk 30g walnuts', '2 eggs, 1 cup milk, 30g walnuts'],
    ['1 cup cooked quinoa half cup cooked lentils', '1 cup cooked quinoa, half cup cooked lentils'],
    ['2 oz turkey half a bagel 1 tbsp jam', '2 oz turkey, half a bagel, 1 tbsp jam'],
    ['cottage cheese low fat 150g', '150g low fat cottage cheese'],
    ['turkey breast cooked skinless 90g', '90g cooked skinless turkey breast'],
    ['salmon 5 oz baked', '5 oz baked salmon'],
    ['cottage cheese (small curd, lowfat) 150g', '150g cottage cheese small curd lowfat'],
    ['Cheetos Baked 1 oz', '1 oz Cheetos Baked'],
    ['🍎 1 apple', '1 apple'],
    ['dinner 🍝 2 cups cooked spaghetti', 'dinner 2 cups cooked spaghetti'],
    ['3 apples 🍎🍎🍎', '3 apples'],
    ['Snack - 10 almonds; 1 string cheese', 'Snack: 10 almonds, 1 string cheese'],
    ['lunch = 5 oz cooked shrimp', 'lunch: 5 oz cooked shrimp'],
    ['1 cup cooked quinoa / 1 cup cooked lentils', '1 cup cooked quinoa, 1 cup cooked lentils'],
    ['2 tbsp PB', '2 tbsp peanut butter'],
    ['1 tbsp evoo w/ 2 cups cooked kale', '1 tbsp olive oil with 2 cups cooked kale'],
    ['crushed 3 oreos lol', '3 oreos'],
    ['snacked on 20 almonds ngl', '20 almonds'],
    ['a tablespoon of jam on 2 slices of toast', '1 tablespoon of jam and 2 slices of toast'],
    ['chicken tikka masala 2 servings', '2 servings chicken tikka masala'],
    ['post workout: 1 cup cooked white rice', '1 cup cooked white rice'],
    ['1 cup cooked oatmeal and 1 tbsp brown sugar on top', '1 cup cooked oatmeal and 1 tbsp brown sugar'],
    ['had 2 slices pizza after practice', '2 slices pizza'],
  ])('%s', (input, expected) => {
    expect(tidyMessyMeal(input)).toBe(expected);
  });

  it.each([
    'what should I eat for dinner?',
    'subway italian bmt 6 inch',
    '1 1/2 cups cooked rice',
    'half a cup of beans',
    '2 🍎',
    'rice and 🍗🍗',
    'pb and j',
    'PB&J sandwich',
    'peanut butter on toast',
    'a whole pizza',
    'actually make that 3',
  ])('leaves %s alone', (input) => {
    expect(tidyMessyMeal(input)).toBe(input);
  });
});

type Row = { food_name: string; quantity: number; unit: string; calories: number; confidence_label?: string };
async function log(message: string) {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', async () => { throw new Error('Offline evaluation'); });
  try {
    const { POST } = await import('@/app/api/meal-assistant/route');
    const res = await POST(new Request('http://localhost/api/meal-assistant', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message, state: buildQaState(), context: {}, conversationHistory: [] }),
    }));
    const body = await res.json();
    return ((body.meal?.items ?? []) as Row[]).map(i => ({ name: i.food_name.toLowerCase(), qty: i.quantity, unit: i.unit, kcal: i.calories, label: i.confidence_label }));
  } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
}

// Each food keeps its own amount; nothing is merged into one row named after the whole sentence.
describe('messy meals through the meal-assistant route (offline)', () => {
  it.each([
    ['um so i had like 2 slices of whole wheat bread', [['bread', 2, 'slice', 150, 175]]],
    ['2 slices whole wheat bread 1 tbsp salted butter', [['bread', 2, 'slice', 150, 175], ['butter', 1, 'tbsp', 95, 110]]],
    ['150g cooked brown rice 100g cooked broccoli', [['rice', 150, 'g', 160, 185], ['broccoli', 100, 'g', 30, 40]]],
    ['chicken breast cooked skinless 120g', [['chicken', 120, 'g', 185, 215]]],
    ['🍳 2 hard boiled eggs', [['egg', 2, 'egg', 125, 165]]],
    ['munched 25g raw almonds lol', [['almond', 25, 'g', 135, 155]]],
    ['1 cup cooked lentils / 1 cup cooked brown rice', [['lentil', 1, 'cup', 210, 245], ['rice', 1, 'cup', 230, 260]]],
  ] as const)('%s', async (message, expected) => {
    const rows = await log(message);
    expect(rows, JSON.stringify(rows)).toHaveLength(expected.length);
    for (const [word, qty, unit, min, max] of expected) {
      const row = rows.find(r => r.name.includes(word));
      expect(row, `${word} in ${JSON.stringify(rows)}`).toBeDefined();
      expect([row!.qty, row!.unit]).toEqual([qty, unit]);
      expect(row!.kcal).toBeGreaterThanOrEqual(min);
      expect(row!.kcal).toBeLessThanOrEqual(max);
      expect(row!.label).not.toBe('Verified');
    }
  });
});
