import { expect, it } from 'vitest';
import { weighedReference } from '@/lib/nutrition/srReference';
import { measuredItem } from '@/lib/nutrition/portionReference';
import { variantMiss } from '@/lib/nutrition/trust/restaurantIdentity';
import { editPortions } from '@/lib/nutrition/portionFollowUp';

it('keeps weighed ingredients specific and refuses a partial match', () => {
  expect(weighedReference('cream')).toBeFalsy();
  expect(weighedReference('cream cheese')?.name).toBe('Cheese, cream');
  const item = measuredItem('125g cooked spelt')!;
  expect(item).toMatchObject({ sourceId: '169746', normalizedGrams: 125, confidence_label: 'Estimated' });
  expect(measuredItem('125g cooked spelt with sweet chili sauce')).toBeNull();
  expect(measuredItem('125g BrandX cooked spelt')).toBeNull();
  expect(editPortions([item], 'take 45g off')).toMatchObject([{ quantity: 80, normalizedGrams: 80 }]);
});

it('does not transfer portion details to a different menu variant', () => {
  expect(measuredItem("two McDonald's double cheeseburgers")).toMatchObject({
    quantity: 2, normalizedGrams: 310, confidence_label: 'Estimated',
  });
  expect(measuredItem("two McDonald's double cheeseburgers without mustard")).toBeNull();
  expect(measuredItem("one Pizza Hut 14 inch thin crust pepperoni pizza")).toBeNull();
});

it.each([
  ['Cheeseburger', 'a triple cheeseburger'],
  ['Pepperoni Pizza Slice', '2 slices of cheese pizza'],
  ['Cheese Pizza Slice', '1 slice thin crust cheese pizza'],
  ['Chocolate Shake', 'a strawberry shake'],
  ["Wendy's Spicy Chicken Sandwich", "Wendy's homestyle chicken sandwich"],
  ["Wendy's Homestyle Chicken Fillet Sandwich", "a grilled chicken sandwich"],
])('rejects an unrepresented variant of %s', (name, said) => {
  expect(variantMiss(name, said)).toBe(true);
});

it('scopes variants to the named dish', () => {
  expect(variantMiss('Cheeseburger', 'a cheeseburger and a double whopper')).toBe(false);
  expect(variantMiss('Pepperoni Pizza Slice', 'two slices of pepperoni pizza')).toBe(false);
});

it('keeps the product, serving size and exclusions when matching shortened menu names', () => {
  expect(measuredItem("two homestyle chicken sandwiches from Wendy's")).toMatchObject({
    sourceId: '170723', quantity: 2, normalizedGrams: 460, confidence_label: 'Estimated',
  });
  expect(measuredItem("Wendy's Classic Single without cheese")?.sourceId).not.toBe('170322');
  expect(measuredItem("mini Oreo McFlurry at McDonalds")).toBeNull();
  expect(measuredItem("regular vanilla McFlurry at McDonalds")).toBeNull();
});

it('requires a supported Frosty size and scales the corresponding serving', () => {
  expect(measuredItem("Wendy's Jr. Frosty")).toMatchObject({ normalizedGrams: 113 });
  expect(measuredItem("two small Frostys from Wendy's")).toMatchObject({ normalizedGrams: 454 });
  expect(measuredItem("Wendy's medium Frosty")).toMatchObject({ normalizedGrams: 298 });
  expect(measuredItem("Wendy's Frosty")).toBeNull();
  expect(measuredItem("Wendy's large Frosty")).toBeNull();
});

it('keeps candy and compound sandwich names distinct without discarding extra ingredients', () => {
  expect(measuredItem("regular M and M McFlurry from McDonalds")).toMatchObject({ sourceId: '173303' });
  expect(measuredItem("a McDonalds sausage egg & cheese McGriddle")).toMatchObject({ sourceId: '172060' });
  expect(measuredItem("a McDonalds sausage egg & cheese McGriddle with extra bacon")).toBeNull();
  expect(measuredItem("regular M&M and Oreo McFlurry at McDonalds")).toBeNull();
});
