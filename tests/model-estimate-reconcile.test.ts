import { describe, expect, it, vi } from 'vitest';

import type { MealAssistantItem, MealAssistantModelOutput } from '@/lib/ai/mealAssistantSchema';
import { mapFoodIntelligenceToMealAssistantDecision } from '@/lib/ai/openaiFoodIntelligence';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import type { ParsedFoodItem } from '@/lib/ai/types';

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

function item(name: string, quantity: number, unit: string, estimate: Estimate, brand: string | null = null): MealAssistantItem {
  return { name, brand, quantity, unit, modifiers: [], action: 'add', estimate };
}

async function logWith(message: string, items: MealAssistantItem[], records: Record<string, ParsedFoodItem>) {
  const response = await runMealAssistant({
    message,
    state: buildQaState(),
    context: buildQaContext(),
  }, {
    classify: vi.fn(async () => decisionFor(items)),
    resolveItemNutrition: vi.fn(async ({ item: lookup }) => {
      const record = records[lookup.name];
      return record ? buildQaMealResponse([record]) : null;
    }),
    generateAssistantReply: vi.fn(async () => null),
  });
  return response.meal.items;
}

describe('database records are checked against the parser estimate', () => {
  it('rescales a per-100g record to the estimated weight of a glass', async () => {
    const perHundred = {
      ...createQaItem({ food_name: 'Orange juice, 100%, NFS', quantity: 100, unit: 'g', calories: 47, protein: 0.7, carbs: 10.4, fat: 0.2 }),
      nutrition_basis: {
        type: 'per_100g' as const,
        provider_quantity: 100,
        provider_unit: 'g',
        provider_weight_grams: 100,
        scale_factor: 1,
        base_nutrition: { calories: 47, protein: 0.7, carbs: 10.4, fat: 0.2, fiber: 0.2, sugar: 8.4, sodium: 1 },
      },
    };
    const [logged] = await logWith('glass of orange juice', [
      item('orange juice', 1, 'glass', { grams: 248, calories: 112, protein: 1.7, carbs: 26, fat: 0.5 }),
    ], { 'orange juice': perHundred });

    expect(logged.food_name).toMatch(/orange juice/i);
    expect(logged.calories).toBeGreaterThan(105);
    expect(logged.calories).toBeLessThan(125);
    expect(logged.unit).toBe('g');
  });

  it('uses the estimate instead of a record for a different food', async () => {
    const [logged] = await logWith('hard boiled egg', [
      item('hard boiled egg', 1, 'egg', { grams: 50, calories: 78, protein: 6.3, carbs: 0.6, fat: 5.3 }),
    ], { 'hard boiled egg': createQaItem({ food_name: 'Potato, boiled, NFS', quantity: 1, unit: 'cup', calories: 202 }) });

    // Never the potato record. The reviewed USDA "hard boiled egg" row (72 kcal) may answer instead of the estimate.
    expect(logged.food_name).toMatch(/egg/i);
    expect(logged.food_name).not.toMatch(/potato/i);
    expect(logged.calories).toBeGreaterThanOrEqual(70);
    expect(logged.calories).toBeLessThanOrEqual(80);
    expect(logged.confidence_label).toBe('Estimated');
  });

  it('never logs Coke Zero for a regular coke', async () => {
    const [logged] = await logWith('can of coke', [
      item('Coca-Cola', 1, 'can', { grams: 368, calories: 140, protein: 0, carbs: 39, fat: 0 }),
    ], { 'Coca-Cola': createQaItem({ food_name: 'Coke Zero', quantity: 1, unit: 'can', calories: 0 }) });

    expect(logged.food_name).not.toMatch(/zero/i);
    expect(logged.calories).toBe(140);
  });

  it('rejects a record whose calories are far off for the portion', async () => {
    const [logged] = await logWith('2 slices of white bread', [
      item('white bread', 2, 'slice', { grams: 56, calories: 150, protein: 5, carbs: 28, fat: 2 }),
    ], { 'white bread': createQaItem({ food_name: 'Bread, white', quantity: 2, unit: 'slice', calories: 53 }) });

    expect(logged.calories).toBe(150);
    expect(logged.confidence_label).toBe('Estimated');
  });

  it('keeps a record that agrees with the estimate', async () => {
    const [logged] = await logWith('big mac', [
      item('Big Mac', 1, 'burger', { grams: 219, calories: 560, protein: 25, carbs: 45, fat: 30 }, "McDonald's"),
    ], {
      'Big Mac': createQaItem({ food_name: "McDonald's Big Mac", quantity: 1, unit: 'burger', calories: 590, source_type: 'OFFICIAL_RESTAURANT' }),
    });

    expect(logged.food_name).toBe("McDonald's Big Mac");
    expect(logged.calories).toBe(590);
    expect(logged.confidence_label).toBe('Verified');
  });
});

