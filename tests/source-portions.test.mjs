import { it, expect } from 'vitest';
import { offline, chat, search } from './utils/zeroWrongOffline.mjs';
import { findCatalogFoodMatch } from '@/lib/nutrition/catalog';
import { usdaTableItemFor, measuredLookupText } from '@/lib/nutrition/providers/usdaTable';

// FNDDS 2021-23 FDC IDs, target grams, then per-100g kcal, protein, carbohydrate and fat.
// Freeze the reference values independently of the provider lookup and its portion calculations.
const produce = [
  ['137g raw apricot', 2709221, 137, 48, 1.4, 11.12, 0.39],
  ['2.75 oz raw mango', 2709242, 77.961, 60, 0.82, 14.98, 0.38],
  ['¾ cup raw blackberries', 2709273, 112.5, 43, 1.39, 9.61, 0.49],
  // FNDDS rounds every berry to 150 g a cup. SR Legacy weighed raspberries at 123 g.
  ['1 1/2 cups raw raspberries', 2709281, 184.5, 57, 1.01, 12.9, 0.19],
  ['raw pineapple 143g', 2709260, 143, 60, 0.46, 14.09, 0.21],
  ['165 g papaya (raw)', 2709246, 165, 43, 0.47, 10.82, 0.26],
  ['0.125 kg raw pear', 2709254, 125, 59, 0.37, 15.18, 0.15],
  ['2 tbsp raw cucumber', 2709784, 15, 16, 0.62, 2.95, 0.18],
  ['1⅓ cups raw mango', 2709242, 220, 60, 0.82, 14.98, 0.38],
  ['4 ounces raw papaya', 2709246, 113.398, 43, 0.47, 10.82, 0.26],
];

// SR Legacy supplies the existing portion for both surfaces when the preparation
// and measure agree. Check the underlying FNDDS rows separately as well.
const sharedReferences = new Map([
  [2709273, [173946, 108, 43, 1.39, 9.61, 0.49]],
  [2709281, [167755, 184.5, 52, 1.2, 11.94, 0.65]],
  [2709260, [168193, 143, 45, 0.55, 11.82, 0.13]],
  [2709254, [169118, 125, 57, 0.36, 15.23, 0.14]],
]);

// Published US menu receipts in chain-receipts.json and package panels in nutrition-catalog.json.
const products = [
  ['3 Chick-fil-A Chicken Sandwiches', 'chickfila_sandwich', 3, 'sandwich', 1260, 87, 123, 48],
  ["2 Arby's Classic Roast Beef Sandwiches", 'arbys_classic_roast_beef', 2, 'sandwich', 720, 46, 74, 28],
  ['3 Burger King Whoppers', 'burgerking_whopper', 3, 'burger', 1980, 84, 147, 120],
  ['8 count Chick-fil-A grilled nuggets', 'chickfila_grilled_nuggets_8', 8, 'count', 130, 25, 1, 3],
  ['4 Hostess Ding Dongs', 'snack_hostess_ding_dongs', 4, 'cake', 620, 4, 84, 32],
  ['2 Clif Bar Crunchy Peanut Butter', 'snack_clif_crunchy_peanut_butter', 2, 'bar', 520, 22, 80, 16],
];

it('does not treat a substring as a catalog alias', () => {
  expect(findCatalogFoodMatch('raw pineapple')?.food.id).not.toBe('generic_apple');
});

for (const [surface, resolve] of [
  ['search', search],
  ['chat', async text => (await chat([{ text }]))[0]],
]) {
  it.each(produce)(surface + ' preserves the USDA portion for %s', async (text, id, grams, ...per100) => {
    offline();
    const result = await resolve(text);
    expect(result.asked).toBe(false);
    expect(result.items).toHaveLength(1);
    const [item] = result.items;
    function check(row, source, weight, ...values) {
      expect(row.sourceId).toBe(String(source));
      expect(Math.abs(row.normalizedGrams - weight)).toBeLessThan(0.11);
      if (row.unit === 'kg') expect(row.quantity * 1000).toBe(weight);
      expect(row.confidence_label).not.toBe('Verified');
      for (const [i, key] of ['calories', 'protein', 'carbs', 'fat'].entries()) {
        expect(Math.abs(row[key] - values[i] * weight / 100)).toBeLessThan(i ? 0.06 : 0.51);
      }
    }
    if (sharedReferences.has(id)) {
      const lookup = measuredLookupText(text);
      check(usdaTableItemFor(lookup, lookup, text), id, grams, ...per100);
      check(item, ...sharedReferences.get(id));
      expect(item.confidence_label).toBe('Estimated');
    } else {
      check(item, id, grams, ...per100);
    }
  });

  it.each(products)(surface + ' keeps the complete counted product for %s', async (text, id, quantity, unit, calories, protein, carbs, fat) => {
    offline();
    const result = await resolve(text);
    expect(result.asked).toBe(false);
    expect(result.items).toMatchObject([{ catalog_food_id: id, quantity, unit, calories, protein, carbs, fat }]);
  });
}
