import { it, expect } from 'vitest';
import { offline, chat } from './utils/zeroWrongOffline.mjs';

it('applies a meal fraction to the logged weight', async () => {
  offline();
  const [meal, half] = await chat([{ text: 'log 20g Warheads Sour Chewy Cubes' }, { text: 'actually half the meal' }]);
  expect(meal.items[0].calories).toBe(70);
  expect(half.items[0]).toMatchObject({ calories: 35, quantity: 10 });
});
