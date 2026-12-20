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
});
