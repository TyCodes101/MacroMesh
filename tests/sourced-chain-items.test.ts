import { describe, expect, it } from 'vitest';

import { getTrustedCatalogEstimate } from '@/lib/ai/trusted';
import { findCatalogFoodMatch } from '@/lib/nutrition/catalog';

const rows = (text: string) => getTrustedCatalogEstimate(text, 'lunch')?.items.map(item => [item.catalog_food_id, item.quantity, item.calories]) ?? [];

describe('sourced chain menu items', () => {
  it('logs a whole menu item named with "and" or "with" as one row', () => {
    expect(rows('medium iced coffee with cream and sugar from dunkin')).toEqual([['dunkin_iced_coffee_cream_sugar_medium', 1, 190]]);
    expect(rows('a sausage egg and cheese on english muffin from dunkin')).toEqual([['dunkin_sausage_egg_cheese_english_muffin', 1, 560]]);
    expect(rows('2 boston kreme donuts from dunkin')).toEqual([['dunkin_boston_kreme_donut', 2, 540]]);
  });

  it('keeps the sub size the person said', () => {
    expect(rows('subway spicy italian footlong')).toEqual([['subway_spicy_italian_footlong', 1, 1320]]);
    expect(rows('subway tuna 6 inch')).toEqual([['subway_tuna_6in', 1, 560]]);
    // A fragment cannot pick the 6-inch row when the message says footlong.
    expect(rows('subway steak and cheese footlong').some(([id]) => id === 'subway_steak_philly_6in')).toBe(false);
  });

  it('does not give an unbranded food a chain row', () => {
    expect(findCatalogFoodMatch('glazed donut')).toBeNull();
    expect(findCatalogFoodMatch('cheesecake')).toBeNull();
    expect(findCatalogFoodMatch('tuna sub')).toBeNull();
  });

  it('does not swap a hot drink for the iced size asked', () => {
    expect(findCatalogFoodMatch('large iced coffee with cream and sugar', "Dunkin'")?.food.id).toBe('dunkin_iced_coffee_cream_sugar_large');
  });

  it('picks the Chick-fil-A row the person named, not the classic sandwich or another count', () => {
    expect(rows('a spicy deluxe from chick fil a')).toEqual([['chickfila_spicy_deluxe_sandwich', 1, 540]]);
    expect(rows('grilled chicken sandwich from chick-fil-a')).toEqual([['chickfila_grilled_chicken_sandwich', 1, 390]]);
    expect(rows('chick fil a sandwich')).toEqual([['chickfila_sandwich', 1, 420]]);
    expect(rows('12 ct grilled nuggets from chick fil a')).toEqual([['chickfila_grilled_nuggets_12', 1, 200]]);
    expect(rows('chick fil a 30 count nuggets')).toEqual([['chickfila_nuggets_30', 1, 950]]);
    expect(rows('large lemonade from chick fil a')).toEqual([['chickfila_lemonade_large', 1, 380]]);
    expect(rows('bowl of chicken noodle soup from chick fil a')).toEqual([['chickfila_chicken_noodle_soup_bowl', 1, 320]]);
  });

  it('logs Panda Express and Panera menu items with their counts', () => {
    expect(rows('3 egg rolls from panda express')).toEqual([['pandaexpress_chicken_egg_roll', 3, 600]]);
    expect(rows('panda express broccoli beef and fried rice')).toEqual([['pandaexpress_broccoli_beef', 1, 190], ['pandaexpress_fried_rice', 1, 610]]);
    expect(rows('a cup of tomato soup from panera')).toEqual([['panera_tomato_soup_cup', 1, 240]]);
  });

  it('does not let a brand or size word stand in for the food', () => {
    // "cream cheese" shares only "cheese" with Panera's mac and cheese.
    expect(rows('asiago bagel from panera with cream cheese').some(([id]) => id === 'panera_mac_cheese')).toBe(false);
    expect(findCatalogFoodMatch('large iced tea from chick fil a', 'Chick-fil-A')?.food.id).not.toBe('chickfila_waffle_fries_large');
  });
});

