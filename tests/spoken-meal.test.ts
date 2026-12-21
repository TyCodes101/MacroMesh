import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { readSpokenMeal } from '@/lib/nutrition/spokenMeal';
import { buildQaState } from './utils/assistantQaHarness';

vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: vi.fn(async () => null), hasDatabaseConnectionString: () => false }));

beforeAll(() => {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', async () => { throw new Error('offline'); });
});
afterAll(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const offline = async (message: string) => (await runMealAssistant({ message, state: buildQaState() })).meal.items;

describe('reading a meal from USDA when no model answered', () => {
  it.each([
    ['1 cup beef stroganoff', /stroganoff/i],
    ['1 cup split pea soup', /pea soup/i],
    ['1 slice of pumpkin pie', /pie/i],
  ])('uses the USDA record instead of a flat guess: %s', async (message, name) => {
    const items = await offline(message);
    expect(items).toHaveLength(1);
    expect(items[0]!.food_name).toMatch(name);
    expect(items[0]!.source_name).toBe('USDA FoodData Central');
    expect(items[0]!.calories).not.toBe(300);
  });

  it('reads every food in a list and keeps a one-dish name whole', async () => {
    const items = await offline('1 pear, 1 cup beef stroganoff and 2 tbsp salsa');
    expect(items.map(item => [item.food_name, item.quantity, item.unit])).toEqual([
      [expect.stringMatching(/pear/i), 1, expect.anything()], [expect.stringMatching(/stroganoff/i), 1, 'cup'], [expect.stringMatching(/salsa/i), 2, 'tbsp'],
    ]);
    expect(await offline('1 cup macaroni and cheese')).toHaveLength(1);
  });

  it.each([
    ['2 bannanas', /banana/i],
    ['3 oz salmmon, baked', /salmon/i],
    ['1 pare, raw', null],
    ['1 cup oat meal', /oatmeal/i],
  ])('reads a typo only when one USDA food comes out of it: %s', async (message, name) => {
    const items = readSpokenMeal(message);
    if (!name) return expect(items).toBeNull();
    expect(items![0]!.food_name).toMatch(name);
    expect(items![0]).toMatchObject({ confidence_label: 'Estimated', is_trusted: false });
    expect(items![0]!.notes).toContain(`Read "${message}"`);
    expect(await offline(message)).toHaveLength(1);
  });

  it.each(['grilled', 'fried', '2 cooked', '2 miles', 'a smile', '1 hour nap', 'hello'])('never turns other words into food: %s', (message) => {
    expect(readSpokenMeal(message)).toBeNull();
  });

  it('gives no reading when USDA has no amount for the food', () => {
    expect(readSpokenMeal('hummus')).toBeNull();
    expect(readSpokenMeal('1 cup zorblax')).toBeNull();
  });

  it.each([
    ['2 stalks celery', /celery/i],
    ['1 cup vegetable lasagna', /lasagna/i],
    ['half a dozen oysters', /oyster/i],
    ['3 oz lamb chop, grilled', /lamb/i],
  ])('finds a food said in other words: %s', (message, name) => {
    const items = readSpokenMeal(message);
    expect(items).toHaveLength(1);
    expect(items![0]!.food_name).toMatch(name);
    expect(items![0]!.calories).toBeGreaterThan(0);
  });

  it.each(['1 pizza', 'a burger', '1 cup potato salad', 'broccoli', 'a bag of chips', '1 hot dog bun with no chili'])('gives no reading when the words fit foods that differ: %s', (message) => {
    expect(readSpokenMeal(message)).toBeNull();
  });
});
