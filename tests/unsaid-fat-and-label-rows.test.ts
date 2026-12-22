import { describe, expect, it } from 'vitest';
import { usdaTableItemFor } from '@/lib/nutrition/providers/usdaTable';
import { correctedPortion } from '@/lib/nutrition/correctedPortion';
import { exactWeight } from '@/lib/nutrition/exactWeight';
import { snackLabel } from '@/lib/nutrition/catalog';
import { readSpokenOrder } from '@/lib/nutrition/spokenMenu';
import { customizationMiss, statedCountMiss } from '@/lib/nutrition/trust/restaurantIdentity';
import { buildFoodSearchResults } from '@/lib/food-search';
import { findUsdaRowChoice } from '@/lib/nutrition/usdaTable';
import { finalizeFoodItem } from '@/lib/nutrition/trust/finalize';
import { menuBeats } from '@/lib/ai/runMealAssistant';

const row = (name: string, amount: string) => usdaTableItemFor(name, `${amount} ${name}`, `${amount} ${name}`)!;

describe("USDA defaults that add cooking fat nobody mentioned", () => {
  it.each([['black beans', 200, 260], ['kidney beans', 200, 260], ['lentils', 190, 250], ['chickpeas', 250, 320]])('counts a cup of %s without fat, as an estimate', (name, low, high) => {
    const item = row(name, '1 cup');
    expect(item.calories).toBeGreaterThanOrEqual(low);
    expect(item.calories).toBeLessThanOrEqual(high);
    expect(item.confidence_label).toBe('Estimated');
    expect(item.is_trusted).toBe(false);
    expect(item.notes).toMatch(/without cooking fat\. With oil or butter it is about \d+ calories/);
  });

  it('scales the number with fat to the amount', () => {
    expect(row('black beans', '2 cups').notes).toMatch(/about 6\d\d calories/);
  });

  it('keeps reviewed names, which are cooked in fat', () => {
    expect(findUsdaRowChoice('scrambled eggs')?.withFat).toBeUndefined();
  });

  it('leaves foods with no fat question as they were', () => {
    const item = row('white rice', '1 cup');
    expect(item.notes).not.toMatch(/cooking fat/);
  });
});

describe('In-N-Out menu', () => {
  it.each([
    ['in-n-out cheeseburger and an order of their fries', [430, 360]],
    ['in and out burger and a vanilla shake', [360, 590]],
    ['double double protein style from in n out', [460]],
  ])('%s', (said, calories) => {
    const items = readSpokenOrder(said)!;
    expect(items.map(item => item.calories)).toEqual(calories);
    expect(items.every(item => item.confidence_label === 'Verified')).toBe(true);
  });

  it('counts "2 in-n-out cheeseburgers" as two, not two inches', () => {
    expect(statedCountMiss('In-N-Out Cheeseburger', 2, 'burger', '2 in-n-out cheeseburgers', 'innout_cheeseburger')).toBe(false);
    expect(statedCountMiss('In-N-Out Cheeseburger', 1, 'burger', '2 in-n-out cheeseburgers', 'innout_cheeseburger')).toBe(true);
  });

  it('accepts the onion the menu row includes, and still questions other changes', () => {
    const miss = (said: string) => customizationMiss('In-N-Out Double-Double', said, 'innout_double_double');
    expect(miss('in n out double double with onion')).toBe(false);
    expect(miss('in n out double double with bacon')).toBe(true);
    expect(miss('in n out double double without onion')).toBe(true);
  });
});

describe('a menu row against the first answer', () => {
  const [fries] = readSpokenOrder('in-n-out fries')!;
  const guess = (food_name: string, calories: number) => [{ ...fries!, food_name, calories, source_type: 'AI_ESTIMATE' as const, confidence_label: 'Estimated' as const, catalog_food_id: null }];

  it('beats a guess, even a close one or one with the same name', () => {
    expect(menuBeats([fries!], guess('In-N-Out Fries', 395))).toBe(true);
    expect(menuBeats([fries!], guess(fries!.food_name, 365))).toBe(true);
    expect(menuBeats([fries!], [fries!])).toBe(false);
  });

  it.each(['2 in and out cheeseburgers', '2 in-n-out cheeseburgers'])('keeps "%s" verified through the exit check', (said) => {
    const [item] = readSpokenOrder(said)!;
    expect(finalizeFoodItem(item!, said, said)).toMatchObject({ confidence_label: 'Verified', calories: 860 });
  });
});

describe('cereal labels', () => {
  it('are not the answer to plain food words in Food Search', () => {
    const found = (query: string) => buildFoodSearchResults({ query, customFoods: [], favoriteMeals: [], recentMeals: [] }).map(result => result.name);
    expect(found('2.5 oz honey')).not.toContain('Honey Nut Cheerios');
    expect(found('honey nut')).not.toContain('Honey Nut Cheerios');
    expect(found('honey nut chee')).toContain('Honey Nut Cheerios');
    expect(found('cinnamon toast')).not.toContain('Cinnamon Toast Crunch');
    expect(found('cheerios')).toContain('Cheerios');
  });

  it.each([['honey nut cheerios', 1, 140], ['cheerios', 1.5, 140], ['cinnamon toast crunch', 1, 170], ['froot loops', 1.3333, 150]])('%s', (name, cups, calories) => {
    expect(snackLabel(name)).toMatchObject({ servingQuantity: cups, servingUnit: 'cup', calories });
  });
});

it('reads a typo as the same record the right spelling gets', () => {
  const right = exactWeight('300 g Cheese, cottage, with vegetables')!;
  expect(correctedPortion('300 g Cehese, cottage, with vegetables')).toMatchObject({ sourceId: right.sourceId, calories: right.calories });
});
