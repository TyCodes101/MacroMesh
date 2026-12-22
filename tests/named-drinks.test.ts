import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { buildQaState } from './utils/assistantQaHarness';

/** Drinks said by name, through the real route with the AI model and every network provider off. */
vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: vi.fn(async () => null), hasDatabaseConnectionString: () => false }));
vi.mock('@/lib/prisma', () => ({ prisma: { reusableMeal: { findMany: async () => [] }, meal: { findMany: async () => [] } } }));
vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: vi.fn(async () => []), rememberFoodChoice: vi.fn(async () => false) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: vi.fn(async () => null), aiLogIdentity: () => 'anon' }));
vi.mock('@/lib/observability/log', async (orig) => {
  const real = await orig<typeof import('@/lib/observability/log')>();
  return { ...real, log: { ...real.log, info: () => undefined, warn: () => undefined } };
});

beforeAll(() => {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubGlobal('fetch', async () => { throw new Error('network off'); });
});
afterAll(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

async function log(message: string) {
  const { POST } = await import('@/app/api/meal-assistant/route');
  const response = await POST(new Request('http://localhost/api/meal-assistant', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message, state: buildQaState(), context: {}, conversationHistory: [] }),
  }));
  const body = await response.json() as { meal: { items: Array<{ food_name: string; calories: number; confidence_label: string }> } };
  return body.meal.items;
}
const drinkIn = (items: Awaited<ReturnType<typeof log>>) => items.find((item) => /coke|cola|sprite|pepsi/i.test(item.food_name));

it.each([
  ['a coke', 1, 140], ['2 cokes', 1, 280], ['a can of pepsi', 1, 150], ['fries and coke', 2, 140],
  ['big mac and a coke', 2, 140], ['burger king whopper with a coke', 2, 140], ['burger and a sprite', 2, 140],
  ['tacos and two pepsis', 2, 300], ['pizza and a diet coke', 2, 0], ['eggs with a coke zero', 2, 0],
])('%s logs every food with the drink that was named', async (message, count, calories) => {
  const items = await log(message);
  expect(items).toHaveLength(count);
  expect(drinkIn(items)?.calories).toBe(calories);
});

it.each(['large coke', 'cherry coke', 'rum and coke'])('%s is never a zero-calorie Coke or a verified can', async (message) => {
  for (const item of await log(message)) {
    expect(item.food_name).not.toMatch(/zero|diet/i);
    expect(item.confidence_label).not.toBe('Verified');
  }
});

it.each([['12 oz coke', 140], ['16 oz coke', 187], ['a 20 oz pepsi', 250]])('reads the ounces in %s as fluid ounces', async (message, calories) => {
  const [item] = await log(message);
  expect(item!.calories).toBeCloseTo(calories, 0);
});

it('keeps the dish when only the drink was found', async () => {
  const items = await log('whopper with a large coke');
  expect(items.map((item) => item.food_name).join(' ')).toMatch(/whopper.*coke/i);
});
