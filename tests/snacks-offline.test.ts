import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { findCatalogFoodMatch } from '@/lib/nutrition/catalog';

import { foodIdentityViolations } from '@/lib/nutrition/trust/identityGate';
import { snackChoices } from '@/lib/nutrition/snackIdentity';
import { dominosSlice } from '@/lib/nutrition/pizzaToppings';
import { runQaScenario } from './utils/assistantQaHarness';

it('rejects unrelated local substitutions in the 150-product panel', () => {
  const rows = readFileSync('tests/fixtures/branded-snacks-coverage.jsonl', 'utf8').trim().split('\n');
  expect(rows).toHaveLength(150);
  for (const line of rows) {
    const { query, expected } = JSON.parse(line);
    expect.soft(findCatalogFoodMatch(query)?.food.id ?? null, query).toBe(expected);
  }
});

it.each([
  ['Warheads hard candy', 'Warheads soda'], ['Snickers', 'Snickers protein bar'],
  ["Reese's Cups", "Reese's Pieces"], ['Doritos Nacho Cheese', 'Doritos Cool Ranch'],
  ['Oreo', 'Oreo Double Stuf'],
])('keeps %s distinct from %s', (left, right) => {
  expect(snackChoices(left)).toEqual([left, right]);
  expect(foodIdentityViolations(left, right)).not.toHaveLength(0);
  expect(foodIdentityViolations(right, left)).not.toHaveLength(0);
});

it('keeps candy counts, package sizes and uncertainty', async () => {
  const log = async (text: string) => (await runQaScenario({name: text, messages: [text]})).turns[0].response;
  expect((await log('3 Warheads')).meal?.items[0]).toMatchObject({ quantity: 3, confidence_label: 'Estimated' });
  expect((await log('a fun size Snickers')).meal?.items[0].calories).toBe(80);
  expect((await log('a bag of Warheads')).assistant_reply).toContain('grams');
});

it('uses topped cheese portions and declines unavailable units', () => {
  const pizza = (s: string) => dominosSlice(s, Number);
  expect(pizza("3 slices of Domino's medium hand tossed pepperoni pizza")).toMatchObject({ calories: 630, confidence_label: 'Matched' });
  expect(pizza("3 slices of Domino's pizza with pepperoni, green peppers and sausage")).toMatchObject({ calories: 780, confidence_label: 'Estimated' });
  expect(pizza("3 slices of Domino's small crunchy thin pizza")).toBeNull();
  expect(pizza("3 slices of Domino's pizza with olives and another pizza")).toBeNull();
});
