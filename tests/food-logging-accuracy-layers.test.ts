import { describe, expect, it, vi } from 'vitest';

import type { MealAssistantItem, MealAssistantModelOutput } from '@/lib/ai/mealAssistantSchema';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { splitHomemadeDish } from '@/lib/nutrition/homemadeDishes';
import {
  buildLearnedFoodItem,
  isMeaningfulFoodCorrection,
  learnedFoodMatchKey,
  learnedFoodsFromMealEdit,
  type LearnedFood,
} from '@/lib/nutrition/learnedFoods';
import { applyStandardPortion } from '@/lib/nutrition/standardPortions';
import { findMissingNamedToppings, standardizeNamedToppingPortions } from '@/lib/nutrition/namedToppings';
import { mergeSplitPizzaToppings } from '@/lib/nutrition/pizzaToppings';

import { buildQaContext, buildQaMealResponse, buildQaState, createQaItem } from './utils/assistantQaHarness';

type Estimate = NonNullable<MealAssistantItem['estimate']>;

function decisionFor(items: MealAssistantItem[]): MealAssistantModelOutput {
  return {
    intent: 'new_food_item',
    action: 'add_food',
    assistant_reply: 'Got it.',
    items,
    corrections: [],
    contains_food_to_log: true,
    should_lookup_nutrition: true,
    should_save_meal: false,
    should_ask_clarification: false,
    clarification_question: null,
    confidence: 'high',
  };
}

function item(name: string, quantity: number, unit: string | null, estimate: Estimate | null, brand: string | null = null, modifiers: string[] = []): MealAssistantItem {
  return { name, brand, quantity, unit, modifiers, action: 'add', estimate };
}

function logged(name: string, quantity: number, unit: string, calories: number, macros: Partial<ParsedFoodItem> = {}): ParsedFoodItem {
  return createQaItem({ food_name: name, quantity, unit, calories, protein: 5, carbs: 30, fat: 5, ...macros });
}

async function logWith(
  message: string,
  items: MealAssistantItem[],
  options: { learnedFoods?: LearnedFood[]; records?: Record<string, ParsedFoodItem> } = {},
) {
  const lookups: MealAssistantItem[] = [];
  const response = await runMealAssistant({
    message,
    state: buildQaState(),
    context: buildQaContext(),
  }, {
    classify: vi.fn(async () => decisionFor(items)),
    resolveItemNutrition: vi.fn(async ({ item: lookup }) => {
      lookups.push(lookup);
      const record = options.records?.[lookup.name];
      return record ? buildQaMealResponse([record]) : null;
    }),
    generateAssistantReply: vi.fn(async () => null),
    learnedFoods: options.learnedFoods,
  });
  return { items: response.meal.items, lookups, reply: response.assistant_reply };
}

const usualSmoothie: LearnedFood = {
  matchKey: 'smoothie',
  foodName: 'Green protein smoothie',
  quantity: 1,
  unit: 'serving',
  calories: 380,
  protein: 32,
  carbs: 45,
  fat: 8,
  fiber: 6,
  sugar: 28,
  sodium: 180,
};