describe('parser clarification policy', () => {
  const base = {
    confidence: 0.6,
    mealContext: { restaurant: null, brand: null, mealName: null, mealType: 'branded' as const },
    userFacingMessage: null,
  };
  const clifBar = {
    rawText: 'clif bar',
    canonicalName: 'Clif Bar',
    restaurant: null,
    brand: 'Clif',
    category: 'snack bar',
    quantity: { amount: 1, unit: 'bar', naturalUnit: 'bar' },
    servingDefault: { amount: 1, unit: 'bar', reason: 'one bar' },
    modifiers: [],
    mustIncludeTerms: ['clif'],
    mustNotMatchTerms: [],
    confidence: 0.7,
    needsClarification: true,
    clarificationQuestion: 'Which flavor?',
  };

  it('logs a named food with an estimate instead of asking about flavor', () => {
    const decision = mapFoodIntelligenceToMealAssistantDecision({
      ...base,
      action: 'ask_clarification',
      ambiguity: { isAmbiguous: true, reason: 'flavor', clarificationQuestion: 'Which flavor?' },
      items: [{ ...clifBar, portionEstimate: { grams: 68, kcal: 250, proteinG: 10, carbsG: 44, fatG: 5 } }],
    } as never, 'clif bar');

    expect(decision.should_ask_clarification).toBe(false);
    expect(decision.items).toHaveLength(1);
    expect(decision.items[0]?.estimate?.calories).toBe(250);
  });

  it('still asks when an item has no estimate', () => {
    const decision = mapFoodIntelligenceToMealAssistantDecision({
      ...base,
      action: 'ask_clarification',
      ambiguity: { isAmbiguous: true, reason: 'unknown', clarificationQuestion: 'What kind of bowl?' },
      items: [{ ...clifBar, canonicalName: 'bowl', portionEstimate: null }],
    } as never, 'a bowl');

    expect(decision.should_ask_clarification).toBe(true);
    expect(decision.items).toHaveLength(0);
  });
});

describe('findings from the live 100-user run', () => {
  it('logs each parsed item from its estimate when no record is found, instead of one whole-phrase guess', async () => {
    const items = await logWith('sweet potato and 2 chicken thighs', [
      item('sweet potato', 1, 'medium', { grams: 130, calories: 112, protein: 2, carbs: 26, fat: 0 }),
      item('chicken thigh', 2, 'piece', { grams: 220, calories: 360, protein: 44, carbs: 0, fat: 20 }),
    ], {});

    expect(items.map((logged) => logged.food_name)).toEqual(['Sweet Potato', 'Chicken Thigh']);
    expect(items.map((logged) => Math.round(logged.calories))).toEqual([112, 360]);
  });

  it('does not add a regex-detected duplicate next to the parsed item', async () => {
    const items = await logWith('can of coke', [
      item('Soda', 1, 'can', { grams: 355, calories: 140, protein: 0, carbs: 39, fat: 0 }, 'Coca-Cola'),
    ], {});
    expect(items).toHaveLength(1);

    const latte = await logWith('oat milk latte', [
      item('oat milk latte', 1, 'cup', { grams: 355, calories: 130, protein: 3, carbs: 18, fat: 5 }),
    ], {});
    expect(latte.map((logged) => logged.food_name)).not.toContainEqual(expect.stringMatching(/oatmeal/i));
  });

  it('rejects a record whose portion is clearly off (a slice of toast at 42 kcal)', async () => {
    const items = await logWith('a slice of whole wheat toast', [
      item('whole wheat toast', 1, 'slice', { grams: 32, calories: 80, protein: 4, carbs: 14, fat: 1 }),
    ], {
      'whole wheat toast': createQaItem({ food_name: 'Whole Wheat Bread Toast', quantity: 1, unit: 'slice', calories: 42, protein: 2, carbs: 7, fat: 0.6 }),
    });
    expect(Math.round(items[0]!.calories)).toBe(80);
    expect(items[0]!.source_type).toBe('AI_ESTIMATE');
  });

  it('rejects a record that adds a preparation the user never said', async () => {
    const items = await logWith('2 cups of green beans', [
      item('green beans', 2, 'cup', { grams: 250, calories: 85, protein: 5, carbs: 19, fat: 0 }),
    ], {
      'green beans': createQaItem({ food_name: 'Green beans, pickled', quantity: 200, unit: 'g', calories: 100, protein: 2, carbs: 20, fat: 0 }),
    });
    expect(items[0]!.food_name).not.toMatch(/pickled/i);
  });
});

