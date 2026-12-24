import { describe, expect, it, vi } from 'vitest';

import type { MealAssistantItem, MealAssistantModelOutput } from '@/lib/ai/mealAssistantSchema';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { findMissingFoods } from '@/lib/ai/missingFoods';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import { createFoodPipelineTrace } from '@/lib/ai/foodPipelineTrace';
import { withPlausibleCount } from '@/lib/nutrition/countSanity';
import { foldDishFillings } from '@/lib/nutrition/dishFillings';
import { plainFoodName } from '@/lib/nutrition/plainFoodName';
import { computeServingScaleFactor } from '@/lib/nutrition/scaling';
import { correctMealSpelling } from '@/lib/nutrition/trust/mealSpelling';

import { buildQaContext, buildQaState } from './utils/assistantQaHarness';

vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));

// Each case is a message from the 1,000-message run that the real model read well and the app then got wrong.
const food = (name: string, quantity: number, unit: string, grams: number, calories: number, extra: Partial<MealAssistantItem> = {}): MealAssistantItem => ({
  name, brand: null, quantity, unit, modifiers: [], action: 'add', estimate: { grams, calories, protein: 5, carbs: Math.max(1, (calories - 47) / 4), fat: 3 }, ...extra,
});
type Turn = [message: string, items: MealAssistantItem[], over?: Partial<MealAssistantModelOutput>];

async function chat(...turns: Turn[]) {
  const classify = vi.fn();
  const trace = createFoodPipelineTrace();
  for (const [, items, over] of turns) {
    classify.mockImplementationOnce(async () => {
      trace.decisionPath = 'model';
      return {
        intent: 'new_food_item', action: 'add_food', assistant_reply: 'ok', items, corrections: [], contains_food_to_log: true, should_lookup_nutrition: true,
        should_save_meal: false, should_ask_clarification: false, clarification_question: null, confidence: 'high', ...over,
      };
    });
  }
  let state = buildQaState();
  let response;
  for (const [message] of turns) {
    response = await runMealAssistant({ message, state, context: buildQaContext() }, { classify, trace, generateAssistantReply: vi.fn(async () => null) });
    state = response.next_state;
  }
  return response!;
}
const names = (response: { meal: { items: { food_name: string }[] } }) => response.meal.items.map((item) => item.food_name.toLowerCase()).join(' | ');
const add = { intent: 'add_to_current_meal' as const };

