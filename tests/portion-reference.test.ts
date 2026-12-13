import { expect, it } from 'vitest';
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