describe('second live run findings', () => {
  it('logs plain food phrases that look like dialogue to the regex detectors', async () => {
    const tuna = await logWith('can of tuna in water', [
      item('tuna in water', 1, 'can', { grams: 142, calories: 120, protein: 26, carbs: 0, fat: 1 }),
    ], {});
    expect(tuna.map((logged) => logged.food_name)).toEqual(['Tuna In Water']);

    const popcorn = await logWith('medium movie theater popcorn', [
      item('movie theater popcorn', 1, 'medium', { grams: 120, calories: 600, protein: 8, carbs: 60, fat: 35 }),
    ], {});
    expect(popcorn).toHaveLength(1);
  });

  it('logs "ate half" of a pizza instead of asking how many slices', async () => {
    const items = await logWith('large pepperoni pizza, ate half', [
      item('pepperoni pizza', 0.5, 'large pizza', { grams: 400, calories: 1150, protein: 48, carbs: 120, fat: 50 }),
    ], {});
    expect(items).toHaveLength(1);
    expect(Math.round(items[0]!.calories)).toBe(1150);
  });
});

describe('third live run findings', () => {
  it('holds generic reference records to a tighter window (3 eggs at 264)', async () => {
    const items = await logWith('3 eggs', [
      item('eggs', 3, 'large', { grams: 150, calories: 216, protein: 19, carbs: 1, fat: 15 }),
    ], {
      eggs: createQaItem({ food_name: 'eggs, whole, cooked, NS as to cooking method', quantity: 3, unit: 'egg', calories: 264, protein: 19, carbs: 2, fat: 20 }),
    });
    expect(Math.round(items[0]!.calories)).toBe(216);
  });

  it('rejects a record whose head food is a different dish (meat sauce → ravioli)', async () => {
    const items = await logWith('spaghetti with meat sauce', [
      item('meat sauce', 0.5, 'cup', { grams: 125, calories: 180, protein: 10, carbs: 10, fat: 10 }),
    ], {
      'meat sauce': createQaItem({ food_name: 'Ravioli, meat-filled, with tomato sauce or meat sauce', quantity: 0.5, unit: 'cup', calories: 185, protein: 8, carbs: 20, fat: 8 }),
    });
    expect(items[0]!.food_name).not.toMatch(/ravioli/i);
  });

  it('keeps a USDA row whose head is only a category word', async () => {
    const items = await logWith('4 oz salmon', [
      item('salmon', 4, 'oz', { grams: 113, calories: 233, protein: 25, carbs: 0, fat: 14 }),
    ], {
      salmon: createQaItem({ food_name: 'Fish, salmon, Atlantic, cooked', quantity: 4, unit: 'oz', calories: 233, protein: 25, carbs: 0, fat: 14 }),
    });
    expect(items[0]!.food_name).toMatch(/salmon/i);
    expect(items[0]!.source_type).not.toBe('AI_ESTIMATE');
  });
});

describe('large but real gram amounts', () => {
  it('keeps 1 kg of butter at about 7,200 kcal instead of dividing it down to 7', async () => {
    const butter = createQaItem({ food_name: 'Butter, NFS', quantity: 1000, unit: 'g', calories: 7170, protein: 8.5, carbs: 0.6, fat: 811 });
    const [logged] = await logWith('1 kg of butter', [
      item('butter', 1000, 'g', { grams: 1000, calories: 7170, protein: 8.5, carbs: 0.6, fat: 811 }),
    ], { butter });

    expect(logged.calories).toBeGreaterThan(7000);
    expect(logged.calories).toBeLessThan(7400);
  });
});

