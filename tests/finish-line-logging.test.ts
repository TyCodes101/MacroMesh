import { expect, it } from 'vitest';
import { chat, offline, search } from './utils/zeroWrongOffline.mjs';
import { statedCountMiss } from '@/lib/nutrition/trust/restaurantIdentity';
import { stripCountedLogFraming } from '@/lib/nutrition/quantityText';
import type { ParsedFoodItem } from '@/lib/ai/types';

it.each([
  ['My order was 4 White Castle original sliders', 'whitecastle_original_slider', 4],
  ['Lunch order: 2 Burger King Whoppers', 'burgerking_whopper', 2],
  ['We finished all 3 grande caramel macchiatos at Starbucks', 'starbucks_caramel_macchiato_grande', 3],
] as const)('keeps the count in %s', async (text, id, quantity) => {
  offline();
  const [turn] = await chat([{ text }]);
  expect(turn.items).toMatchObject([{ catalog_food_id: id, quantity }]);
});

it('keeps the fruit portion when a different food is named in a count edit', async () => {
  offline();
  const [before, after] = await chat([
    { text: '2 Hostess Chocolate CupCakes with 1 cup blueberries' },
    { text: 'Keep the blueberries and change the Hostess Chocolate CupCakes to 4' },
  ]);
  expect(before.items).toHaveLength(2);
  expect(after.items).toMatchObject([
    { catalog_food_id: 'snack_hostess_cupcakes', quantity: 4 },
    { food_name: expect.stringMatching(/blueberr/i), quantity: 1 },
  ]);
});

it('uses the original count when checking trust', () => {
  expect(statedCountMiss('White Castle Original Slider', 1, 'slider',
    'Lunch order: 4 White Castle original sliders', 'whitecastle_original_slider')).toBe(true);
  expect(statedCountMiss("Arby's Classic Roast Beef Sandwich", 1, 'sandwich',
    "Put down 3 Arby's Classic Roast Beef sandwiches with 140g cabbage kimchi", 'arbys_classic_roast_beef')).toBe(true);
  expect(stripCountedLogFraming('Did I measure 7 oz of salmon?')).toBe('Did I measure 7 oz of salmon?');
});

it('keeps a measured side named before an exact restaurant order', async () => {
  offline();
  const [turn] = await chat([{ text: 'With 143 g of cooked broccoli, we ordered 2 servings of Chipotle chicken' }]);
  expect(turn.items).toMatchObject([
    { normalizedGrams: 143 },
    { catalog_food_id: 'chipotle_chicken', quantity: 2, calories: 360 },
  ]);
});

it('asks for the kind of tuna instead of guessing a canned product', async () => {
  offline();
  const [turn] = await chat([{ text: 'I ate a can of tuna for lunch' }]);
  expect(turn.reply).toMatch(/(?:tuna.*water.*oil|oil.*water)/i);
  expect(turn.items.every((item: ParsedFoodItem) => !['Verified', 'Matched'].includes(item.confidence_label ?? ''))).toBe(true);
});

it.each([
  ['a cheeseburger', '2706888', 488],
  ['a scoop of vanilla ice cream', '2705630', 248],
  ['2 teaspoons brown sugar', '2710260', 35],
] as const)('uses the reviewed generic reference for %s', async (text, sourceId, calories) => {
  offline();
  const result = await search(text);
  expect(result.items).toMatchObject([{ sourceId, calories }]);
});
