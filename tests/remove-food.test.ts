import { describe, expect, it } from 'vitest';

import { askedPhrase } from '@/lib/ai/foodChoice';
import { findMissingFoods } from '@/lib/ai/missingFoods';
import { resolveRemoval } from '@/lib/ai/removeFood';
import { findCatalogFoodMatch } from '@/lib/nutrition/catalog';

const left = (message: string, names: string[]) => {
  const result = resolveRemoval(message, names.map((food_name) => ({ food_name, quantity: 1 })));
  return result?.kind === 'remove' ? names.filter((_, index) => !result.indexes.includes(index)) : result?.kind ?? null;
};

describe('removing a food takes out only the food that was named', () => {
  it.each([
    ['remove the fried chicken', ['Fried rice', 'Fried chicken'], ['Fried rice']],
    ['remove the chicken', ['Chicken', 'Chicken noodle soup'], ['Chicken noodle soup']],
    ['remove the chicken', ['Chicken, broilers or fryers, breast', 'White rice'], ['White rice']],
    ['remove the rice and beans', ['White rice', 'Black beans', 'Salsa'], ['Salsa']],
    ['delete the fries, the coke', ['Burger', 'Fries', 'Coke Zero'], ['Burger']],
    ['remove the mac and cheese', ['Mac and cheese', 'Cheddar cheese'], ['Cheddar cheese']],
    ['remove fries from my order', ['Burger', 'Fries'], ['Burger']],
    ['take the fries off', ['Burger', 'Fries'], ['Burger']],
    ['take out the burger please', ['Burger', 'Fries'], ['Fries']],
    ['actually, get rid of the french fries', ['Burger', 'Fries'], ['Burger']],
    ['remove the eggs', ['Large egg', 'Toast'], ['Toast']],
  ])('%s from %j', (message, names, expected) => expect(left(message, names)).toEqual(expected));

  it.each([
    ['remove the avocado', ['Toast', 'Large egg']],
    ['delete the bacon', ['Toast', 'Large egg']],
    ['remove the pickles from my burger', ['Burger', 'Fries']],
    ['take the cheese off my burger', ['Burger', 'Fries']],
    ['remove the mayo', ['Turkey sandwich with mayo', 'Fries']],
    ['remove the chicken', ['Chicken breast', 'Chicken wings']],
    ['remove the cheese', ['Grilled cheese sandwich', 'Apple']],
    ['remove the rice and bacon', ['White rice', 'Salsa']],
  ])('%s from %j changes nothing and says why', (message, names) => expect(left(message, names)).toBe('reply'));

  it.each(['remove all', 'delete the meal', 'remove all of it'])('%s is left to the handler that clears the card', (message) => expect(left(message, ['Burger', 'Fries'])).toBeNull());

  it('never subtracts a count from a weight', () => {
    expect(resolveRemoval('remove one egg', [{ food_name: 'Egg', quantity: 100, unit: 'g' }])).toMatchObject({ kind: 'reply', reply: expect.stringContaining('100 g') });
  });

  it('takes one away from a counted food', () => {
    expect(resolveRemoval('remove one egg', [{ food_name: 'Large egg', quantity: 3 }])).toEqual({ kind: 'reduce', index: 0, quantity: 2 });
    expect(resolveRemoval('remove one egg', [{ food_name: 'Large egg', quantity: 1 }])).toEqual({ kind: 'remove', indexes: [0] });
  });

  it('leaves other edits to the general editor', () => {
    for (const message of ['remove it', 'remove the eggs and add a bagel', 'remove everything', 'no rice', 'remove half the fries', 'remove my drink']) {
      expect(resolveRemoval(message, [{ food_name: 'Large egg' }, { food_name: 'Fries' }])).toBeNull();
    }
  });
});

describe('two foods that share a word', () => {
  it('reports the one that was not logged', () => {
    expect(findMissingFoods('chicken breast and chicken wings', ['Grilled chicken breast'])).toEqual(['chicken wings']);
    expect(findMissingFoods('chicken breast and chicken wings', ['Chicken breast', 'Chicken wings'])).toEqual([]);
  });
});

describe('a plain soda is not the diet one', () => {
  it('needs the person to say diet or zero', () => {
    expect(findCatalogFoodMatch('coke', 'Coca-Cola')?.food.id).not.toBe('coke_zero_can');
    expect(findCatalogFoodMatch('dr pepper', 'Dr Pepper')?.food.canonicalName).not.toBe('Dr Pepper Zero');
    expect(findCatalogFoodMatch('coke zero', 'Coca-Cola')?.food.id).toBe('coke_zero_can');
    expect(findCatalogFoodMatch('diet coke', 'Coca-Cola')?.food.id).toBe('diet_coke_can');
  });

  it('asks about the food, not the command around it', () => {
    expect(askedPhrase({ food_name: 'Coke' } as never, 'add a coke', 1)).toBe('coke');
  });
});