describe('learning from corrections', () => {
  it('remembers a food under a name without possessives or plurals', () => {
    expect(learnedFoodMatchKey('My usual smoothie')).toBe('smoothie');
    expect(learnedFoodMatchKey("Tyler's morning smoothies")).toBe('tyler smoothie');
    expect(learnedFoodMatchKey('Protein Shake')).toBe('protein shake');
    expect(learnedFoodMatchKey('the usual')).toBe('');
  });

  it('treats a calorie or identity change as a correction, and a portion change as a one-off', () => {
    const before = logged('Smoothie', 1, 'serving', 250);
    expect(isMeaningfulFoodCorrection(before, logged('Smoothie', 1, 'serving', 380))).toBe(true);
    expect(isMeaningfulFoodCorrection(before, logged('Green smoothie', 1, 'serving', 250))).toBe(true);
    expect(isMeaningfulFoodCorrection(before, logged('Smoothie', 2, 'serving', 500))).toBe(false);
    expect(isMeaningfulFoodCorrection(before, logged('Smoothie', 1, 'serving', 255))).toBe(false);
    expect(isMeaningfulFoodCorrection(before, logged('Smoothie', 1, 'serving', 250, { protein: 25 }))).toBe(true);
  });

  it('builds what to remember from a meal edit, under the old and new names', () => {
    const before = [logged('Smoothie', 1, 'serving', 250), logged('Toast', 1, 'slice', 80)];
    const after = [logged('Green protein smoothie', 1, 'serving', 380), logged('Toast', 2, 'slice', 160)];
    const learned = learnedFoodsFromMealEdit(before, after);
    expect(learned.map((food) => food.matchKey).sort()).toEqual(['green protein smoothie', 'smoothie']);
    expect(learned.every((food) => food.calories === 380)).toBe(true);
  });

  it('pairs edited items by name when the item count changes', () => {
    const before = [logged('Coffee', 1, 'cup', 5), logged('Bagel', 1, 'bagel', 280)];
    const after = [logged('Bagel', 1, 'bagel', 360)];
    expect(learnedFoodsFromMealEdit(before, after).map((food) => food.matchKey)).toEqual(['bagel']);
  });

  it('scales the remembered food to the amount named, and skips amounts it cannot compare', () => {
    const two = buildLearnedFoodItem({ name: 'smoothies', brand: null, quantity: 2, unit: null }, [usualSmoothie]);
    expect(two?.calories).toBe(760);
    expect(buildLearnedFoodItem({ name: 'smoothie', brand: null, quantity: 16, unit: 'oz' }, [usualSmoothie])).toBeNull();
    expect(buildLearnedFoodItem({ name: 'smoothie', brand: 'Jamba', quantity: 1, unit: null }, [usualSmoothie])).toBeNull();
  });

  it('logs "my usual smoothie" from the saved correction without a database lookup', async () => {
    const result = await logWith('my usual smoothie', [
      item('usual smoothie', 1, null, { grams: 450, calories: 260, protein: 6, carbs: 55, fat: 3 }),
    ], { learnedFoods: [usualSmoothie] });

    expect(result.items).toHaveLength(1);
    expect(result.items[0]).toMatchObject({ food_name: 'Green protein smoothie', calories: 380, protein: 32, source_name: 'Your saved version' });
    expect(result.lookups).toHaveLength(0);
  });
});

describe('homemade dishes split into ingredients', () => {
  it('splits a smoothie into its named ingredients with typical amounts', () => {
    const message = 'banana strawberry smoothie made with almond milk';
    const split = splitHomemadeDish(item('banana strawberry smoothie', 1, null, null, null, ['made with almond milk']), message);
    expect(split?.items.map((part) => part.name)).toEqual(['banana', 'strawberries', 'unsweetened almond milk']);
    const total = split!.items.reduce((sum, part) => sum + (part.estimate?.calories ?? 0), 0);
    expect(total).toBeGreaterThan(150);
    expect(total).toBeLessThan(260);
  });

  it('uses the amounts the person names', () => {
    const message = 'smoothie with 2 bananas, a scoop of protein and 1/2 cup oat milk';
    const split = splitHomemadeDish(item('smoothie', 1, null, null), message);
    const byName = Object.fromEntries(split!.items.map((part) => [part.name, part]));
    expect(byName.banana.quantity).toBe(2);
    expect(byName['whey protein powder'].quantity).toBe(1);
    expect(byName['oat milk'].quantity).toBe(0.5);
    expect(byName['oat milk'].estimate?.calories).toBe(60);
  });

  it('splits a stir-fry and leaves foods logged separately alone', () => {
    const message = 'chicken and broccoli stir fry over rice, and a coke';
    const coke = item('coke', 1, 'can', null);
    const split = splitHomemadeDish(item('chicken broccoli stir fry', 1, null, null, null, ['over rice']), message, [coke]);
    expect(split?.items.map((part) => part.name)).toEqual(['chicken breast, cooked', 'broccoli, cooked', 'white rice, cooked']);
  });

  it('keeps store-bought, branded and one-ingredient dishes as one item', () => {
    expect(splitHomemadeDish(item('strawberry banana smoothie', 1, null, null, 'Jamba'), 'jamba strawberry banana smoothie')).toBeNull();
    expect(splitHomemadeDish(item('smoothie king smoothie', 1, null, null), 'smoothie king banana strawberry smoothie')).toBeNull();
    expect(splitHomemadeDish(item('chicken stir fry', 1, null, null), 'chicken stir fry')).toBeNull();
    expect(splitHomemadeDish(item('strawberry banana shake', 1, null, null), 'strawberry banana shake')).toBeNull();
    expect(splitHomemadeDish(item('protein shake', 1, null, null), 'protein shake with banana and peanut butter')?.items).toHaveLength(3);
  });

  it('logs each smoothie ingredient through the lookup', async () => {
    const result = await logWith('banana strawberry smoothie made with almond milk', [
      item('banana strawberry smoothie', 1, null, { grams: 480, calories: 260, protein: 3, carbs: 55, fat: 3 }, null, ['made with almond milk']),
    ], {
      records: {
        banana: logged('Bananas, raw', 1, 'medium', 105, { protein: 1.3, carbs: 27, fat: 0.4, source_name: 'USDA FoodData Central' }),
      },
    });

    expect(result.lookups.map((lookup) => lookup.name)).toEqual(['banana', 'strawberries', 'unsweetened almond milk']);
    expect(result.items).toHaveLength(3);
    const almondMilk = result.items.find((logged) => /almond milk/i.test(logged.food_name));
    expect(almondMilk?.calories).toBeGreaterThan(25);
    expect(almondMilk?.calories).toBeLessThan(60);
    expect(result.items.every((logged) => logged.notes?.includes('homemade smoothie'))).toBe(true);
  });
});