describe('label numbers beat AI estimates (source ladder)', () => {
  const elite = (quantity = 1, unit = 'bottle', scale = 1) => ({
    ...createQaItem({
      food_name: 'Fairlife Core Power Elite 42g Protein Shake',
      quantity,
      unit,
      calories: 230 * scale,
      protein: 42 * scale,
      carbs: 6 * scale,
      fat: 3.5 * scale,
      source_type: 'GENERIC_REFERENCE',
    }),
    confidence_label: 'Verified' as const,
    match_type: 'exact_branded' as const,
    nutrition_basis: {
      type: 'per_unit' as const,
      provider_quantity: 1,
      provider_unit: 'bottle',
      provider_weight_grams: 414,
      scale_factor: scale,
      base_nutrition: { calories: 230, protein: 42, carbs: 6, fat: 3.5, fiber: 0, sugar: 2, sodium: 290 },
    },
  });

  it('keeps Fairlife Elite at 230 kcal against an impossible 150 kcal estimate', async () => {
    const [logged] = await logWith('core power elite', [
      item('Core Power Elite', 1, 'bottle', { grams: 414, calories: 150, protein: 42, carbs: 6, fat: 3 }, 'Fairlife'),
    ], { 'Core Power Elite': elite() });
    expect(logged.calories).toBe(230);
    expect(logged.confidence_label).not.toBe('Estimated');
  });

  it('keeps an exact branded record when the estimate disagrees, and flags the amount', async () => {
    const [logged] = await logWith('core power elite', [
      item('Core Power Elite', 1, 'bottle', { grams: 414, calories: 120, protein: 20, carbs: 6, fat: 1 }, 'Fairlife'),
    ], { 'Core Power Elite': elite() });
    expect(logged.calories).toBe(230);
    expect(logged.review_status).toBe('recommended');
  });

  it('reads "42 gram" as the protein line, not 42 g of shake', async () => {
    const [logged] = await logWith('the 42 gram fairlife shake', [
      item('Core Power Elite', 42, 'g', { grams: 42, calories: 25, protein: 4, carbs: 1, fat: 0.3 }, 'Fairlife'),
    ], { 'Core Power Elite': elite(42, 'g', 42 / 414) });
    expect(logged.calories).toBe(230);
    expect(logged.protein).toBe(42);
    expect(logged.unit).toBe('bottle');
  });

  it('still swaps a generic record that does not fit for an estimate', async () => {
    const [logged] = await logWith('2 slices of white bread', [
      item('white bread', 2, 'slice', { grams: 56, calories: 150, protein: 5, carbs: 28, fat: 2 }),
    ], { 'white bread': createQaItem({ food_name: 'Bread, white', quantity: 2, unit: 'slice', calories: 53 }) });
    expect(logged.confidence_label).toBe('Estimated');
  });
});

describe('a record far off at the parser weight is not logged', () => {
  const perServingWithGrams = (name: string, grams: number, base: { calories: number; protein: number; carbs: number; fat: number }) => ({
    ...createQaItem({ food_name: name, quantity: 1, unit: 'serving', ...base }),
    nutrition_basis: {
      type: 'per_serving' as const,
      provider_quantity: 1,
      provider_unit: 'serving',
      provider_weight_grams: grams,
      scale_factor: 1,
      base_nutrition: { ...base, fiber: 0, sugar: 0, sodium: 0 },
    },
  });

  it('still uses the estimate when the record is more than twice off at the same weight (wrong density)', async () => {
    const [logged] = await logWith('a cup of granola', [
      item('granola', 1, 'cup', { grams: 120, calories: 560, protein: 14, carbs: 72, fat: 24 }),
    ], { granola: perServingWithGrams('Granola, low calorie puffs', 120, { calories: 160, protein: 4, carbs: 30, fat: 2 }) });

    expect(logged.confidence_label).toBe('Estimated');
    expect(logged.calories).toBe(560);
  });
});

describe('search again by the USDA-style name before estimating', () => {
  const withDatabaseName = (base: MealAssistantItem, databaseName: string): MealAssistantItem => ({ ...base, databaseName });

  it('finds the USDA row by its database name when the plain name finds nothing', async () => {
    const [logged] = await logWith('roast chicken breast', [
      withDatabaseName(item('roast chicken breast', 1, 'breast', { grams: 140, calories: 230, protein: 43, carbs: 0, fat: 5 }), 'Chicken, breast, roasted, skin not eaten'),
    ], { 'Chicken, breast, roasted, skin not eaten': createQaItem({ food_name: 'Chicken, breast, roasted, skin not eaten', quantity: 1, unit: 'breast', calories: 231, protein: 43, carbs: 0, fat: 5 }) });

    expect(logged.food_name).toBe('Chicken, breast, roasted, skin not eaten');
    expect(logged.confidence_label).not.toBe('Estimated');
    expect(logged.notes).toMatch(/Matched as/);
  });

  it('never takes a record by the database name that is a different food from what was said', async () => {
    const [logged] = await logWith('hard boiled egg', [
      withDatabaseName(item('hard boiled egg', 1, 'egg', { grams: 50, calories: 78, protein: 6.3, carbs: 0.6, fat: 5.3 }), 'Potato, boiled'),
    ], { 'Potato, boiled': createQaItem({ food_name: 'Potato, boiled', quantity: 1, unit: 'potato', calories: 80 }) });

    expect(logged.confidence_label).toBe('Estimated');
    expect(logged.food_name).toMatch(/egg/i);
  });

  it('skips the second search for a branded item', async () => {
    const [logged] = await logWith('a clif bar', [
      withDatabaseName(item('chocolate chip bar', 1, 'bar', { grams: 68, calories: 250, protein: 10, carbs: 44, fat: 5 }, 'Clif'), 'Snacks, granola bar'),
    ], { 'Snacks, granola bar': createQaItem({ food_name: 'Snacks, granola bar', quantity: 1, unit: 'bar', calories: 250 }) });

    expect(logged.confidence_label).toBe('Estimated');
  });
});

