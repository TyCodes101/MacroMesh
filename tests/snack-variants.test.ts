import { expect, it } from 'vitest';
import variants from '@/data/snack-variants.json';
import { snackChoices, snackConflict } from '@/lib/nutrition/snackIdentity';
import { runQaScenario } from './utils/assistantQaHarness';

it('keeps snack variant vocabulary as valid data', () => {
  for (const family of variants.families) {
    expect(family.brand.length).toBeGreaterThan(0);
    expect(family.variants.length).toBeGreaterThan(1);
    expect(family.choices).toHaveLength(2);
    expect(() => new RegExp(family.variants.join('|'))).not.toThrow();
  }
  expect(snackChoices('reeses')).toEqual(["Reese's Cups", "Reese's Pieces"]);
  expect(snackConflict('doritos cool ranch', 'Doritos Nacho Cheese')).toBe(true);
  expect(snackConflict('oreo double stuff', 'Oreo Double Stuf')).toBe(false);
});

it('resolves a brand and flavor answer to a protein bar as that brand bar (cc0948)', async () => {
  const { turns } = await runQaScenario({ name: 'quest', messages: ['a protein bar', 'it was quest cookies and cream'], resolveItemNutrition: async () => null });
  const item = turns[1].response.meal?.items[0];
  expect(item?.food_name).toBe('Quest Protein Bar');
  expect(item?.calories).toBeLessThan(250);
});