describe('follow-ups change only what they name', () => {
  it('keeps eggs and toast when the butter is added', async () => {
    const result = await chat(
      ['eggs and toast', [food('scrambled eggs', 2, 'large', 100, 180), food('white toast', 2, 'slice', 50, 150)]],
      ['cooked in 1 tbsp butter', [food('butter', 1, 'tbsp', 14, 102)], add],
    );
    expect(names(result)).toMatch(/egg.*toast.*butter/);
    expect(result.assistant_reply).not.toMatch(/Added[^.]*egg/i);
  });

  it('removes chips the parser described with extra words', async () => {
    const result = await chat(
      ['turkey sandwich and chips', [food('turkey sandwich', 1, 'sandwich', 200, 350), food('potato chips', 1, 'oz', 28, 152)]],
      ['i didnt have the chips', [food('potato chips', 1, 'serving', 28, 152, { action: 'remove', modifiers: ['expected category snack'] })], { intent: 'remove_item', action: 'remove_item' }],
    );
    expect(names(result)).toMatch(/turkey/);
    expect(names(result)).not.toMatch(/chips/);
  });

  it('swaps only the rice when the parser restates the whole meal', async () => {
    const beans = food('black beans, cooked', 1, 'cup', 172, 227);
    const result = await chat(
      ['rice and beans', [food('white rice, cooked', 1, 'cup', 158, 205), beans]],
      ['change the rice to quinoa', [food('quinoa, cooked', 1, 'cup', 185, 222), beans], { intent: 'correction', action: 'update_item_name' }],
    );
    expect(result.meal.items).toHaveLength(2);
    expect(names(result)).toMatch(/quinoa/);
    expect(names(result)).not.toMatch(/rice/);
  });

  it('looks up a new measure instead of taking a quarter of the ounce', async () => {
    const result = await chat(
      ['almonds', [food('almonds', 1, 'oz', 28, 164)]],
      ['1/4 cup', [food('almonds', 0.25, 'cup', 35, 200)], { intent: 'correction', action: 'update_item_quantity' }],
    );
    expect(result.meal.items[0]!.calories).toBeGreaterThan(170);
  });

  it('reads "10 piece from mcdonalds" as the same nuggets', async () => {
    const result = await chat(
      ['chicken nuggets', [food('chicken nuggets', 6, 'piece', 96, 270)]],
      ['10 piece from mcdonalds', [food('chicken nuggets', 10, 'piece', 160, 410, { brand: "McDonald's" })], add],
    );
    expect(result.meal.items).toHaveLength(1);
    expect(result.meal.items[0]!.quantity).toBe(10);
  });

  it('sizes the fries and keeps the burger', async () => {
    const result = await chat(
      ['cheeseburger and fries', [food('cheeseburger', 1, 'burger', 150, 400), food('french fries', 1, 'serving', 117, 340)]],
      ['large fries', [food('french fries', 1, 'large', 154, 480)]],
    );
    expect(result.meal.items).toHaveLength(2);
    expect(names(result)).toMatch(/cheeseburger.*fries/);
  });

  it('still adds a second food when they say add', async () => {
    const result = await chat(['pizza', [food('cheese pizza', 1, 'slice', 107, 285)]], ['add 2 slices of pepperoni pizza', [food('pepperoni pizza', 2, 'slice', 220, 620)], add]);
    expect(result.meal.items).toHaveLength(2);
  });

  it('logs the oatmeal in "start over, i had oatmeal"', async () => {
    const result = await chat(['eggs', [food('scrambled eggs', 2, 'large', 100, 180)]], ['start over, i had oatmeal', [food('oatmeal', 1, 'cup', 234, 158)]]);
    expect(names(result)).toBe(names(result).match(/oatmeal[^|]*/)?.[0]);
  });

  it('puts the oat milk in the latte', async () => {
    const result = await chat(['latte', [food('latte', 1, 'cup', 240, 190)]], ['oat milk', [food('latte with oat milk', 1, 'cup', 240, 170)]]);
    expect(result.meal.items).toHaveLength(1);
    expect(names(result)).toMatch(/latte/);
  });
});

describe('one food stays one row', () => {
  it.each([
    ['spaghetti and meat sauce', 'spaghetti with meat sauce'],
    ['scone, blueberry', 'blueberry scone'],
    ['footlong steak and cheese', 'steak and cheese sandwich'],
  ])('%s', async (message, name) => {
    const result = await chat([message, [food(name, 1, 'serving', 250, 500)]]);
    expect(result.meal.items).toHaveLength(1);
  });

  const row = (food_name: string, calories: number, extra: Partial<ParsedFoodItem> = {}): ParsedFoodItem => ({
    food_name, quantity: 1, unit: 'serving', calories, protein: 5, carbs: 10, fat: 5, source_type: 'AI_ESTIMATE', confidence_label: 'Estimated', ...extra,
  } as ParsedFoodItem);

  it('reads a Chipotle burrito and its fillings from the menu once', () => {
    const [burrito, ...others] = foldDishFillings([
      row('Chipotle Burrito', 900), row('Chipotle chicken', 187), row('White rice', 205), row('Black beans', 114), row('Cheddar cheese', 110), row('Coke', 140),
    ], 'burrito from chipotle chicken white rice blk beans cheese and a coke');
    expect(burrito!.calories).toBe(950);
    expect(others.map((item) => item.food_name)).toEqual(['Coke']);
  });

  it('keeps sides ordered next to a burrito', () => {
    const rows = [row('Beef burrito', 500), row('Rice', 200), row('Refried beans', 180)];
    expect(foldDishFillings(rows, 'beef burrito and rice and beans')).toHaveLength(3);
    expect(foldDishFillings(rows, 'burrito with rice and beans')).toHaveLength(1);
  });

  it('leaves a bare tortilla estimate beside its fillings', () => {
    expect(foldDishFillings([row('Wrap', 180), row('Chicken', 165)], 'wrap with chicken')).toHaveLength(2);
  });
});

