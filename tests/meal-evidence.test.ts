import { finalizeMealResponse } from '@/lib/nutrition/trust/finalize';
import { readWeight, weighedFood } from '@/lib/nutrition/weighedFood';
import { replaceWeight } from '@/lib/nutrition/portionFollowUp';
import { expect, it } from 'vitest';
import { makeGenericEstimate, detectKnownFoodEstimates } from '@/lib/nutrition/knownFoodFallback';
import { measuredItem, uncertainOrder, weighedFoods } from '@/lib/nutrition/portionReference';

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
    confidence_label: 'Verified', calories: 580, catalog_food_id: 'mcdonalds_big_mac',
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
  const items = weighedFoods('42g hazelnuts or filberts with 25g sunflower seed butter without salt');
  expect(items?.map(item => item.normalizedGrams)).toEqual([42, 25]);
  expect(weighedFoods('42g hazelnuts or chocolate')).toBeNull();
});

it('distinguishes scale readings from nutrient claims, ranges and incomplete identities', () => {
  expect(readWeight('.5 kg')?.grams).toBe(500);
  expect(readWeight('1/2 oz')?.grams).toBeCloseTo(14.175, 2);
  expect(readWeight('1½ lb')?.quantity).toBe(24);
  expect(weighedFood('3 Musketeers (28g)')?.name).toBe('3 musketeers');
  for (const text of ['-20 g almonds', '10-20 g almonds', '30 g of protein', 'almonds 20g each']) {
    expect(weighedFood(text)).toBeNull();
  }
  expect(weighedFoods('25 g raw almonds and 15 g mystery topping')).toBeNull();
});

it('rejects a stale label serving even for a small weight difference', () => {
  const name = 'Nature Valley Protein Peanut Butter Dark Chocolate';
  const [row] = weighedFoods('40 g ' + name)!;
  expect(row.calories).toBe(190);
  const text = name + ', 47g';
  expect(finalizeMealResponse({items:[row]}, text, text).items[0].confidence_label).toBe('Needs Review');
});

it('keeps ambiguous edits intact and changes just the named row from its own basis', () => {
  const rows = weighedFoods('21g raw almonds plus 36g blue cheese')!;
  expect(replaceWeight(rows, 'actually 32g')).toBe('ask');
  expect(replaceWeight(rows, 'change the walnuts to 32g')).toBe('ask');
  const edited = replaceWeight(rows, 'change the cheese to 72g');
  if (!Array.isArray(edited)) throw Error('Expected edit');
  expect(edited[0]).toBe(rows[0]);
  expect(edited[1]).toMatchObject({ quantity:72, normalizedGrams:72, sourceId:rows[1].sourceId });
  expect(edited[1].calories).toBeCloseTo(rows[1].calories * 2, -1);
});

it('keeps compact gram weights out of identity while preserving product qualifiers', async () => {
  const { foodIdentityViolations } = await import('@/lib/nutrition/trust/identityGate');
  const name = 'Yogurt, Greek, plain, nonfat';
  expect(foodIdentityViolations('85g plain nonfat Greek yogurt', name)).toEqual([]);
  expect(foodIdentityViolations('85g strawberry Greek yogurt', name).length).toBeGreaterThan(0);
});
