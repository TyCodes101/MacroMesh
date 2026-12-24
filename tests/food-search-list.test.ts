import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/custom-foods', () => ({ getCustomFoods: vi.fn(async () => []) }));
vi.mock('@/lib/reusable-meals', () => ({ getReusableMealLibrary: vi.fn(async () => ({ favoriteMeals: [], recentMeals: [], templateMeals: [] })) }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: vi.fn(async () => null) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));
vi.mock('@/lib/ai/cachedFoodSearchAi', () => ({ cachedRankCandidates: vi.fn(async () => null), cachedResolveQuery: vi.fn(async () => null) }));

import { GET } from '@/app/api/food-search/route';
import type { FoodSearchResponse } from '@/lib/food-search';

async function search(query: string) {
  const response = await GET(new Request(`http://localhost/api/food-search?q=${encodeURIComponent(query)}`));
  expect(response.status).toBe(200);
  return await response.json() as FoodSearchResponse;
}

// No food provider answers here, so every row comes from the data that ships with the app.
beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 }))); });

describe('typed food search', () => {
  it.each([
    ['broccoli', /^broccoli/i], ['black beans', /^black beans/i], ['french fries', /french fries/i], ['tuna', /tuna/i],
    ['2% milk', /reduced fat \(2%\)/i], ['pancakes', /^pancakes/i], ['a glass of milk', /^milk/i], ['handful of almonds', /^almonds/i],
    ['pbj', /peanut butter and jelly/i], ['oj', /orange juice/i], ['blt', /bacon, lettuce, tomato/i],
  ])('finds the everyday food "%s" first', async (query, name) => {
    const { results } = await search(query);
    expect(results[0]?.name).toMatch(name);
  });

  it.each([
    ['doritos', /doritos/i], ['chai latte', /chai/i], ['chobani', /chobani/i], ['oatmeal creme pie', /oatmeal creme pie/i],
    ['quarter pounder w cheese', /quarter pounder with cheese/i], ['frosted flakes', /frosted flakes/i],
  ])('lists "%s" instead of asking which one', async (query, name) => {
    const response = await search(query);
    expect(response.results[0]?.name).toMatch(name);
    expect(response.clarificationQuestion ?? null).toBeNull();
  });

  it.each([
    ['avacado', /avocado/i], ['brocolli', /broccoli/i], ['chicken brest', /chicken breast/i], ['starbuks', /starbucks/i], ['mcdonlds', /mcdonald/i],
    ['blueb', /blueberr/i], ['big m', /big mac/i], ['peanut b', /peanut butter/i],
  ])('reads the misspelled or half-typed "%s"', async (query, name) => {
    const { results } = await search(query);
    expect(results.some(result => name.test(`${result.brand ?? ''} ${result.name}`))).toBe(true);
  });

  it('keeps a number that belongs to the name out of the amount', async () => {
    const [row] = (await search('five guys cheeseburger')).results;
    expect(row).toMatchObject({ servingQuantity: 1, calories: 980 });
  });

  it('gives the menu count that was named, never several of another count', async () => {
    const { results } = await search('8 count nuggets chick fil a');
    expect(results[0]?.name).toBe('Chick-fil-A Nuggets 8 Count');
    expect(Math.max(...results.map(result => result.calories))).toBeLessThan(1000);
  });

  it.each([['12 oz coke', 140], ['20 oz coke', 233]])('reads "%s" in fluid ounces', async (query, calories) => {
    expect((await search(query)).results[0]?.calories).toBe(calories);
  });

  it.each(['canes sauce', 'chipotle sofritas bowl', 'elote', 'built bar', 'candy cane', 'asdfgh'])('shows nothing rather than another food for "%s"', async query => {
    const response = await search(query);
    expect(response.results).toEqual([]);
    expect(response.emptyMessage).toContain(query);
  });

  it.each(['mac and cheese', 'steak', 'ranch'])('puts the food before a brand nobody named for "%s"', async query => {
    expect((await search(query)).results[0]?.brand ?? null).toBeNull();
  });

  it.each(['0 eggs', '1/0 apple', 'constructor', '__proto__', '8 count', '7 up', '%'])('answers the odd search "%s" with whole numbers or nothing', async query => {
    for (const row of (await search(query)).results) {
      expect(row.servingQuantity).toBeGreaterThan(0);
      expect([row.calories, row.protein, row.carbs, row.fat].every(Number.isFinite)).toBe(true);
    }
  });

  it('keeps the estimate label on an ordinary amount, so saving it does not ask for a review', async () => {
    for (const query of ['20 oz coke', 'half an avocado']) expect((await search(query)).results[0]?.items[0]?.review_status ?? null).toBeNull();
  });

  it('never calls a bundled row matched or verified', async () => {
    for (const query of ['broccoli', '6 oz salmon', 'red bull', 'poppi']) {
      for (const row of (await search(query)).results.filter(result => result.id.startsWith('bundled:'))) expect(row.items[0]?.confidence_label).toBe('Estimated');
    }
  });
});
