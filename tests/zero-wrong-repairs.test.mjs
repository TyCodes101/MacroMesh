import { it, expect } from 'vitest';
import { offline, chat, search } from './utils/zeroWrongOffline.mjs';

it('applies a meal fraction to the logged weight', async () => {
  offline();
  const [meal, half] = await chat([{ text: 'log 20g Warheads Sour Chewy Cubes' }, { text: 'actually half the meal' }]);
  expect(meal.items[0].calories).toBe(70);
  expect(half.items[0]).toMatchObject({ calories: 35, quantity: 10 });
});

it('asks about a different product under the same brand', async () => {
  offline();
  const result = await search('0.132 lb Quest Chocolate Chip Cookie Dough Protein Bar');
  expect(result.asked || result.items[0]?.food_name.includes('Cookie Dough')).toBe(true);
  expect(result.items.some(i => /chips/i.test(i.food_name) && i.confidence_label === 'Verified')).toBe(false);
});

it('uses weighed USDA amounts on chat and search', async () => {
  offline();
  const text = "lunch: 50 g McDONALD'S, BIG MAC";
  const [logged] = await chat([{ text }]);
  for (const result of [logged, await search(text)]) {
    expect(result.items[0].normalizedGrams).toBe(50);
    expect(result.items[0].calories).toBeLessThan(200);
  }
});