describe('amounts', () => {
  it('counts 2 items of a menu burger as 2 burgers', () => {
    const count = (requestedUnit: string, providerServingUnit: string) => computeServingScaleFactor({ requestedQuantity: 2, requestedUnit, providerServingQuantity: 1, providerServingUnit })?.scaleFactor ?? null;
    expect(count('item', 'burger')).toBe(2);
    expect(count('piece', 'sandwich')).toBeNull();
  });

  it("doesn't size Burger King chicken fries as burgers", () => {
    expect(withPlausibleCount(food('Chicken Fries', 9, 'piece', 135, 400, { brand: 'Burger King' })).estimate!.calories).toBe(400);
  });

  it('uses the calories they gave', async () => {
    const result = await chat(['500 calories of pizza', [food('pizza', 1, 'slice', 107, 285)]]);
    expect(result.meal.items.map((item) => item.calories)).toEqual([500]);
  });

  it.each(['shared a large fry w my gf', 'large fry split with my bf'])('counts half: %s', async (message) => {
    const result = await chat([message, [food('french fries', 1, 'large', 154, 480)]]);
    expect(result.meal.items[0]!.quantity).toBe(0.5);
    expect(result.meal.items[0]!.calories).toBeLessThan(300);
  });

  it("doesn't halve split pea soup", async () => {
    const soup = await chat(['split pea soup with a roll', [food('split pea soup', 1, 'cup', 245, 180), food('dinner roll', 1, 'roll', 30, 90)]]);
    expect(soup.meal.items[0]!.quantity).toBe(1);
  });

  it("doesn't take a bun off a patty", async () => {
    const result = await chat(['turkey burger no bun', [food('turkey burger', 1, 'patty', 85, 170, { modifiers: ['no bun'], estimate: { grams: 85, calories: 170, protein: 22, carbs: 0, fat: 9 } })]]);
    expect(result.meal.items[0]!.calories).toBeGreaterThan(130);
  });
});

describe('words', () => {
  it.each(['samoas 2', 'eggland hard boiled egg 1'])('leaves a real product name alone: %s', (message) => {
    expect(correctMealSpelling(message)).toBe(message);
  });

  it('keeps a plural plural', () => {
    expect(correctMealSpelling('200 g arpicots')).toBe('200 g apricots');
  });

  it('names a cooked fish and an order with a list readably', () => {
    expect(plainFoodName('Fish, fried')).toBe('Fried fish');
    expect(plainFoodName('Chipotle burrito with chicken, rice, cheese')).toBe('Chipotle burrito with chicken, rice, cheese');
  });

  it("doesn't look for food in a workout, a reset or fish and chips' chips", () => {
    expect(findMissingFoods('50 pushups and a banana', ['Banana'])).toEqual([]);
    expect(findMissingFoods('start over, i had oatmeal', ['Oatmeal'])).toEqual([]);
    expect(findMissingFoods('fish and chips', ['Fried fish', 'Fried potatoes'])).toEqual([]);
    expect(findMissingFoods('salad with lettuce tomato and 2 tbsp ranch', ['Lettuce', 'Tomato', 'Ranch dressing'])).toEqual([]);
  });
});

describe('what the AI adds that nobody said', () => {
  it('counts plain ground turkey as cooked when the AI names the raw row', async () => {
    const plain = await chat(['4 oz ground turkey', [food('ground turkey, raw', 4, 'oz', 113, 170)]]);
    expect(plain.meal.items[0]!.food_name).not.toMatch(/raw/i);
    const raw = await chat(['4 oz raw ground turkey', [food('ground turkey, raw', 4, 'oz', 113, 170)]]);
    expect(raw.meal.items[0]!.food_name).toMatch(/raw/i);
  });

  it('keeps the calories typed after the food', async () => {
    const { meal } = await chat(['costco muffin 690', [food('muffin', 1, 'muffin', 170, 690, { brand: 'Costco' })]]);
    expect(meal.items).toHaveLength(1);
    expect(meal.items[0]).toMatchObject({ calories: 690 });
    expect(meal.items[0]!.notes).toContain('690 calories you gave');
  });
});
