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

// Review on #217: "or" between a size or a preparation is not two names for one portion.
describe('size and preparation alternatives still count', () => {
  it('1 link sausage is a breakfast link, not a cocktail link', () => {
    expect(matchUsdaTable('1 link beef sausage')?.grams).toBe(20);
  });
  it('1 cup avocado is the plain cup', () => {
    expect(matchUsdaTable('1 cup avocado')?.grams).toBe(150);
  });
});