describe('standard portions', () => {
  it('counts wings by the piece at a fixed size', () => {
    const result = applyStandardPortion(item('buffalo wings', 10, null, { grams: 300, calories: 700, protein: 60, carbs: 5, fat: 45 }));
    expect(result?.item.estimate?.calories).toBe(950);
    expect(result?.item.unit).toBe('wings');
    expect(applyStandardPortion(item('wings', 1, 'order', null))?.item.quantity).toBe(10);
    expect(applyStandardPortion(item('boneless wings', 6, null, null))?.item.estimate?.calories).toBe(450);
  });

  it('gives theater popcorn a calorie size from the size named', () => {
    expect(applyStandardPortion(item('movie theater popcorn', 1, 'medium', null))?.item.estimate?.calories).toBe(750);
    expect(applyStandardPortion(item('popcorn', 1, null, null, null, ['size: large', 'movie theater']))?.item.estimate?.calories).toBe(1100);
    expect(applyStandardPortion(item('popcorn', 1, 'small bag', null))?.item.estimate?.calories).toBe(150);
  });

  it('leaves brands, weights and unsized foods to the normal lookup', () => {
    expect(applyStandardPortion(item('fries', 1, 'medium', null, "McDonald's"))).toBeNull();
    expect(applyStandardPortion(item('fries', 1, null, null))).toBeNull();
    expect(applyStandardPortion(item('popcorn', 50, 'g', null))).toBeNull();
    expect(applyStandardPortion(item('diet coke', 1, 'large', null))).toBeNull();
    expect(applyStandardPortion(item('chicken wings', 300, 'g', null))).toBeNull();
    expect(applyStandardPortion(item('cauliflower wings', 6, null, null))).toBeNull();
  });

  it('logs the same wing calories every time, whatever the parser guessed', async () => {
    const low = await logWith('10 buffalo wings', [item('buffalo wings', 10, null, { grams: 250, calories: 610, protein: 55, carbs: 2, fat: 40 })]);
    const high = await logWith('10 buffalo wings', [item('buffalo wings', 10, 'wings', { grams: 450, calories: 1240, protein: 90, carbs: 8, fat: 90 })]);
    expect(low.items[0].calories).toBe(950);
    expect(high.items[0].calories).toBe(950);
    expect(low.items[0].notes).toMatch(/Standard portion: 10 wings/);
  });
});

describe('named toppings', () => {
  it('adds syrup the parser folded into the pancakes', async () => {
    const result = await logWith('3 pancakes with syrup and 2 strips of bacon', [
      item('pancakes', 3, 'pancake', { grams: 228, calories: 520, protein: 14, carbs: 66, fat: 21 }),
      item('bacon', 2, 'strip', { grams: 16, calories: 87, protein: 6, carbs: 0, fat: 7 }),
    ]);
    const syrup = result.items.find((logged) => /syrup/i.test(logged.food_name));
    // USDA FNDDS pancake syrup, 2 tbsp (40 g at 265 kcal/100 g), not the parser's own figure.
    expect(syrup?.calories).toBe(106);
    expect(syrup?.notes).toMatch(/USDA FoodData Central FDC/);
    expect(result.items).toHaveLength(3);
  });

  it('does not add a topping that is already logged, negated, or a different spread', () => {
    expect(findMissingNamedToppings('pancakes with syrup', [item('pancakes with syrup', 3, null, null)])).toHaveLength(0);
    expect(findMissingNamedToppings('toast with no butter', [item('toast', 1, 'slice', null)])).toHaveLength(0);
    expect(findMissingNamedToppings('toast with peanut butter', [item('toast', 1, 'slice', null)])).toHaveLength(0);
    expect(findMissingNamedToppings('a dinner roll with butter', [item('dinner roll', 1, null, null)]).map((added) => added.name)).toEqual(['butter']);
  });

  it('gives syrup named without an amount the normal amount, whatever the parser guessed', () => {
    const guessed = item('syrup', 90, 'g', { grams: 90, calories: 239, protein: 0, carbs: 60, fat: 0 });
    const [syrup] = standardizeNamedToppingPortions('3 pancakes with syrup', [guessed]);
    expect(syrup.quantity).toBe(2);
    expect(syrup.unit).toBe('tbsp');
    expect(syrup.estimate?.calories).toBe(104);
    // An amount the person gave, or "extra", keeps the parser's reading.
    expect(standardizeNamedToppingPortions('3 pancakes with extra syrup', [guessed])[0]).toBe(guessed);
    expect(standardizeNamedToppingPortions('pancakes and 90 g of syrup', [guessed])[0]).toBe(guessed);
  });
});

