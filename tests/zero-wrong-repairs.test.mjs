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

it('checks scaled nutrients and rejects changed catalog evidence', async () => {
  const { getCatalogFoods, scaleCatalogFood } = await import('@/lib/nutrition/catalog');
  const { consistentPortion, scalePortion } = await import('@/lib/nutrition/scaling');
  const { finalizeFoodItem } = await import('@/lib/nutrition/trust/finalize');
  for (const food of getCatalogFoods().filter(f => f.calories > 1)) {
    const item = scaleCatalogFood(food, food.servingQuantity, food.servingUnit);
    for (const factor of [0.5, 1.25, 3]) {
      const next = scalePortion(item, factor);
      for (const key of ['calories', 'protein', 'carbs', 'fat']) {
        expect(Math.abs(next[key] - item[key] * factor)).toBeLessThan(0.006);
      }
      const bad = { ...next, calories: next.calories + 50, confidence_label: 'Verified' };
      expect(consistentPortion(bad)).toBe(false);
      expect(finalizeFoodItem(bad).confidence_label).toBe('Needs Review');
    }
  }
});

it('sizes the whole before sharing, including on edits', async () => {
  offline();
  for (const [food, energy] of [
    ['personal pizza', 575], ['small pizza', 1150], ['medium pizza', 1725],
    ['large pepperoni pizza', 2300], ['XL cheese pizza', 2990],
    ['6 inch turkey sub', 280], ['footlong turkey sub', 560],
    ['large apple pie', 3000], ['medium chocolate cake', 2800],
  ]) {
    for (const text of ['half a ' + food, 'half of the ' + food, food + ', ate half', food + ', split it with one friend']) {
      const [meal] = await chat([{ text }]);
      expect(meal.items[0], text).toMatchObject({ quantity: 0.5, calories: energy / 2 });
    }
    for (const text of ['ate half', 'split it with one friend']) {
      const [, meal] = await chat([{ text: food }, { text }]);
      expect(meal.items[0], food + ' / ' + text).toMatchObject({ quantity: 0.5, calories: energy / 2 });
    }
  }
  const [, resized] = await chat([{ text: 'medium pizza' }, { text: 'half of the large' }]);
  expect(resized.items[0]).toMatchObject({ calories: 1150, nutrition_basis: { scale_factor: 0.5, base_nutrition: { calories: 2300 } } });
}, 60000);

it('keeps household counts separate from toppings and uses the default chain size', async () => {
  offline();
  const meal = async text => (await chat([{ text }]))[0].items;
  expect((await meal('1/2 cup of rice'))[0].calories).toBeCloseTo(102.5);
  expect((await meal('chik fil a sandwhich and waffle fries'))[1].unit).toBe('medium order');
  expect(await meal('3 pancakes with syrup')).toMatchObject([
    { quantity: 3, unit: 'pancake', calories: 270 }, { quantity: 2, unit: 'tbsp', calories: 104 },
  ]);
  expect(await meal('western omelet with hash browns')).toMatchObject([{ calories: 420 }, { calories: 300 }]);
});

it('demotes a flavor-only match and a lost weight before a comma', async () => {
  offline();
  for (const text of ['oatmeal creme pies', 'oatmeal cookies', "i ate 50g MDcONALD'S, McCHICKEN Sandwich pls"]) {
    const [meal] = await chat([{ text }]);
    expect(meal.items.some(item => ['Matched', 'Verified'].includes(item.confidence_label)), text).toBe(false);
  }
});

it('requires all three signals for a stated high portion and checks source macros independently', async () => {
  const { wrongFoodOracle } = await import('@/lib/nutrition/trust/wrongFoodOracle');
  const { statedAmountReason } = await import('@/lib/nutrition/trust/finalize');
  const item = { name: 'nuts', grams: 400, kcal: 2600, notes: statedAmountReason, label: 'Needs Review' };
  const flags = (a, said = '400 g nuts') =>
    wrongFoodOracle({ said, expected: [{ name: 'nuts' }], items: [a] }).map(v => v.class);
  expect(flags(item)).not.toContain(15);
  expect(flags(item, 'nuts')).toContain(15);
  expect(flags({ ...item, notes: null })).toContain(15);
  expect(flags({ ...item, label: 'Matched' })).toContain(15);
  const source = { name: 'fiber bar', kcal: 180, panel: { protein: 20, carbs: 24, fat: 8 } };
  const check = protein => wrongFoodOracle({ said: 'fiber bar', expected: [source],
    items: [{ name: source.name, kcal: 180, ...source.panel, protein, label: 'Verified' }] });
  expect(check(20)).toEqual([]);
  expect(check(25).some(v => v.class === 16)).toBe(true);
});

it('compares native ounces without requiring a separate gram field', async () => {
  const { getCatalogFoods, scaleCatalogFood } = await import('@/lib/nutrition/catalog');
  const { finalizeMealResponse } = await import('@/lib/nutrition/trust/finalize');
  const row = getCatalogFoods().find(f => f.servingUnit === 'oz');
  const item = scaleCatalogFood(row, 3, 'oz');
  const check = qty => finalizeMealResponse({ items: [item] }, qty + ' oz ' + row.canonicalName).items[0];
  expect(check(3).confidence_label).toBe(item.confidence_label);
  expect(check(6).confidence_label).toBe('Needs Review');
});

it('A198 rejects a generic line for a named variant inside a sentence', async () => {
  offline();
  const [meal] = await chat([{ text: 'yday snack was quest cookies and cream protein bar just now' }]);
  expect(meal.asked || meal.items.length > 0).toBe(true);
  for (const item of meal.items) {
    if (['Verified', 'Matched'].includes(item.confidence_label)) expect(item.catalog_food_id).toBe('snack_quest_cookies_and_cream');
  }
});

it('keeps corrected aliases and applied modifiers available for review', async () => {
  offline();
  const chips = await search('hot cheeots');
  expect(chips.items[0]).toMatchObject({ catalog_food_id: 'cheetos_flamin_hot_crunchy', confidence_label: 'Needs Review' });
  const burger = await search('McDouble no cheese');
  expect(burger.items[0]).toMatchObject({ catalog_food_id: 'mcdonalds_mcdouble', requested_modifiers: ['no cheese'], confidence_label: 'Needs Review' });
});
