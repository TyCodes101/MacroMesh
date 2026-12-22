import { describe, expect, it } from 'vitest';

import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { buildQaState } from './utils/assistantQaHarness';

async function preview(message: string) {
  const result = await runMealAssistant({ message, state: buildQaState() });
  expect(result.should_save_meal).toBe(false);
  expect(result.next_state.saved).toBe(false);
  return result.next_state.currentMealItems;
}

describe('offline portions in mixed meals', () => {
  it.each([
    ['2 cups of chicken noodle soup and garden salad', /soup/i, 2, 'cup', 260],
    ['6 oz tofu stir-fry with mixed veggies', /tofu/i, 6, 'oz', 246],
    ['oatmeal with 3 strawberries', /strawberries/i, 3, 'strawberry', 11.6],
    ['a banana and ½ cup of almonds', /almonds/i, 0.5, 'cup', 416.1],
    ['a banana and .5 cup almonds', /almonds/i, 0.5, 'cup', 416.1],
    ['a banana and half a cup of almonds', /almonds/i, 0.5, 'cup', 416.1],
    ['oat milk latte and 8 almonds', /almonds/i, 8, 'almond', 56.8],
    ['2 boiled eggs and 1¼ cups of quinoa', /quinoa/i, 1.25, 'cup', 277.5],
    ['rye bread with 1 tbsp mustard', /mustard/i, 1, 'tbsp', 10],
  ] as const)('preserves the serving in %s', async (message, pattern, quantity, unit, calories) => {
    const items = await preview(message);
    expect(items).toHaveLength(2);
    expect(items.find((item) => pattern.test(item.food_name))).toMatchObject({
      quantity, unit, calories,
      // Soup and mustard come from USDA's own record in the amount that was said.
      ...(/soup|mustard/.test(pattern.source) ? { confidence_label: 'Matched', is_trusted: true } : { confidence_label: 'Estimated', is_trusted: false }),
    });
  });

  it.each(['quinoa', 'chicken noodle soup'])('keeps the serving for %s separate from rice', async (food) => {
    const items = await preview('2 cups ' + food + ' and 1 cup rice');
    expect(items).toHaveLength(2);
    expect(items.find((item) => /rice/i.test(item.food_name))).toMatchObject({ quantity: 1, calories: 205 });
  });

  it.each([2, 3])('counts %i boiled eggs once alongside rice', async (quantity) => {
    const items = await preview('1/2 cup of cooked rice and ' + quantity + ' boiled eggs');
    expect(items).toHaveLength(2);
    expect(items.find((item) => /boiled eggs/i.test(item.food_name))).toMatchObject({ quantity, calories: 70 * quantity });
  });

  it('keeps exclusions out of the sandwich', async () => {
    const items = await preview('three slices of turkey on rye, no mustard');
    expect(items.map((item) => item.food_name)).toEqual(['Deli turkey', 'Rye bread']);
  });

  it('flags unknown portion conversions rather than treating handfuls as individual nuts', async () => {
    const items = await preview('2 handfuls of almonds');
    expect(items[0]).toMatchObject({ quantity: 2, unit: 'handfuls', confidence_label: 'Needs Review' });
    expect(items[0].notes).toContain('could not convert');
  });

  it('keeps both portions local to the named food', async () => {
    const items = await preview('half cup broccoli and two and a half cups cooked rice');
    expect(items.find((item) => /rice/i.test(item.food_name))).toMatchObject({ quantity: 2.5 });
    expect(items.find((item) => /broccoli/i.test(item.food_name))).toMatchObject({ quantity: 0.5, calories: 27.5 });
  });
});
