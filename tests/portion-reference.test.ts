import { expect, it } from 'vitest';
import { correctedPortion } from '@/lib/nutrition/correctedPortion';
import { measuredItem, measuredSides, portionReference } from '@/lib/nutrition/portionReference';

it.each([
  ['1 1/2 tablespoons peanut butter', 24],
  ['100g white rice', 100],
  ['3 oz chicken breast', 85.05],
  ['1 cup of 2% milk', 244],
  ['two small apples', 298],
  ['half a dozen eggs', 300],
] as const)('uses the stated portion and keeps %s estimated', (text, grams) => {
  expect(portionReference(text)).toMatchObject({
    normalizedGrams: grams, confidence_label: 'Estimated', is_trusted: false,
    source_type: 'GENERIC_REFERENCE', original_user_text: text,
  });
});

it.each(['2 cups dry rice', '2 cups vanilla almond milk', '0 eggs', '3 liters of milk',
  '1-2 eggs', '2 tbsp apple', '1 dozen bananas', '3 eggs with bacon'])('rejects %s', text => {
  expect(measuredItem(text)).toBeNull();
});

it('leaves compound names intact and binds both side portions separately', () => {
  const { main, sides } = measuredSides('cookies and cream shake, plus 2 bananas and 50g cooked quinoa');
  expect(main).toBe('cookies and cream shake');
  expect(sides.map(item => item.normalizedGrams)).toEqual([236, 50]);
});

it('distinguishes the number of cans from the volume of each', () => {
  expect(measuredItem('2 cans of Dr Pepper')).toMatchObject({ quantity: 24, unit: 'fl oz' });
  expect(measuredItem('a can of Dr Pepper')).toMatchObject({ quantity: 12, unit: 'fl oz' });
});

it.each([
  ['three Eggo waffles', 3, 270],
  ['a mini babybel', 1, 70],
  ['two babybels', 2, 140],
  ['grape uncrustable', 1, 210],
  ['Nature Valley oats n honey bar pack', 2, 190],
  ["Reese's peanut butter cups 2 pack", 1, 220],
] as const)('keeps the assumed product visible for %s', (text, quantity, calories) => {
  expect(measuredItem(text)).toMatchObject({
    quantity, calories, confidence_label: 'Estimated', is_trusted: false,
    notes: expect.stringContaining('Assumed'),
  });
});

it.each(['Eggo blueberry waffles', 'Babybel light', 'strawberry uncrustable', 'family pack of Reese cups'])(
  'does not apply a nearby label to %s', text => expect(measuredItem(text)).toBeNull(),
);

it.each([
  ['1 cup cooked lentils', 198, 230],
  ['150g cooked taro', 150, 213],
  ['3 falafel patties', 51, 170],
  ['1/2 cup kimchi', 75, 11],
  ['100 grams cooked soba noodles', 100, 99],
] as const)('binds preparation and units for %s', (text, normalizedGrams, calories) => {
  expect(measuredItem(text)).toMatchObject({ normalizedGrams, calories, confidence_label: 'Estimated' });
});

it.each(['2 cups dry lentils', '3 cups uncooked couscous', '100g fried plantain',
  'a vegan crunchwrap', 'a black bean crunchwrap supreme', '2 cups lentil soup',
  '12 piece grilled chick-fil-a nuggets', 'half pack of maruchan chicken ramen'])(
  'does not silently substitute a different preparation for %s', text => expect(measuredItem(text)).toBeNull(),
);

it.each([
  ['12 piece Chick-fil-A nuggets', 12, 380],
  ['8-count chick fil a nuggets', 8, 250],
  ['two crunchwrap supremes', 2, 1080],
  ['2 PB&J sandwiches', 2, 816],
  ['whole pack of Maruchan chicken ramen', 1, 380],
] as const)('uses one scaling factor for %s', (text, quantity, calories) => {
  expect(measuredItem(text)).toMatchObject({ quantity, calories, confidence_label: 'Estimated', is_trusted: false });
});

it.each([
  ['one plain baegl', 'one plain bagel'],
  ['2 oz roasted cashhews', '2 oz roasted cashews'],
  ['4 oz of 93/7 ground trkey', '4 oz of 93/7 ground turkey'],
  ['three slces of bacon', 'three slices of bacon'],
] as const)('discloses a single spelling repair and preserves the portion for %s', (text, corrected) => {
  const expected = measuredItem(corrected);
  expect(expected).toBeTruthy();
  expect(correctedPortion(text)).toMatchObject({
    original_user_text: text, userTextSpan: text, notes: expect.stringContaining(corrected),
    normalizedGrams: expected?.normalizedGrams, calories: expected?.calories,
    confidence_label: 'Estimated', is_trusted: false,
  });
});

it.each(['2 slices of bacon', '2 slces of bcon', 'whole wheat baegl with unknown filling',
  '3 silk', 'two vanilla almod drinks', '0 oz roasted cashhews'])(
  'does not infer an unsupported correction for %s', text => expect(correctedPortion(text)).toBeNull(),
);

it('keeps the pack volume separate from a count and preserves mixed numbers', () => {
  const { sides } = measuredSides('one apple with one and a half cups cooked brown rice, 20 oz gatorade');
  expect(sides.map(item => item.quantity)).toEqual([1.5, 1]);
  expect(sides[1]).toMatchObject({ calories: 140, confidence_label: 'Estimated' });
  expect(measuredSides('unknown sandwich with 2 eggs').sides).toEqual([]);
});
