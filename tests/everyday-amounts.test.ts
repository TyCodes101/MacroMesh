import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { savedFoodItemSchema } from '@/lib/ai/foodItemContract';
import { countDozens, plainAmounts } from '@/lib/ai/messageAmounts';
import { noteMissingFoods } from '@/lib/ai/missingFoods';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';

import { buildQaState } from './utils/assistantQaHarness';

/** No model: what a person gets while the AI service is down. */
async function send(message: string, state = buildQaState()) {
  return noteMissingFoods(await runMealAssistant({ message, state }), message);
}
const rows = (response: Awaited<ReturnType<typeof send>>) => response.meal.items.map((item) => [item.food_name, item.quantity, item.unit, Math.round(item.calories)]);

describe('amounts people say in words', () => {
  it.each([
    ['a dozen wings', '12 wings'], ['half a dozen eggs', '6 eggs'], ['half dozen donuts', '6 donuts'], ['two dozen of the oysters', '24 oysters'],
    ['1.5 dozen wings', '18 wings'], ['1/2 dozen eggs', '6 eggs'], ['a half dozen eggs', '6 eggs'], ['one and a half dozen wings', '18 wings'],
    ['1 1/2 dozen eggs', '1 1/2 dozen eggs'], ['1-2 dozen eggs', '1-2 dozen eggs'], ['1½ dozen eggs', '1½ dozen eggs'],
    ['one or two dozen shrimp', 'one or two dozen shrimp'], ['a dozen or so grapes', 'a dozen or so grapes'],
  ])('%s', (said, read) => {
    expect(countDozens(said)).toBe(read);
  });

  it.each(['remove the crackers', 'no nachos', 'remove cheese and crackers', 'how many calories in nachos?', 'taco bell nachos', 'goldfish crackers', '4 crackers', 'garlic wings'])('leaves "%s" alone', (said) => {
    expect(plainAmounts(said)).toBe(said);
  });

  it('gives a bare name on an open meal no amount, since it may be an answer', () => {
    expect(plainAmounts('crackers', true)).toBe('crackers');
    expect(plainAmounts('add crackers', true)).toBe('add 6 crackers');
  });

  it.each([
    ['a dozen wings', [['Wings', 12, 'wing', 1079]]],
    ['two dozen wings', [['Wings', 24, 'wing', 2159]]],
    ['cheese and crackers', [['Cheese', 1, 'slice', 80], ['Crackers', 6, 'cracker', 92]]],
    ['nachos', [['Nachos', 1, 'serving', 331]]],
    ['nachos and a coke', [['Nachos', 1, 'serving', 331], ['Coke', 1, 'can', 140]]],
    ['burger and nachos', [['Burger', 1, 'burger', 430], ['Nachos', 1, 'serving', 331]]],
    ['protein shake with whey and milk', [['Milk', 1, 'cup', 127], ['Whey protein powder', 1, 'scoop', 120]]],
    ['chicken nuggets 4 piece', [['Chicken Nuggets', 4, 'piece', 192]]],
    ['grapes', [['Grapes', 1, 'serving', 62]]],
  ])('%s', async (said, expected) => {
    expect(rows(await send(said))).toEqual(expected);
  });

  it('keeps the cheese of a dish in the dish', () => {
    expect(plainAmounts('1 cup macaroni and cheese and crackers')).toBe('1 cup macaroni and cheese and 6 crackers');
    expect(plainAmounts('i had cheese and crackers')).toBe('i had 1 slice of cheese and 6 crackers');
  });

  it('leaves weighed wings it has no source for uncounted', async () => {
    expect(rows(await send('200 g garlic parmesan wings')).map((row) => row[3])).toEqual([0]);
  });

  it("doesn't split a USDA name at its commas", async () => {
    const meal = rows(await send('400 g Fish, pollock, Alaska, cooked'));
    expect(meal).toHaveLength(1);
    expect(meal[0]![3]).toBeCloseTo(346, 0);
  });

  it('counts flavored wings one by one, not as eight orders', async () => {
    expect(rows(await send('8 garlic parmesan wings'))[0]!.slice(1)).toEqual([8, 'serving', 720]);
  });
});

describe('another food on an open meal', () => {
  const open = async () => (await send('2 eggs and toast')).next_state;

  it.each(['nachos', 'add nachos', 'also had nachos', '6 wings', 'add cheese and crackers'])('"%s" keeps the eggs and toast as they were', async (said) => {
    const state = await open();
    const response = await send(said, state);
    expect(rows(response).slice(0, 2)).toEqual(state.currentMealItems.map((item) => [item.food_name, item.quantity, item.unit, Math.round(item.calories)]));
    expect(response.meal.items.length).toBeGreaterThan(2);
    expect(JSON.stringify(response.meal.items)).not.toMatch(/doritos/i);
  });

  it('asks instead of making it 6 slices of toast', async () => {
    const state = await open();
    const response = await send('make it 6 wings', state);
    expect(response.meal.items.map((item) => item.quantity)).toEqual(state.currentMealItems.map((item) => item.quantity));
    expect(response.assistant_reply).toMatch(/^Which food should I change\?/);
    expect((await send('2 slices', state)).meal.items[1]!.quantity).toBe(2);
  });
});

describe('numbers no meal can have', () => {
  const food = { food_name: 'Rice', quantity: 1, unit: 'cup', calories: 200, protein: 4, carbs: 45, fat: 0, fiber: 1, sugar: 0, sodium: 0 };
  it('are refused on save', () => {
    expect(savedFoodItemSchema.safeParse(food).success).toBe(true);
    for (const field of ['quantity', 'calories', 'protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium']) {
      expect(savedFoodItemSchema.safeParse({ ...food, [field]: 1e300 }).success, field).toBe(false);
    }
  });
});

describe('old rate-limit counters', () => {
  const db = { $queryRaw: vi.fn(), $executeRaw: vi.fn() };
  beforeEach(() => {
    vi.resetModules();
    vi.doMock('@/lib/prisma', () => ({ prisma: db }));
    db.$queryRaw.mockReset().mockResolvedValue([{ count: 1 }]);
    db.$executeRaw.mockReset().mockResolvedValue(3);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
  });
  afterEach(() => { vi.useRealTimers(); vi.doUnmock('@/lib/prisma'); });
  const window = { key: 'write:ip:x', start: 0, duration: 60_000, limit: 5, cost: 1 };

  it('are cleared once every six hours, three days back', async () => {
    const store = (await import('@/lib/rate-limit/store')).sharedCounterStore();
    await store.consume(window);
    await store.consume(window);
    expect(db.$executeRaw).toHaveBeenCalledTimes(1);
    expect(db.$executeRaw.mock.calls[0]![1]).toEqual(new Date('2026-12-19T12:00:00Z'));
    vi.setSystemTime(new Date('2026-12-22T18:00:01Z'));
    await store.consume(window);
    expect(db.$executeRaw).toHaveBeenCalledTimes(2);
  });

  it('never block a request when clearing fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    db.$executeRaw.mockRejectedValue(new Error('down'));
    const store = (await import('@/lib/rate-limit/store')).sharedCounterStore();
    expect(await store.consume(window)).toBe(true);
    warn.mockRestore();
  });
});