describe('fifth live run findings', () => {
  it('never logs baby food for "baby carrots"', async () => {
    const [logged] = await logWith('handful of baby carrots', [
      item('baby carrots', 1, 'handful', { grams: 85, calories: 30, protein: 0.5, carbs: 7, fat: 0.1 }),
    ], { 'baby carrots': createQaItem({ food_name: 'Baby Toddler carrots, Stage 1', quantity: 1, unit: 'tbsp', calories: 4 }) });

    expect(logged.food_name).not.toMatch(/toddler|stage/i);
    // USDA raw carrots at the parser's 85 g, in place of the parser's own 30.
    expect(logged.notes).toMatch(/USDA FoodData Central FDC 2709660: Carrots, raw/);
    expect(logged.calories).toBe(37);
  });

  it('never logs a crowd-sourced brand for a food named without one', async () => {
    const record = { ...createQaItem({ food_name: "Kwality Wall's Vanilla Ice Cream", quantity: 1, unit: 'scoop', calories: 135 }), provider_used: 'open-food-facts' };
    const [logged] = await logWith('scoop of vanilla ice cream', [
      item('vanilla ice cream', 1, 'scoop', { grams: 66, calories: 137, protein: 2.3, carbs: 16, fat: 7 }),
    ], { 'vanilla ice cream': record });

    expect(logged.food_name).not.toMatch(/kwality/i);
    expect(logged.confidence_label).toBe('Estimated');
  });

  it('never logs an unstated fat level as a match ("greek yogurt" is not whole milk)', async () => {
    const [logged] = await logWith('greek yogurt', [
      item('greek yogurt', 1, 'cup', { grams: 245, calories: 220, protein: 20, carbs: 9, fat: 11 }),
    ], { 'greek yogurt': createQaItem({ food_name: 'Yogurt, Greek, whole milk, plain', quantity: 1, unit: 'cup', calories: 230 }) });

    expect(logged.confidence_label).toBe('Estimated');
  });

  it('still matches a fat level the person named', async () => {
    const [logged] = await logWith('nonfat greek yogurt', [
      item('nonfat greek yogurt', 1, 'cup', { grams: 245, calories: 135, protein: 24, carbs: 9, fat: 0.5 }),
    ], { 'nonfat greek yogurt': createQaItem({ food_name: 'Yogurt, Greek, plain, nonfat', quantity: 1, unit: 'cup', calories: 133 }) });

    expect(logged.confidence_label).not.toBe('Estimated');
    expect(logged.calories).toBe(133);
  });

  it('a database name that adds a fat level is not a match for the food the person named', async () => {
    const [logged] = await logWith('greek yogurt with blueberries', [
      { ...item('greek yogurt', 1, 'cup', { grams: 245, calories: 220, protein: 20, carbs: 9, fat: 11 }), databaseName: 'Yogurt, Greek, whole milk, plain' },
    ], { 'Yogurt, Greek, whole milk, plain': createQaItem({ food_name: 'Yogurt, Greek, whole milk, plain', quantity: 1, unit: 'cup', calories: 230 }) });

    expect(logged.confidence_label).toBe('Estimated');
  });

});

