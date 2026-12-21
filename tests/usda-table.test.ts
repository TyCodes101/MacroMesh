import { describe, expect, it } from 'vitest';
import { findUsdaRowChoice, matchUsdaTable, usdaChoices } from '@/lib/nutrition/usdaTable';
import { usdaTableItemFor } from '@/lib/nutrition/providers/usdaTable';

const kcal = (text: string) => {
  const match = matchUsdaTable(text);
  return match ? Math.round(match.row.p[0] * match.grams / 100) : null;
};

describe('bundled USDA table', () => {
  it('answers common foods with USDA household portions', () => {
    expect(kcal('a cheeseburger')).toBeGreaterThan(400);
    expect(kcal('a cheeseburger')).toBeLessThan(600);
    expect(kcal('a banana')).toBeGreaterThan(90);
    expect(kcal('a banana')).toBeLessThan(135);
    expect(kcal('an orange')).toBeGreaterThan(45);
    expect(kcal('an orange')).toBeLessThan(90);
    expect(kcal('a scoop of vanilla ice cream')).toBeGreaterThan(100);
    expect(kcal('a scoop of vanilla ice cream')).toBeLessThan(300);
    expect(kcal('1 cup cooked white rice')).toBeGreaterThan(180);
    expect(kcal('1 cup cooked white rice')).toBeLessThan(260);
  });

  it('scales by weight and volume', () => {
    const grams = matchUsdaTable('200 g banana');
    expect(grams?.grams).toBe(200);
    expect(kcal('2 cups cooked white rice')).toBeGreaterThan(2 * 180);
  });

  it('keeps the person’s words as the display name and cites USDA', () => {
    const item = usdaTableItemFor('a cheeseburger', 'a cheeseburger', 'a cheeseburger');
    expect(item?.food_name).toMatch(/cheeseburger/i);
    expect(item?.notes).toMatch(/USDA FoodData Central/);
    expect(item?.confidence_label).toBe('Estimated');
    expect(usdaTableItemFor('200 g banana', '200 g banana', '200 g banana')?.confidence_label).toBe('Matched');
    expect(item?.source_type).toBe('GENERIC_REFERENCE');
  });

  it('does not answer names people mean differently from USDA’s default', () => {
    expect(findUsdaRowChoice('cereal')).toBeNull();
    expect(findUsdaRowChoice('rice cake')).toBeNull();
    expect(findUsdaRowChoice('hot dog')).toBeNull();
    expect(usdaChoices('hot dog').map(choice => choice.label)).toEqual(['Hot dog on a bun', 'Hot dog without a bun']);
    expect(findUsdaRowChoice('hot dog on a bun')?.row.n).toMatch(/bun/i);
  });

  it('maps reviewed dish names to their FNDDS rows', () => {
    expect(findUsdaRowChoice('pho')?.row.f).toBe(2707124);
    expect(findUsdaRowChoice('vegetable pho')?.row.f).toBe(2707125);
    expect(findUsdaRowChoice('beef lo mein')?.row.f).toBe(2708802);
    expect(findUsdaRowChoice('chicken fried rice')?.row.f).toBe(2708953);
    expect(findUsdaRowChoice('california roll')?.row.f).toBe(2708961);
    expect(findUsdaRowChoice('clam chowder')?.row.f).toBe(2707139);
  });

  it('does not answer when rival rows disagree at the stated amount', () => {
    // "egg whites" has fat-added and no-fat rows; "2 large eggs" has many preparations.
    expect(matchUsdaTable('3 egg whites')).toBeNull();
    expect(matchUsdaTable('2 large eggs')).toBeNull();
  });

  it('does not guess a count for an unstated plural', () => {
    expect(matchUsdaTable('tacos')).toBeNull();
  });

  it('does not guess a size when USDA sizes differ widely', () => {
    expect(matchUsdaTable('a baked potato')).toBeNull();
  });

  it('keeps restaurant-labelled rows from becoming rivals of the generic food', () => {
    const choice = findUsdaRowChoice('cheeseburger');
    expect(choice?.row.n).not.toMatch(/mcdonald|burger king/i);
  });
});

// A 2026-12-21 sweep of everyday foods found these left to a model guess (1.5 cups plain spaghetti 375,
// 1% cottage cheese 206, a tablespoon of Nutella 80). Reviewed names now price them from USDA.
describe('everyday staples by their plain name', () => {
  it.each([
    ['1.5 cups of cooked spaghetti, plain', 300, 360],
    ['1 cup 1% cottage cheese', 150, 175],
    ['a tablespoon of nutella', 95, 115],
    ['2 scrambled eggs', 180, 220],
    ['a cup of black coffee', 0, 5],
    ['8 oz orange juice', 105, 125],
    ['1 cup skim milk', 75, 95],
    ['1 cup broccoli cheddar soup', 190, 230],
    ['1 cup chili with beans', 280, 320],
  ])('%s', (text, low, high) => {
    const value = kcal(text);
    expect(value).not.toBeNull();
    expect(value!).toBeGreaterThanOrEqual(low);
    expect(value!).toBeLessThanOrEqual(high);
  });

  it('still leaves bare "spaghetti" alone (it is often a sauced dish)', () => {
    expect(matchUsdaTable('a plate of spaghetti')).toBeNull();
  });
});
