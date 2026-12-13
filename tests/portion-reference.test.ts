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
