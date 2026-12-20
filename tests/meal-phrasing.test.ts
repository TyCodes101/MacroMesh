import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { normalizeMealPhrasing } from '@/lib/ai/messageAmounts';
import { findUsdaRow } from '@/lib/nutrition/usdaTable';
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

describe('normalizeMealPhrasing', () => {
  it.each([
    ['my serving of cooked quinoa was 150g', '150g cooked quinoa'],
    ['roasted beets, weighed 5 oz', '5 oz roasted beets'],
    ['Boiled spinach — 90 g', '90 g Boiled spinach'],
    ['lunch was 1½ cups cooked black beans', '1 1/2 cups cooked black beans'],
    ['ate one and a half cups cooked oatmeal', '1.5 cups cooked oatmeal'],
    ['had four flour tortillas with lunch', '4 flour tortillas'],
    ['my topping was 1¼ tbsp honey', '1 1/4 tbsp honey'],
    ['2 slices toast + 20g butter', '2 slices toast and 20g butter'],
    ['100g grilled turkey breast without skin', '100g grilled skinless turkey breast'],
    ['60 g lentils cooked and 1 cup rice', '60 g cooked lentils and 1 cup rice'],
    ['45 g of raw blueberries for dessert', '45 g of raw blueberries'],
    ['add 1.5 cups nonfat greek yogurt to my day', 'add 1.5 cups nonfat greek yogurt'],
  ])('%s', (input, expected) => {
    expect(normalizeMealPhrasing(input)).toBe(expected);
  });

  it('keeps product names that start with a number word and leaves corrections and questions alone', () => {
    expect(normalizeMealPhrasing('Five Guys cheeseburger')).toBe('Five Guys cheeseburger');
    expect(normalizeMealPhrasing('actually make it 2 eggs')).toBe('actually make it 2 eggs');
    expect(normalizeMealPhrasing('how much protein is in 100g of tofu?')).toBe('how much protein is in 100g of tofu?');
  });
});

describe('reviewed USDA names', () => {
  it('point at rows that exist in the bundled table', () => {
    const spoken = JSON.parse(readFileSync('data/usda-spoken.json', 'utf8')) as { names: Record<string, number> };
    for (const [name, id] of Object.entries(spoken.names)) expect(findUsdaRow(name)?.f, name).toBe(id);
  });
});

type Row = { food_name: string; quantity: number; unit: string; calories: number; confidence_label: string };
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

// Each food keeps the amount the person said: never a default serving, never a different weight.
describe('meal phrasing through the meal-assistant route (offline)', () => {
  it.each([
    ['my serving of cooked quinoa was 150g', [['quinoa', 150, 'g', 170, 190]]],
    ['Boiled spinach — 90 g', [['spinach', 90, 'g', 15, 30]]],
    ['ate one and a half cups cooked black beans', [['black beans', 1.5, 'cup', 320, 360]]],
    ['had four flour tortillas with lunch', [['tortilla', 4, 'tortilla', 560, 680]]],
    ['my topping was 1¼ tbsp honey', [['honey', 1.25, 'tbsp', 70, 90]]],
    ['45 g of raw blueberries for dessert', [['blueberr', 45, 'g', 22, 30]]],
    ['add 1.5 cups nonfat greek yogurt to my day', [['greek yogurt', 1.5, 'cup', 180, 220]]],
    ['3 oz light tuna in water', [['tuna', 3, 'oz', 66, 80]]],
    ['2 falafel patties, 40g hummus and 90g raw red tomatoes', [['falafel', 2, 'patty', 100, 125], ['hummus', 40, 'g', 85, 105], ['tomato', 90, 'g', 14, 18]]],
    ['50g hummus and 120g tomatoes', [['hummus', 50, 'g', 110, 130], ['tomato', 120, 'g', 19, 24]]],
  ] as const)('%s', async (message, expected) => {
    const rows = await log(message);
    expect(rows).toHaveLength(expected.length);
    for (const [word, qty, unit, min, max] of expected) {
      const row = rows.find(r => r.name.includes(word));
      expect(row, `${word} in ${JSON.stringify(rows)}`).toBeDefined();
      expect([row!.qty, row!.unit]).toEqual([qty, unit]);
      expect(row!.kcal).toBeGreaterThanOrEqual(min);
      expect(row!.kcal).toBeLessThanOrEqual(max);
      expect(row!.label).not.toBe('Verified');
    }
  });

  // A digit counts a packaged product the same way a number word does; it was logged as one bottle.
  it.each([['3 premier protein shakes', 3], ['three premier protein shakes', 3], ['2 fairlife nutrition plan shakes', 2]] as const)('%s', async (message, count) => {
    const [row, ...rest] = await log(message);
    expect(rest).toEqual([]);
    expect([row!.qty, row!.unit]).toEqual([count, 'bottle']);
  });
});