describe('adversarial chat sweep findings', () => {
  it.each([
    ['a mini snickers', item('snickers', 1, 'mini', { grams: 9, calories: 42, protein: 0.6, carbs: 5, fat: 2 }, 'Snickers'), 'Snickers Bar', 250],
    ['12 chick fil a nuggets', item('chick-fil-a nuggets', 12, 'count', { grams: 170, calories: 380, protein: 40, carbs: 16, fat: 17 }, 'Chick-fil-A'), 'Chick-fil-A Grilled Nuggets 8 Count', 130],
    ['2 strips of bacon', item('bacon', 2, 'strip', { grams: 16, calories: 87, protein: 6, carbs: 0, fat: 7 }), 'Beef, bacon, cooked', 72],
  ])('"%s" never logs %s', async (message, parsed, recordName, kcal) => {
    const [logged] = await logWith(message, [parsed], { [parsed.name]: createQaItem({ food_name: recordName as string, quantity: 1, unit: 'serving', calories: kcal as number }) });
    expect(logged.food_name).not.toBe(recordName);
    // "12 chick fil a nuggets" is the chain's own 12 count row; the others stay estimates.
    if (message.startsWith('12 ')) expect([logged.catalog_food_id, logged.quantity, logged.calories, logged.confidence_label]).toEqual(['chickfila_nuggets_12', 12, 380, 'Verified']);
    else expect(logged.confidence_label).toBe('Estimated');
  });

  it('"quest cookies and cream bar" never logs the Quest cookie', async () => {
    const parsed = item('quest cookies and cream protein bar', 1, 'bar', { grams: 60, calories: 190, protein: 21, carbs: 22, fat: 8 }, 'Quest');
    const [logged] = await logWith('quest cookies and cream bar', [parsed], { [parsed.name]: createQaItem({ food_name: 'Quest Chocolate Chip Cookie', quantity: 1, unit: 'serving', calories: 250 }) });
    expect(logged.food_name).not.toMatch(/cookie$/i);
    // A Quest bar of any flavor is 170-210 kcal; the cookie is 250.
    expect(logged.calories).toBeLessThan(230);
  });

  it('"a mini snickers" keeps the mini portion when the parser names the full bar', async () => {
    const fullBar = item('Snickers Bar', 1, 'bar', { grams: 52, calories: 250, protein: 4, carbs: 33, fat: 12 }, 'Snickers');
    const [logged] = await logWith('a mini snickers', [fullBar], { 'Snickers Bar': createQaItem({ food_name: 'Snickers Bar', quantity: 1, unit: 'bar', calories: 250 }) });
    expect(logged.calories).toBeLessThan(60);
    expect(logged.confidence_label).toBe('Estimated');
  });

  it('"rice" is never dirty rice', async () => {
    const rice = item('rice', 0.5, 'cup', { grams: 90, calories: 110, protein: 2, carbs: 24, fat: 1 });
    const [logged] = await logWith('a taco rice and beans', [rice], { rice: createQaItem({ food_name: 'Dirty rice', quantity: 0.5, unit: 'cup', calories: 111 }) });
    expect(logged.food_name).not.toMatch(/dirty/i);
  });

  it('a plate is never a kids\' portion', async () => {
    const rice = item('panda express fried rice', 1, 'serving', { grams: 265, calories: 520, protein: 11, carbs: 85, fat: 16 }, 'Panda Express');
    const [logged] = await logWith('orange chicken plate with fried rice from panda', [rice], { 'panda express fried rice': createQaItem({ food_name: 'Panda Express Fried Rice - Cub Meal', quantity: 1, unit: 'serving', calories: 350 }) });
    expect(logged.food_name).not.toMatch(/cub meal/i);
  });

  it('still matches pork bacon and the flavor the person named', async () => {
    const bacon = item('bacon', 2, 'strip', { grams: 16, calories: 87, protein: 6, carbs: 0, fat: 7 });
    const [pork] = await logWith('2 strips of bacon', [bacon], { [bacon.name]: createQaItem({ food_name: 'Pork, cured, bacon, cooked', quantity: 2, unit: 'strip', calories: 86 }) });
    expect(pork.confidence_label).not.toBe('Estimated');
  });
});

