import { expect, it } from 'vitest';
import { makeGenericEstimate, detectKnownFoodEstimates } from '@/lib/nutrition/knownFoodFallback';
import { measuredItem, uncertainOrder, weighedCompoundFoods } from '@/lib/nutrition/portionReference';

it.each(['GENERIC_REFERENCE', 'OFFICIAL_RESTAURANT'] as const)(
  'does not treat a %s label as evidence', sourceType => {
    const food = makeGenericEstimate({
      label: 'Burger', key: 'burger', quantity: 1, unit: 'burger', calories: 450,
      protein: 20, carbs: 25, fat: 30, sourceType, sourceName: 'Official menu',
    }, 'a burger');
    expect(food).toMatchObject({
      source_type: 'AI_ESTIMATE', confidence_label: 'Estimated', is_trusted: false,
    });
    expect(food.source_name).not.toBe('Official menu');
  },
);

it('retains an evidenced menu match and rejects an unsupported serving', () => {
  expect(detectKnownFoodEstimates('a big mac')[0]).toMatchObject({
    confidence_label: 'Verified', calories: 590, catalog_food_id: 'mcdonalds_big_mac',
  });
  expect(detectKnownFoodEstimates('rice pudding').some(item => item.is_trusted)).toBe(false);
});

it.each([
  ['4 oreo thins', 140],
  ['2 hostess ding dongs', 310],
  ['burger king fries medium', 328],
  ["wendy's fries large", 554],
  ['wendys fries small', 340],
  ['6 inch subway steak and cheese on white bread with american lettuce and tomato', 368],
] as const)('uses the documented portion for %s', (text, calories) => {
  expect(measuredItem(text, true)?.calories).toBeCloseTo(calories, 0);
});

it('keeps an unrecorded topping from inheriting the base serving badge', () => {
  const items = detectKnownFoodEstimates('Chipotle chicken bowl with white rice and mango chutney');
  expect(items[0]?.is_trusted).toBe(false);
});

it('treats a fractional weight in a menu name as part of the sandwich', () => {
  const item = measuredItem("a Wendy's Dave's Hot 'n Juicy 1/4 lb single", true);
  expect(item).toMatchObject({ quantity: 1, normalizedGrams: 215, unit: 'sandwich' });
});

it('does not silently treat a pack as a piece', () => {
  expect(measuredItem('2 packs of oreo thins', true)?.is_trusted).not.toBe(true);
});

it.each(['one reeses big cup', "a Reese's Fast Break single bar"])(
  'asks for the actual portion when the receipt describes a different unit for %s', text => {
    expect(uncertainOrder(text)).toMatch(/grams or label servings/);
    expect(uncertainOrder('50 g ' + text)).toBeNull();
  },
);

it('keeps conjunctions in complete weighed names but leaves real alternatives unresolved', () => {
  const items = weighedCompoundFoods('42g hazelnuts or filberts with 25g sunflower seed butter without salt');
  expect(items?.map(item => item.normalizedGrams)).toEqual([42, 25]);
  expect(weighedCompoundFoods('42g hazelnuts or chocolate')).toBeNull();
});
