import { expect, it } from 'vitest';
import portions from '@/data/menu-portions.json';
import { measuredItem, measuredSides } from '@/lib/nutrition/portionReference';

it('keeps the nutrition basis and receipt for every menu estimate', () => {
  for (const row of Object.values(portions)) {
    expect(row.url).toMatch(/^https:\/\//);
    expect(row.retrieved).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(row.basis.length).toBeGreaterThan(5);
    const macroKcal = row.protein * 4 + row.carbs * 4 + row.fat * 9;
    // Zero Ultra includes non-caloric sweetener in carbohydrate grams.
    expect(Math.abs(macroKcal - row.calories)).toBeLessThanOrEqual(Math.max(15, .08 * row.calories));
  }
});

it.each([
  ['three original glazed doughnuts', null],
  ['a double shackburger', null],
  ['a black bean cheesy gordita crunch', null],
  ['costco hot dog without bun', null],
  ['starbucks iced venti caramel macchiato', null],
  ['a zero sugar mountain dew', null],
  ['peanut M&Ms', null],
  ['family bag of plain m&ms', null],
  ['0 clif bars', null],
  ['two jumbo monster ultra whites', null],
] as const)('rejects an unsupported label or preparation for %s', (text, expected) => {
  expect(measuredItem(text)).toBe(expected);
});

it.each([
  ['3 Krispy Kreme original glazed doughnuts', 3, 570],
  ['2 single ShackBurgers', 2, 1000],
  ['two Costco food court hot dogs', 2, 1160],
  ['two cheesy gordita crunches', 2, 980],
  ['a Starbucks grande PSL', 1, 380],
  ['a tall caramel macchiato', 1, 187.5],
  ['two venti caramel macchiatos', 2, 625],
  ['24 fl oz Mountain Dew', 24, 340],
  ['8 oz Monster Ultra White', 8, 5],
  ['two cans of mtn dew', 2, 340],
  ['two cups of Silk unsweetened almond milk', 2, 60],
  ['two cups of oat milk original', 2, 240],
  ['three Clif bars', 3, 750],
  ['2 bags of plain M&Ms', 2, 480],
] as const)('scales %s once and discloses assumptions', (text, quantity, calories) => {
  const item = measuredItem(text);
  expect(item).toMatchObject({
    quantity, calories, confidence_label: 'Estimated', is_trusted: false,
    userTextSpan: text, notes: expect.stringContaining('Assumed'),
  });
  expect(item?.catalog_food_id).toBeFalsy();
});

it('preserves the potato preparation and keeps the side separate from a restaurant', () => {
  const meal = measuredSides('a ShackBurger + a small russet potato, baked');
  expect(meal.main).toBe('a ShackBurger');
  expect(meal.sides).toHaveLength(1);
  expect(meal.sides[0]).toMatchObject({ normalizedGrams: 138, food_name: 'small baked russet potato' });
});
