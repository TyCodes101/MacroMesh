import { describe, expect, it } from 'vitest';
import { findMissingFoods } from '@/lib/ai/missingFoods';
import { dropCombinationCountedTwice } from '@/lib/nutrition/knownFoodFallback';

describe('two plain foods with no amount', () => {
  it('names the food no row covers', () => {
    expect(findMissingFoods('salad with chicken', ['Chicken'])).toEqual(['salad']);
    expect(findMissingFoods('celery and peanut butter', ['Peanut butter'])).toEqual(['celery']);
    expect(findMissingFoods('carrots and hummus', ['Hummus'])).toEqual(['carrots']);
  });
  it('keeps one-food phrases and toppings whole', () => {
    expect(findMissingFoods('cookies and cream ice cream', ['Cookies And Cream Ice Cream'])).toEqual([]);
    expect(findMissingFoods('mac and cheese', ['Mac And Cheese'])).toEqual([]);
    expect(findMissingFoods('pizza with pepperoni', ['Pizza'])).toEqual([]);
    expect(findMissingFoods('chicken with a little sauce', ['Chicken'])).toEqual([]);
  });
});

describe('a combination row next to its own parts', () => {
  const names = (items: { food_name: string }[]) => items.map((item) => item.food_name);
  it('keeps "Buttered toast" and drops its own butter and toast rows', () => {
    expect(names(dropCombinationCountedTwice([{ food_name: 'butter' }, { food_name: 'toast' }, { food_name: 'Buttered toast' }]))).toEqual(['Buttered toast']);
  });
  it('keeps a combination with only one part beside it', () => {
    const items = [{ food_name: 'Buttered toast' }, { food_name: 'Coffee' }];
    expect(names(dropCombinationCountedTwice(items))).toEqual(names(items));
    const pb = [{ food_name: 'Peanut butter' }, { food_name: 'toast' }];
    expect(names(dropCombinationCountedTwice(pb))).toEqual(names(pb));
  });
});
