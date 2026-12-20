import { expect, it } from 'vitest';
import { chat, offline } from './utils/zeroWrongOffline.mjs';
import { exactRestaurantPortion } from '@/lib/nutrition/menuPortion';

const orders = [
  ['four orders of medium waffle fries at Chick-fil-A', 'chickfila_waffle_fries', 4, 1680],
  ['3 grande Starbucks caffe lattes', 'starbucks_latte_grande', 3, 570],
  ['a footlong Italian BMT from Subway', 'subway_italian_bmt_footlong', 1, 720],
  ['Subway Meatball Marinara foot long', 'subway_meatball_marinara_footlong', 1, 800],
  ['double serving of Chipotle steak', 'chipotle_steak', 2, 300],
  ['Chipotle, double portion of steak', 'chipotle_steak', 2, 300],
  ['just the chicken from Chipotle, one serving', 'chipotle_chicken', 1, 180],
  ['one serving of Chipotle roasted chili corn salsa', 'chipotle_corn_salsa', 1, 80],
  ['1 scoop of Chipotle corn salsa (4 oz)', 'chipotle_corn_salsa', 1, 80],
  ['a serving of CAVA grilled chicken', 'cava_grilled_chicken', 1, 250],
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
