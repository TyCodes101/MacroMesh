import { describe, expect, it } from 'vitest';
import { dietConflict } from '@/lib/nutrition/dietWords';
import { checkIdentity } from '@/lib/nutrition/trust/identityGate';
import { readSpokenMeal } from '@/lib/nutrition/spokenMeal';
import { saysAnotherDish, unheardOfDish } from '@/lib/nutrition/unknownFood';

describe('diet words', () => {
  it.each([
    ['vegan mozzarella', 'Cheese, mozzarella'], ['plant based sausage', 'Pork sausage'], ['vegetarian lasagna', 'Lasagna with meat'], ['gluten free bagel', 'Bagel, plain'],
    ['dairy-free yogurt', 'Yogurt, plain, whole milk'], ['sugar free syrup', 'Syrup, maple'], ['keto bread', 'Bread, wheat'], ['cauliflower crust pizza', 'Pizza, cheese'],
  ])('"%s" is not %s', (said, record) => {
    expect(dietConflict(said, record)).toBe(true);
    expect(checkIdentity({ query: said, recordName: record }).verdict).toBe('conflict');
  });

  it.each([
    ['vegan yogurt', 'Yogurt, almond milk'], ['vegetarian chili', 'Chili with beans, without meat'], ['gluten free bread', 'Bread, gluten free'], ['gluten free rice', 'Rice, white, cooked'],
    ['dairy free milk', 'Soy milk'], ['sugar free gum', 'Chewing gum, sugar free'], ['keto avocado', 'Avocado, raw'], ['a vegan burger and milk', 'Milk, whole'],
  ])('"%s" can be %s', (said, record) => expect(dietConflict(said, record)).toBe(false));
});

describe('dishes nobody has a record for', () => {
  const guess = (food_name: string) => ({ food_name, source_type: 'AI_ESTIMATE' });
  it.each([['Butter', 'butter chicken'], ['Chicken', 'chicken mandazi'], ['Rice', 'zerda rice']])('%s is not "%s"', (name, said) => expect(saysAnotherDish(guess(name), said)).toBe(true));
  it.each([['Chicken', 'chicken thighs'], ['Butter', 'butter on toast'], ['Pizza', 'leftover pizza'], ['Pizza', 'little ceasers pizza']])('%s still answers for "%s"', (name, said) => expect(saysAnotherDish(guess(name), said)).toBe(false));
  it('keeps an unknown dish apart from a known food', () => {
    expect(unheardOfDish('beef rendangi')).toBe(true);
    expect(unheardOfDish('beef stew')).toBe(false);
  });
});

describe('amounts people give in diets', () => {
  it.each([
    ['180 g of brown rice, cooked weight', /rice/i, 200, 250],
    ['1 bowl of lentil soup, 2 cups', /lentil/i, 250, 420],
    ['10 oz raw chicken breast', /chicken/i, 330, 350],
    ['6 oz sirloin', /sirloin/i, 280, 480],
    ['12 macadamia nuts', /macadamia/i, 200, 230],
    ['a whole avocado', /avocado/i, 230, 250],
  ])('%s', (message, name, low, high) => {
    const items = readSpokenMeal(message)!;
    expect(items).toHaveLength(1);
    expect(items[0]!.food_name).toMatch(name);
    expect(items[0]!.calories).toBeGreaterThanOrEqual(low);
    expect(items[0]!.calories).toBeLessThanOrEqual(high);
  });
});