describe('a follow-up that names a version of the item just logged', () => {
  async function refine(message: string, logged: ParsedFoodItem, records: Record<string, ParsedFoodItem>) {
    const classify = vi.fn(async () => decisionFor([item('protein shake', 1, 'bottle', { grams: 340, calories: 150, protein: 30, carbs: 4, fat: 2.5 })]));
    const response = await runMealAssistant({
      message,
      state: { ...buildQaState(), currentMealItems: [logged], currentMealText: logged.food_name },
      context: buildQaContext(),
    }, {
      classify,
      resolveItemNutrition: vi.fn(async ({ item: lookup }) => (records[lookup.name] ? buildQaMealResponse([records[lookup.name]!]) : null)),
      generateAssistantReply: vi.fn(async () => null),
    });
    return { items: response.meal.items, classify };
  }

  it('"core power" then "the elite one" switches to Core Power Elite', async () => {
    const corePower = createQaItem({ food_name: 'Fairlife Core Power 26g Protein Shake', quantity: 1, unit: 'bottle', calories: 170 });
    const elite = createQaItem({ food_name: 'Fairlife Core Power Elite 42g Protein Shake', quantity: 1, unit: 'bottle', calories: 230 });
    const { items } = await refine('the elite one', corePower, { 'Core Power elite': elite });
    expect(items).toHaveLength(1);
    expect(items[0]?.food_name).toBe('Fairlife Core Power Elite 42g Protein Shake');
    expect(items[0]?.calories).toBe(230);
  });

  it('never switches to a version whose label does not add up', async () => {
    const corePower = createQaItem({ food_name: 'Fairlife Core Power 26g Protein Shake', quantity: 1, unit: 'bottle', calories: 170 });
    const broken = createQaItem({ food_name: 'Core Power Protein Chocolate Elite 42G Bottle', quantity: 1, unit: 'bottle', calories: 56 });
    const { items } = await refine('the elite one', corePower, { 'Core Power elite': broken });
    expect(items.some((logged) => logged.calories === 56)).toBe(false);
  });

  it('flags the item for review when no exact version is found', async () => {
    const corePower = createQaItem({ food_name: 'Fairlife Core Power 26g Protein Shake', quantity: 1, unit: 'bottle', calories: 170 });
    const { items } = await refine('the elite one', corePower, { 'Core Power elite': createQaItem({ food_name: 'Fairlife Core Power 26g Protein Shake', quantity: 1, unit: 'bottle', calories: 170 }) });
    expect(items).toHaveLength(1);
    expect(items[0]?.confidence_label).toBe('Needs Review');
  });
});

describe('stated portion notes', () => {
  it('"a lot of popcorn" logs the stated 8 cups as an estimate, not a 24 g match', async () => {
    const small = item('popcorn', 24, 'g', { grams: 24, calories: 92, protein: 3, carbs: 19, fat: 1 });
    const [logged] = await logWith('a lot of popcorn', [small], { popcorn: createQaItem({ food_name: 'Popcorn, air-popped, no butter added', quantity: 24, unit: 'g', calories: 92 }) });
    expect(logged.calories).toBeGreaterThanOrEqual(250);
    expect(logged.confidence_label).toBe('Estimated');
  });
});

describe('stated portion notes, review cases', () => {
  const base = { brand: 'Snickers', modifiers: [], action: 'add' as const };
  it('one note belongs to one item: the full-size bar keeps its portion', async () => {
    const { applyStatedPortionNotes } = await import('@/lib/ai/runMealAssistant');
    const [mini, full] = applyStatedPortionNotes([
      { ...base, name: 'Snickers', quantity: 1, unit: 'bar', estimate: { grams: 52, calories: 250, protein: 4, carbs: 33, fat: 12 } },
      { ...base, name: 'Snickers full-size bar', quantity: 1, unit: 'bar', estimate: { grams: 52, calories: 250, protein: 4, carbs: 33, fat: 12 } },
    ], '1 snickers Minis piece (about 9 g, 42 kcal) and a full-size Snickers bar');
    expect(mini?.estimate?.calories).toBe(42);
    expect(full?.estimate?.calories).toBe(250);
  });

  it('a parser weight is not a piece count', async () => {
    const { applyStatedPortionNotes } = await import('@/lib/ai/runMealAssistant');
    const [mini] = applyStatedPortionNotes([
      { ...base, name: 'Snickers Minis', quantity: 9, unit: 'g', estimate: { grams: 9, calories: 42, protein: 0.6, carbs: 5, fat: 2 } },
    ], '1 snickers Minis piece (about 9 g, 42 kcal)');
    expect(mini?.estimate?.calories).toBe(42);
  });
});

it.each(["i picked up 2 mcdonald's cheeseburger this afternoon", "two cheeseburgers from McDonald's"])(
  'resolves a complete counted menu order before the model can reinterpret the serving: %s', async message => {
    const classify = vi.fn(async () => decisionFor([]));
    const resolveItemNutrition = vi.fn(async () => null);
    const result = await runMealAssistant({ message, state:buildQaState(), context:buildQaContext() },
      { classify, resolveItemNutrition, generateAssistantReply:async () => null });
    expect(classify).not.toHaveBeenCalled();
    expect(resolveItemNutrition).not.toHaveBeenCalled();
    expect(result.meal.items).toHaveLength(1);
    expect(result.meal.items[0]).toMatchObject({ quantity:2, unit:'burger', calories:600, confidence_label:'Verified' });
    expect(result.should_save_meal).toBe(false);
  },
);

