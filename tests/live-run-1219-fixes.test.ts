import { describe, expect, it } from 'vitest';
import { dropItemsInsideChipotleBuild } from '@/lib/nutrition/knownFoodFallback';
import { finalizeFoodItem } from '@/lib/nutrition/trust/finalize';
import { normalizeKnownFoodTypos } from '@/lib/nutrition/trust/foodVocabulary';

type Item = Parameters<typeof finalizeFoodItem>[0];

const names = (items: { food_name: string }[]) => items.map((item) => item.food_name);

describe('Chipotle build absorbs the toppings the person listed', () => {
  it('drops lookup rows for listed toppings next to a burrito bowl row (live run 2026-12-19)', () => {
    const message = 'chipotle burrito bowl with chicken white rice black beans cheese and mild salsa';
    const items = [
      { food_name: 'Chipotle Burrito Bowl With Chicken' },
      { food_name: 'Chipotle Rice, White, Cooked' },
      { food_name: 'Chipotle Beans, Black, Cooked, Boiled, Without Salt' },
      { food_name: 'Target Stores CHIPOTLE CHEDDAR CHEESE, CHIPOTLE CHEDDAR' },
      { food_name: 'Dillman Farm Inc. MILD SMOKY CHIPOTLE SALSA, MILD SMOKY CHIPOTLE' },
    ];
    expect(names(dropItemsInsideChipotleBuild(items, message))).toEqual(['Chipotle Burrito Bowl With Chicken']);
  });

  it('keeps chips and a drink, and a separate side', () => {
    const message = 'chipotle bowl with chicken rice and guac, chips and guac, a lemonade, plus a side of chicken';
    const items = [
      { food_name: 'Chipotle bowl with chicken, rice, guacamole' },
      { food_name: 'Chipotle Chips and Guacamole' },
      { food_name: 'Chipotle Lemonade' },
      { food_name: 'Chipotle Chicken' },
    ];
    expect(names(dropItemsInsideChipotleBuild(items, message))).toEqual(names(items));
  });

  it('keeps a topping the person did not list for the build', () => {
    const message = 'chipotle burrito bowl with chicken and rice, and a side of queso';
    const items = [{ food_name: 'Chipotle Burrito Bowl With Chicken' }, { food_name: 'Chipotle Queso Blanco' }];
    expect(names(dropItemsInsideChipotleBuild(items, message))).toEqual(names(items));
  });
});

describe('a counted food logged by the spoonful', () => {
  const item = (food_name: string, unit: string) => ({
    food_name, unit, quantity: 2, calories: 104, protein: 1, carbs: 27, fat: 0,
    confidence_label: 'Estimated' as const, source_type: 'AI_ESTIMATE' as const, match_type: 'ai_estimate', review_status: 'optional' as const, notes: '',
  });
  const message = '3 pancakes with syrup and 2 strips of bacon';
  it('flags pancakes logged as 2 tbsp (live run 2026-12-19)', () => {
    expect(finalizeFoodItem(item('Pancakes With Syrup', 'tbsp') as unknown as Item, 'pancakes with syrup', message).confidence_label).toBe('Needs Review');
  });
  it('leaves syrup by the tablespoon and spoon amounts the person typed alone', () => {
    expect(finalizeFoodItem(item('Maple Syrup', 'tbsp') as unknown as Item, 'syrup', message).confidence_label).toBe('Estimated');
    expect(finalizeFoodItem(item('Peanut Butter', 'tbsp') as unknown as Item, '2 tbsp peanut butter', '2 tbsp peanut butter and 2 bananas').confidence_label).toBe('Estimated');
  });
});

describe('spelling the live run turned up', () => {
  it('reads chik fil a and strips of bacon', () => {
    expect(normalizeKnownFoodTypos('chik fil a sandwhich')).toBe('chick fil a sandwich');
    expect(normalizeKnownFoodTypos('eggs and 2 strips of bacon')).toBe('eggs and 2 slices of bacon');
    expect(normalizeKnownFoodTypos('a strip of turkey bacon')).toBe('a slice of turkey bacon');
    expect(normalizeKnownFoodTypos('chicken strips')).toBe('chicken strips');
  });
});
