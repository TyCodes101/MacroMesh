import { expect, it } from 'vitest';
import { foodIdentityViolations } from '@/lib/nutrition/trust/identityGate';

it.each([
  ['whataburger honey bbq chicken strip sandwich', 'Whataburger Honey BBQ Chicken Strip Sandwich Jr.', 1],
  ['whataburger honey bbq chicken strip sandwich', 'Whataburger Honey BBQ Chicken Strip Sandwich', 0],
  ['whataburger honey bbq chicken strip sandwich junior', 'Whataburger Honey BBQ Chicken Strip Sandwich Jr.', 0],
  ['burger king whopper jr', "Burger King Whopper Jr.", 0],
  ['junior mints', 'Junior Mints', 0],
])('%s against %s', (said, record, problems) => {
  expect(foodIdentityViolations(said, record)).toHaveLength(problems);
});
