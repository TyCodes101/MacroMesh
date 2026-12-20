import { expect, it } from 'vitest';
import { chat, offline } from './utils/zeroWrongOffline.mjs';

it.each([
  ['3 Subway Meatball Marinara Footlong', 'subway_meatball_marinara_footlong', 3, 2400],
  ['2 servings of Chipotle white rice', 'chipotle_white_rice', 2, 420],
  ['3 Starbucks Caramel Macchiato Grande', 'starbucks_caramel_macchiato_grande', 3, 750],
] as const)('preserves the count for %s', async (text, id, quantity, calories) => {
  offline();
  const [result] = await chat([{text}]);
  expect(result.items).toMatchObject([{catalog_food_id:id, quantity, calories}]);
});

it('preserves a calorie label printed on a single pack', async () => {
  offline();
  const [result] = await chat([{text:'I ate a 110-calorie pack of almonds'}]);
  expect(result.items).toMatchObject([{ food_name:'Almonds', calories:110, source_name:'Your calories', is_trusted:false }]);
});

it.each([
  ['3 ONE Birthday Cake Protein Bars', 'snack_one_birthday_cake', 660],
  ['3 Little Debbie Oatmeal Creme Pies', 'snack_little_debbie_oatmeal_creme_pies', 930],
] as const)('keeps the full branded product in %s', async (text,id,calories) => {
  offline();
  const [result] = await chat([{text}]);
  expect(result.items).toMatchObject([{catalog_food_id:id, quantity:3, calories}]);
});

it.each([' n also ', ' plus '])('binds the side weight with separator %s', async separator => {
  offline();
  const [result] = await chat([{text:`I brought 3 Subway Italian B.M.T. 6-Inch${separator}118g cooked broccoli`}]);
  expect(result.items).toMatchObject([
    { catalog_food_id:'subway_italian_bmt_6in', quantity:3, calories:1080 },
    { normalizedGrams:118, food_name:expect.stringMatching(/broccoli/i) },
  ]);
});

it.each(['leave off the banana', 'the entry should omit banana'])('does not add a food on %s', async text => {
  offline();
  const [before, after] = await chat([{text:'105g banana and 136g blueberries'},{text}]);
  expect(before.items).toHaveLength(2);
  expect(after.items).toHaveLength(1);
  expect(after.items[0]).toMatchObject({ food_name:before.items[1].food_name,
    quantity:before.items[1].quantity, calories:before.items[1].calories });
});

it.each([
  ['add 143g smooth peanut butter', 143, /peanut butter/i],
  ['add 148g whole milk', 148, /whole milk/i],
  ['add 127g cooked wild rice', 127, /wild rice/i],
] as const)('preserves a weighed addition for %s', async (text, grams, name) => {
  offline();
  const [before, after] = await chat([{text:'137g raw apricot'},{text}]);
  expect(after.items).toHaveLength(2);
  expect(after.items[0]).toMatchObject({food_name:before.items[0].food_name, quantity:137, calories:before.items[0].calories});
  expect(after.items[1]).toMatchObject({food_name:expect.stringMatching(name), normalizedGrams:grams});
});
