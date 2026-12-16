import { describe, expect, it } from 'vitest';

import { isPlausibleUsdaRecord } from '@/lib/nutrition/providers/usdaPlausibility';

function record(kcal: number | null, protein: number, carbs: number, fat: number, fiber = 0, energyName = 'Energy') {
  return {
    foodNutrients: [
      ...(kcal === null ? [] : [{ nutrientName: energyName, unitName: 'KCAL', value: kcal }]),
      { nutrientName: 'Protein', unitName: 'G', value: protein },
      { nutrientName: 'Carbohydrate, by difference', unitName: 'G', value: carbs },
      { nutrientName: 'Total lipid (fat)', unitName: 'G', value: fat },
      { nutrientName: 'Fiber, total dietary', unitName: 'G', value: fiber },
    ],
  };
}

describe('USDA per-100g plausibility', () => {
  it.each([
    ['white rice, cooked', record(130, 2.7, 28, 0.3, 0.4)],
    ['butter', record(717, 0.9, 0.1, 81)],
    ['soy protein isolate (SR Legacy)', { ...record(335, 88.3, 0, 3.39), dataType: 'SR Legacy' }],
    ['toasted wheat bran (SR Legacy, fiber-heavy)', { ...record(200, 17.6, 59.5, 5.16, 41.3), dataType: 'SR Legacy' }],
    ['Foundation food with Atwater energy only', { ...record(34, 2.8, 6.6, 0.4, 2.6, 'Energy (Atwater General Factors)'), dataType: 'Foundation' }],
    ['honest Branded granola bar', { ...record(422, 7, 64, 15, 4), dataType: 'Branded' }],
  ])('keeps %s', (_label, food) => {
    expect(isPlausibleUsdaRecord(food)).toBe(true);
  });

  // Real Branded records found in the production USDA cache on 2026-12-05.
  it.each([
    ['bottled Frappuccino at 2,100 kcal per 100 ml', record(2100, 63.2, 389, 31.6)],
    ['ranch seasoning packet at 4,220 kcal', { foodNutrients: [{ nutrientName: 'Energy', unitName: 'KCAL', value: 4220 }] }],
    ['chai creamer at 1,500 kcal', record(1500, 66.7, 100, 100, 16.7)],
    ['lady fingers with 118 g protein', record(364, 118, 78.8, 4.55, 3)],
    ['cinnamon candy with 171 g carbs', record(641, 0, 171, 0)],
    ['cheese popcorn with 160 g of macros', record(900, 20, 70, 70, 10)],
    ['potato chips at 36 kcal with 28.6 g fat', record(36, 7.14, 60.7, 28.6, 3.6)],
    ['margherita pizza far under its macros', record(218, 12.7, 49.1, 5.45, 3.6)],
    ['candy cane at 0 kcal', record(0, 0, 100, 0)],
    ['no energy at all', record(null, 10, 10, 10)],
  ])('drops %s', (_label, food) => {
    expect(isPlausibleUsdaRecord(food)).toBe(false);
  });
});

it('keeps calorie energy distinct from kilojoules and missing nutrients', () => {
  expect(isPlausibleUsdaRecord({ foodNutrients: [{ nutrientId:2047, unitName:'kJ', value:220 }] })).toBe(false);
  expect(isPlausibleUsdaRecord({ foodNutrients: [{ nutrientNumber:'268', nutrientName:'Energy', value:220 }] })).toBe(false);
  expect(isPlausibleUsdaRecord({ foodNutrients: [{ nutrientNumber:'208', unitName:'KCAL', value:0 }] })).toBe(true);
  expect(isPlausibleUsdaRecord({ foodNutrients: [{ nutrientId:2047, unitName:'kcal' }] })).toBe(false);
});
