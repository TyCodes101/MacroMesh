import { describe, expect, it } from 'vitest';
import { plainFoodName, plainNamesInResponse } from '@/lib/nutrition/plainFoodName';
import type { MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';

// Live 2026-12-21: replies read "2 large Egg, Whole, Cooked, Scrambled, 28g Toast, Whole Wheat and 14g Butter".
describe('database-style names read as people say them', () => {
  it.each([
    ['Egg, Whole, Cooked, Scrambled', 'Scrambled egg'],
    ['Toast, Whole Wheat', 'Whole wheat toast'],
    ['Chicken, Thigh, Baked, Skin Not Eaten', 'Baked chicken thigh, skin not eaten'],
    ['Milk, reduced fat (2%)', '2% milk'],
    ['Milk, Skim, Fluid', 'Skim milk'],
    ['Yogurt, Greek, nonfat milk, plain', 'Plain nonfat Greek yogurt'],
    ['Fish, salmon, baked or broiled', 'Salmon, baked or broiled'],
    ['Beef, steak, sirloin', 'Beef sirloin steak'],
    ['Pasta, Cooked, Penne', 'Cooked penne pasta'],
    ['Rice, brown, cooked', 'Cooked brown rice'],
    ['Orange juice, 100%, NFS', '100% orange juice'],
    ['Tuna, Canned In Water, Drained Solids', 'Tuna, canned in water'],
    ['Salmon, Fillet, Pan Seared', 'Pan seared salmon fillet'],
    ['Egg, Fried, Whole', 'Fried egg'],
    ['Cheese, swiss', 'Swiss cheese'],
    ['Cheese, Mexican, blend, reduced fat', 'Reduced fat Mexican blend cheese'],
    ['Rice, white, cooked 🍚', 'Cooked white rice'],
  ])('%s', (name, plain) => expect(plainFoodName(name)).toBe(plain));

  it('leaves brand names and names without commas alone', () => {
    expect(plainFoodName("Lay's Potato Chips, Baked Lays")).toBe("Lay's Potato Chips, Baked Lays");
    expect(plainFoodName('Chili with beans')).toBe('Chili with beans');
    expect(plainFoodName('Cheeseburger (McDonalds), single')).toBe('Cheeseburger (McDonalds), single');
  });

  it('renames every copy and the reply, but not branded or catalog rows', () => {
    const egg = { food_name: 'Egg, Whole, Cooked, Scrambled', source_type: 'GENERIC_REFERENCE', calories: 182 };
    const chain = { food_name: 'Burger, Double', source_type: 'OFFICIAL_RESTAURANT', calories: 600 };
    const response = {
      assistant_reply: 'Ready to review 2 large Egg, Whole, Cooked, Scrambled and Burger, Double.',
      meal: { items: [egg, chain] },
      next_state: { currentMealItems: [egg, chain], lastAssistantReply: 'Ready to review 2 large Egg, Whole, Cooked, Scrambled and Burger, Double.' },
    } as unknown as MealAssistantResponse;
    const plain = plainNamesInResponse(response);
    expect(plain.assistant_reply).toBe('Ready to review 2 large scrambled egg and Burger, Double.');
    expect(plain.meal.items.map((item) => item.food_name)).toEqual(['Scrambled egg', 'Burger, Double']);
    expect(plain.next_state.currentMealItems[0]!.food_name).toBe('Scrambled egg');
    expect(plain.next_state.lastAssistantReply).toBe(plain.assistant_reply);
  });
});
