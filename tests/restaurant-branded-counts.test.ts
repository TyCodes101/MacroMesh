import { expect, it } from 'vitest';
import { chat, offline } from './utils/zeroWrongOffline.mjs';
import { exactRestaurantPortion } from '@/lib/nutrition/menuPortion';

const orders = [
  ['four orders of medium waffle fries at Chick-fil-A', 'chickfila_waffle_fries', 4, 1680],
  ['3 grande Starbucks caffe lattes', 'starbucks_latte_grande', 3, 570],
  ['a footlong Italian BMT from Subway', 'subway_italian_bmt_footlong', 1, 1180],
  ['Subway Meatball Marinara foot long', 'subway_meatball_marinara_footlong', 1, 1100],
  ['double serving of Chipotle steak', 'chipotle_steak', 2, 300],
  ['Chipotle, double portion of steak', 'chipotle_steak', 2, 300],
  ['just the chicken from Chipotle, one serving', 'chipotle_chicken', 1, 180],
  ['one serving of Chipotle roasted chili corn salsa', 'chipotle_corn_salsa', 1, 80],
  ['1 scoop of Chipotle corn salsa (4 oz)', 'chipotle_corn_salsa', 1, 80],
  ['a serving of CAVA grilled chicken', 'cava_grilled_chicken', 1, 250],
  ['Panda Express Beijing beef, I had half an order', 'pandaexpress_beijing_beef', 0.5, 240],
  ['just the steak from Chipotle, one standard serving', 'chipotle_steak', 1, 150],
  ['2 Eggo Homestyle waffles', 'snack_eggo_homestyle', 2, 180],
  ['6 Oreo Thins cookies', 'snack_oreo_thins', 6, 210],
  ['two Smuckers grape Uncrustables sandwiches', 'snack_uncrustables_grape', 2, 420],
  ['4 Mini Babybel Original cheeses', 'snack_babybel_original', 4, 280],
  ['6 Pepperidge Farm Milano milk chocolate cookies', 'snack_milano_milk_chocolate', 6, 340],
  ['Babybel Original cheese, 4 pieces', 'snack_babybel_original', 4, 280],
  ['one David Cake Batter protein bar', 'snack_david_cake_batter', 1, 150],
  ['a single Hostess Twinkie, not the entire pack', 'snack_hostess_twinkies', 1, 140],
] as const;

it.each(orders)('resolves %s at the stated count', async (text, id, quantity, calories) => {
  offline();
  const [turn] = await chat([{text}]);
  expect(turn.items).toMatchObject([{catalog_food_id:id, quantity, calories}]);
});

it.each([
  'Subway footlong Italian BMT without cheese',
  'tall Starbucks caramel latte',
  'one scoop of Chipotle corn salsa (7 oz)',
  'large order and medium order of Chick-fil-A waffle fries',
  'half a footlong Subway Italian BMT and 1 banana',
  'ten special orders of Chick-fil-A waffle fries',
])('leaves %s to the general resolver', (text) => {
  expect(exactRestaurantPortion(text)).toBeNull();
});

it('switches to the exact published nugget size, preserving the fries', async () => {
  offline();
  const [before, after] = await chat([
    { text: '8 count Chick-fil-A nuggets and a medium order of Chick-fil-A waffle fries' },
    { text: 'Oops, the nuggets were the 12 count' },
  ]);
  expect(before.items).toHaveLength(2);
  expect(after.items).toMatchObject([
    { catalog_food_id: 'chickfila_nuggets_12', quantity: 12, calories: 380 },
    { catalog_food_id: 'chickfila_waffle_fries', quantity: 1, calories: 420 },
  ]);
  for (const key of ['calories', 'protein', 'carbs', 'fat', 'quantity', 'unit', 'catalog_food_id'] as const) {
    expect(after.items[1]?.[key]).toBe(before.items[1]?.[key]);
  }
});

it.each(['sorry it was just two Twinkies', 'actually, just 2 Hostess Twinkies'])(
  'applies the named count correction %s',
  async text => {
    offline();
    const [, after] = await chat([{ text: '3 Hostess Twinkies' }, { text }]);
    expect(after.items).toMatchObject([{ catalog_food_id: 'snack_hostess_twinkies', quantity: 2, calories: 280 }]);
  },
);

it('keeps separately named chain ingredients as separate sourced items', async () => {
  offline();
  const [turn] = await chat([{ text: 'From Chipotle: one serving of white rice and 2 servings of steak' }]);
  expect(turn.items).toMatchObject([
    { catalog_food_id: 'chipotle_white_rice', quantity: 1, calories: 210 },
    { catalog_food_id: 'chipotle_steak', quantity: 2, calories: 300 },
  ]);
});

it('asks about an unsupported box size and keeps the prior item', async () => {
  offline();
  const [, after] = await chat([{ text: 'Chick-fil-A nuggets 8 count' }, { text: 'Actually, the nuggets were the 10 count' }]);
  expect(after.asked).toBe(true);
  expect(after.items).toMatchObject([{catalog_food_id:'chickfila_nuggets_8', quantity:8, calories:250}]);
});