it('uses a fully named weighed side when a model lookup misses, without changing the main food', async () => {
  const yogurt = createQaItem({ food_name:'Plain nonfat Greek yogurt', quantity:85, unit:'g', calories:52, protein:8.8, carbs:3, fat:0.3 });
  const result = await logWith('While travelling I finished 85 grams of plain nonfat Greek yogurt plus 70 grams of fresh blueberries.', [
    item('Plain nonfat Greek yogurt', 85, 'g', { grams:85, calories:52, protein:8.8, carbs:3, fat:0.3 }),
    item('Blueberries, Raw', 70, 'g', { grams:70, calories:40, protein:0.5, carbs:10.7, fat:0.2 }),
  ], { 'Plain nonfat Greek yogurt':yogurt });
  expect(result).toHaveLength(2);
  expect(result[0]).toMatchObject({ quantity:85, calories:52 });
  expect(result[1]).toMatchObject({ quantity:70, sourceId:'171711', calories:40, confidence_label:'Estimated' });
});

it.each(["2 McDonald's cheeseburgers without onions", "2 McDonald's cheeseburgers and a shake"])(
  'does not take the exact order shortcut for %s', async message => {
    const classify = vi.fn(async () => decisionFor([]));
    await runMealAssistant({ message, state:buildQaState(), context:buildQaContext() },
      { classify, resolveItemNutrition:async () => null, generateAssistantReply:async () => null });
    expect(classify).toHaveBeenCalled();
  },
);

it.each(['Blueberries, Fresh', 'Fresh Blueberries', 'Blueberries, Raw'])(
  'binds an explicit weight to a reference when the model says %s and the resolver estimates', async name => {
    const fruit = { ...item(name, 70, 'g', { grams:70, calories:40, protein:0.5, carbs:10.1, fat:0.2 }), modifiers:['fresh'] };
    const estimate = createQaItem({ food_name:name, quantity:70, unit:'g', calories:40,
      source_type:'AI_ESTIMATE' });
    const [row] = await logWith('I finished 70g fresh blueberries', [fruit], { [name]:estimate });
    expect(row).toMatchObject({ quantity:70, unit:'g', sourceId:'171711', calories:40, confidence_label:'Estimated' });
  },
);

it('does not reuse the plain reference for a different preparation', async () => {
  const fruit = { ...item('Blueberries, Fresh', 70, 'g', { grams:70, calories:40, protein:0.5, carbs:10, fat:0.2 }), modifiers:['must include: dried'] };
  const [row] = await logWith('I finished 70g fresh blueberries', [fruit], {});
  expect(row.sourceId).not.toBe('171711');
});

it.each(['At brunch I finished 85 grams of plain nonfat Greek yogurt plus 70 grams of fresh blueberries.',
  '85g plain nonfat Greek yogurt plus 70g fresh blueberries'])('needs no model or provider for %s', async message => {
  const classify = vi.fn(async () => decisionFor([]));
  const resolveItemNutrition = vi.fn(async () => null);
  const result = await runMealAssistant({ message, state:buildQaState(), context:buildQaContext() },
    { classify, resolveItemNutrition, generateAssistantReply:async () => null });
  expect(classify).not.toHaveBeenCalled();
  expect(resolveItemNutrition).not.toHaveBeenCalled();
  expect(result.meal.items.map(row => row.sourceId)).toEqual(['170894','171711']);
});

describe('a USDA household portion beats the model guess', () => {
  it('keeps USDA bacon slices when the model guessed thick slices', async () => {
    const [bacon] = await runMealAssistant({ message: '4 slices of bacon', state: buildQaState(), context: buildQaContext() }, {
      classify: vi.fn(async () => decisionFor([item('bacon', 4, 'slice', { grams: 112, calories: 451, protein: 30, carbs: 1, fat: 35 })])),
      generateAssistantReply: vi.fn(async () => null),
    }).then(response => response.meal.items);
    expect(bacon?.notes).toMatch(/USDA portion/);
    expect(bacon?.calories).toBeGreaterThan(120);
    expect(bacon?.calories).toBeLessThan(200);
  });
});
