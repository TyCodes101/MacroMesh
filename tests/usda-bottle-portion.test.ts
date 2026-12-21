import { describe, expect, it } from 'vitest';

import { matchUsdaTable } from '@/lib/nutrition/usdaTable';

// Live 2026-12-21: "2 beers" became 2 x 40 fl oz bottles, 1,032 kcal, because USDA's beer row lists
// "1 can or bottle (12 fl oz)", "(16 fl oz)" and "1 bottle (40 fl oz)" and only the last said "bottle" alone.
describe('a bottle or can in a USDA row with several sizes', () => {
  it('is the size USDA calls typical', () => {
    const match = matchUsdaTable('2 bottles of beer');
    expect(match?.row.n).toBe('Beer');
    expect(match?.grams).toBe(720);
    expect(match?.portionText).toBe('1 can or bottle (12 fl oz)');
  });

  it('keeps a stated size', () => {
    expect(matchUsdaTable('16 oz beer')?.grams).toBe(480);
    expect(matchUsdaTable('1 can of beer')?.grams).toBe(360);
  });
});
