import { describe, expect, it } from 'vitest';
import { matchUsdaTable } from '@/lib/nutrition/usdaTable';
import { usdaTableItemFor } from '@/lib/nutrition/providers/usdaTable';
import { matchUsdaLoosely } from '@/lib/nutrition/usdaLoose';
import { offline, search } from './utils/zeroWrongOffline.mjs';
import { spokenServing } from '@/lib/nutrition/spokenServing';

const perHundred = (text: string) => {
  const match = matchUsdaTable(text) ?? matchUsdaLoosely(text);
  return match && Math.round(match.row.p[0]);
};

describe('foods cooked without oil unless the person says so', () => {
  // SR Legacy, cooked dry, per 100 g.
  it.each([['100 g haddock', 90], ['100 g cooked haddock', 90], ['100 g whiting', 116], ['100 g trout', 168], ['100 g cooked trout', 168]])('%s', (text, calories) => {
    expect(Math.abs(perHundred(text)! - calories)).toBeLessThanOrEqual(2);
  });

  it('says what oil would add, and does not call the amount certain', () => {
    const fish = usdaTableItemFor('haddock', '200 g haddock', '200 g haddock')!;
    expect(fish.notes).toMatch(/Counted without cooking fat\. With oil or butter it is about \d+ calories/);
    expect(fish.confidence_label).toBe('Estimated');
  });

  it('reads vegetables with no form named the same way', () => {
    const plain = matchUsdaTable('1 cup cooked cauliflower') ?? matchUsdaLoosely('1 cup cooked cauliflower');
    expect(plain!.row.n).toMatch(/no added fat|cooked, boiled/i);
  });

  it('keeps fried fish fried', () => {
    expect(perHundred('100 g fried catfish')!).toBeGreaterThan(200);
  });
});

describe('a weight typed without a space', () => {
  it.each(['100g trout', '150g pompano', '6oz haddock'])('%s is not an unknown brand', async (text) => {
    offline();
    const [item] = (await search(text)).items;
    expect(item.confidence_label).toBe('Estimated');
    expect(item.review_status).toBeNull();
    expect(item.notes).not.toMatch(/brand or product you named/);
  });
});

describe('household measures', () => {
  it('uses the weighed cup where USDA rounds it', () => {
    expect(matchUsdaTable('2 cups raw spinach')!.grams).toBeCloseTo(60, 0);
    expect(matchUsdaTable('1 tbsp olive oil')!.grams).toBeGreaterThan(13);
    expect(matchUsdaTable('1 tbsp olive oil')!.grams).toBeLessThan(14);
  });

  it('does not count mashed potatoes as one potato', () => {
    expect(matchUsdaTable('1 mashed potatoes')).toBeNull();
    expect(matchUsdaTable('1/2 cup mashed potatoes')!.grams).toBeCloseTo(105, 0);
  });
});

describe('dishes from other governments', () => {
  it('names the table it used', () => {
    const korma = spokenServing({ name: 'chicken korma', quantity: 1, unit: 'cup', modifiers: [] })!;
    expect(korma.calories).toBe(305);
    expect(korma.sourceName).toMatch(/CoFID/);
    expect(korma.note).toMatch(/https:\/\//);
  });
});
