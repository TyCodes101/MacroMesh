import { describe, expect, it } from 'vitest';

import { resolveMenuNutrition } from '@/lib/menu-scan/nutrition';
import { parseMenuModelOutput } from '@/lib/menu-scan/parse';

// Each case comes from a real menu photo in tests/fixtures/menu-photos.mjs.
const dish = (name: string, section: string | null, kcal = 500, macros = [30, 40, 24], portion: string | null = null, description: string | null = null) => ({
  name, description, section, estimate: { kcal, proteinG: macros[0], carbsG: macros[1], fatG: macros[2], portion }, confidence: 'medium',
});
const reply = (dishes: unknown[], restaurant: string | null = null) => JSON.stringify({ isMenu: true, restaurant, dishes });

describe('what real menu photos got wrong', () => {
  it('keeps the same name under two headings apart, and still drops true repeats', () => {
    const menu = parseMenuModelOutput(reply([
      dish('Fried', 'Plaice'), dish('Fried', 'Skate', 620), dish('Fried', 'Plaice'), dish('Lobster Salad', 'Cold Buffet'), dish('lobster salad', null),
    ]));
    expect(resolveMenuNutrition(menu).dishes.map((item) => item.reviewItem.food_name)).toEqual(['Fried (Plaice)', 'Fried (Skate)', 'Lobster Salad']);
  });

  it('keeps the same name at two sizes of meal under one heading', () => {
    const menu = parseMenuModelOutput(reply([
      dish('Pancakes (three)', 'Breakfast', 450, [8, 60, 15], null, 'with butter and syrup'),
      dish('Pancakes (three)', 'Breakfast', 600, [20, 70, 20], null, 'with butter, syrup and bacon'),
      dish('Pancakes (three)', 'Breakfast', 450, [8, 60, 15], null, 'with butter and syrup'),
    ]));
    expect(resolveMenuNutrition(menu).dishes.map((item) => [item.name, item.calories])).toEqual([['Pancakes (three)', 450], ['Pancakes (three)', 600]]);
  });

  it('keeps wines the name does not give away, but not a food with missing macros', () => {
    const names = resolveMenuNutrition(parseMenuModelOutput(reply([
      dish('Muscat Blanc', null, 140, [0, 5, 0], 'glass'), dish('ScissorTail', null, 140, [0, 5, 0], '1 glass'),
      dish('House Plate', null, 700, [0, 5, 0], 'one plate'),
    ]))).dishes.map((item) => item.name);
    expect(names).toEqual(['Muscat Blanc', 'ScissorTail']);
  });

  it('cuts a very long name between words', () => {
    const [long] = parseMenuModelOutput(reply([
      dish('Maine Fruit Wood Smoked Salmon with Caponata, Cracked Pepper – Dill Mascarpone and Crostini', 'Appetizers'),
    ])).dishes;
    expect(long.name).toBe('Maine Fruit Wood Smoked Salmon with Caponata, Cracked Pepper – Dill Mascarpone');
  });

  it('knows when there is probably more on the menu', () => {
    const full = reply(Array.from({ length: 12 }, (_, index) => dish(`Dish ${index}`, 'Mains')));
    expect(parseMenuModelOutput(full).more).toBe(false);
    expect(parseMenuModelOutput('```json\n' + full + '\n```').more).toBe(false);
    expect(parseMenuModelOutput(full.slice(0, full.indexOf('Dish 9'))).more).toBe(true);
    expect(parseMenuModelOutput(reply(Array.from({ length: 41 }, (_, index) => dish(`Dish ${index}`, 'Mains')))).more).toBe(true);
  });

  it('does not give a combo the calories of the sandwich alone', () => {
    const { dishes } = resolveMenuNutrition(parseMenuModelOutput(reply([
      dish('Filet-O-Fish', 'Burgers', 390), dish('Filet-O-Fish', 'Meal Combos', 900, [25, 110, 38]),
      dish('Big Mac', null, 1080, [28, 130, 45], null, 'with medium fries and a medium Coke'),
    ], "McDonald's")));
    expect(dishes.map((item) => [item.name, item.confidenceLabel])).toEqual([
      ['Filet-O-Fish', 'Verified'], ['Filet-O-Fish (Meal Combos)', 'Estimated'], ['Big Mac', 'Estimated'],
    ]);
    expect(dishes[2].calories).toBe(1080);
  });
});
