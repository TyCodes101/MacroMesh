import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { statedCaloriesAnswer } from '@/lib/ai/userCalories';
import { settledFoods } from '@/lib/nutrition/trust/finalize';

vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: vi.fn(async () => null), hasDatabaseConnectionString: () => false }));
vi.mock('@/lib/prisma', () => ({ prisma: { reusableMeal: { findMany: async () => [] }, meal: { findMany: async () => [] } } }));
vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: vi.fn(async () => []), rememberFoodChoice: vi.fn(async () => false) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: vi.fn(async () => null), aiLogIdentity: () => 'anon' }));

beforeAll(() => {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
});
afterAll(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function chat(...messages: string[]) {
  const { POST } = await import('@/app/api/meal-assistant/route');
  let state: unknown = {};
  let body;
  for (const message of messages) {
    const response = await POST(new Request('http://localhost/api/meal-assistant', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message, state, context: {}, conversationHistory: [] }),
    }));
    body = await response.json();
    state = body.next_state;
  }
  const rows = (body.meal.items as Array<{ food_name: string; quantity: number; calories: number; confidence_label: string }>)
    .map((item) => ({ name: item.food_name, qty: item.quantity, kcal: Math.round(item.calories), label: item.confidence_label }));
  return { rows, reply: body.assistant_reply as string };
}

describe('a menu item said the usual way', () => {
  it.each([
    ['a big mac', 580], ['i had a big mac', 580], ['a mcdouble', 390], ['a grande caffe latte from starbucks', 190],
    ["McDonald's Egg McMuffin", 310], ["a McDonald's Egg McMuffin", 310],
  ])('keeps "%s" Verified', async (said, kcal) => {
    expect((await chat(said)).rows).toMatchObject([{ kcal, label: 'Verified' }]);
  });

  it.each(['a big mac no cheese', 'a big mac with extra patty'])('still flags "%s"', async (said) => {
    expect((await chat(said)).rows[0]!.label).toBe('Needs Review');
  });

  it('does not trust plain toast for rye', async () => {
    const rye = (await chat('2 poached eggs and a slice of rye toast')).rows.find((row) => /toast|rye/i.test(row.name));
    expect(['Verified', 'Matched'].includes(rye!.label) && !/rye/i.test(rye!.name)).toBe(false);
  });
});

describe('a follow-up about another food', () => {
  it('leaves an untouched food its label and asks nothing about it', async () => {
    const larger = await chat('big mac and fries', 'large fries');
    expect(larger.rows.find((row) => /big mac/i.test(row.name))!.label).toBe('Verified');
    const dropped = await chat('2 eggs, 4 oz chicken breast, a glass of orange juice', 'chicken was 6 oz', 'drop the juice');
    expect(dropped.rows).toHaveLength(2);
    expect(dropped.reply).not.toMatch(/not sure that's the right/);
  });

  it('still judges a food the message names, or a card nothing changed on', () => {
    const row = (food_name: string) => ({ food_name, quantity: 1, unit: 'item', calories: 500, confidence_label: 'Verified' }) as never;
    const [mac, fries] = [row("McDonald's Big Mac"), row('Fries')];
    expect(settledFoods([mac], [mac, fries], 'and fries')(mac)).toBe(true);
    expect(settledFoods([mac], [mac, fries], 'big mac no cheese and fries')(mac)).toBe(false);
    expect(settledFoods([mac], [mac], 'it was a large')(mac)).toBe(false);
    expect(settledFoods([], [mac], 'a big mac')(mac)).toBe(false);
  });
});

describe('short follow-ups', () => {
  it('reads "2%" as the kind of milk, not two cups', async () => {
    const { rows } = await chat('1 cup whole milk', '2%');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ qty: 1 });
    expect(rows[0]!.kcal).toBeGreaterThan(115);
    expect(rows[0]!.kcal).toBeLessThan(131);
  });

  it('reads "less rice, like half a cup" as the new amount', async () => {
    const { rows } = await chat('1 cup white rice, 2 eggs', 'less rice, like half a cup');
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => /rice/i.test(row.name))).toMatchObject({ qty: 0.5 });
  });

  it('does not log a bare "3" as 3 calories', () => {
    const question = "I don't have nutrition for chocolate chip yet. What is it most like, or how many calories does it have?";
    expect(statedCaloriesAnswer(question, '3')).toBeNull();
    expect(statedCaloriesAnswer(question, '3 calories')?.calories).toBe(3);
    expect(statedCaloriesAnswer(question, '220')?.calories).toBe(220);
  });
});