describe('one pizza with several toppings', () => {
  const dominos = "Domino's";
  const split = [
    item('pepperoni pizza', 3, 'slice', { grams: 330, calories: 900, protein: 36, carbs: 102, fat: 39 }, dominos),
    item('green pepper pizza', 3, 'slice', { grams: 330, calories: 900, protein: 33, carbs: 105, fat: 36 }, dominos),
    item('sausage pizza', 3, 'slice', { grams: 360, calories: 1170, protein: 48, carbs: 105, fat: 57 }, dominos),
  ];

  it('logs 3 slices of one topped pizza, not 3 slices of each topping', async () => {
    const result = await logWith("3 slices of Domino's pizza with pepperoni, green peppers and sausage", split);
    expect(result.items).toHaveLength(1);
    const [pizza] = result.items;
    expect(pizza.food_name).toMatch(/pepperoni/i);
    expect(pizza.food_name).toMatch(/green pepper/i);
    expect(pizza.food_name).toMatch(/sausage/i);
    expect(pizza.food_name).toMatch(/domino/i);
    expect(pizza.quantity).toBe(3);
    expect(pizza.unit).toMatch(/slice/);
    // Medium Hand Tossed topped base plus the three guide portions.
    expect(pizza.calories).toBe(780);
    expect(pizza.notes).toMatch(/medium hand tossed/i);
    // Not presented as the pepperoni-only official slice.
    expect(['Verified', 'Matched']).not.toContain(pizza.confidence_label);
  });

  it('merges the same way when the toppings come before the word pizza', () => {
    const merged = mergeSplitPizzaToppings("2 slices of pepperoni and mushroom Domino's pizza", [
      item('pepperoni pizza', 2, 'slices', { grams: 220, calories: 600, protein: 24, carbs: 68, fat: 26 }, dominos),
      item('mushroom pizza', 2, 'slice', { grams: 220, calories: 560, protein: 22, carbs: 68, fat: 22 }, dominos),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].name).toBe('pizza with pepperoni and mushroom');
    expect(merged[0].estimate?.calories).toBe(600);
  });

  it('keeps pizzas apart when the person asked for separate pizzas or other foods', () => {
    expect(mergeSplitPizzaToppings("3 slices each of Domino's pepperoni and sausage pizza", split.slice(0, 2))).toHaveLength(2);
    expect(mergeSplitPizzaToppings('a slice of pepperoni pizza and a slice of sausage pizza', [
      item('pepperoni pizza', 1, 'slice', null),
      item('sausage pizza', 1, 'slice', null),
    ])).toHaveLength(2);
    expect(mergeSplitPizzaToppings('2 slices of pepperoni pizza with a side of wings', [
      item('pepperoni pizza', 2, 'slice', null),
      item('wings', 6, 'wing', null),
    ])).toHaveLength(2);
    // Different slice counts are different pizzas.
    expect(mergeSplitPizzaToppings("Domino's pizza: 2 pepperoni slices, 1 sausage slice", [
      item('pepperoni pizza', 2, 'slice', null, dominos),
      item('sausage pizza', 1, 'slice', null, dominos),
    ])).toHaveLength(2);
    // A topping the person never named is not merged in.
    expect(mergeSplitPizzaToppings('3 slices of pizza with pepperoni', [
      item('pepperoni pizza', 3, 'slice', null),
      item('hawaiian pizza', 3, 'slice', null),
    ])).toHaveLength(2);
  });
});
