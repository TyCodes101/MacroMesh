import { describe, expect, it } from 'vitest';

import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { deterministicParse } from '@/lib/nutrition/ir/deterministicParse';
import { normalizeQuantityNotation } from '@/lib/nutrition/quantityText';
import { finalizeMealResponse, guardAssistantAmounts } from '@/lib/nutrition/trust/finalize';
import { scaleToStatedAmount, statedAmountFor, statedAmountMiss } from '@/lib/nutrition/trust/statedAmount';

import { buildQaContext, buildQaState } from './utils/assistantQaHarness';

function item(overrides: Partial<ParsedFoodItem>): ParsedFoodItem {
  return {
    food_name: 'Rice',
    quantity: 1,
    unit: 'cup',
    calories: 205,
    protein: 4,
    carbs: 45,
    fat: 0.4,
    fiber: 0.6,
    sugar: 0,
    sodium: 2,
    notes: '',
    is_trusted: true,
    source_type: 'GENERIC_REFERENCE',
    source_name: 'USDA',
    confidence_label: 'Matched',
    match_type: 'database_match',
    review_status: undefined,
    ...overrides,
  } as ParsedFoodItem;
}

async function offlineLog(message: string) {
  const previous = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  try {
    const response = await runMealAssistant({ message, state: buildQaState(), context: buildQaContext() });
    return guardAssistantAmounts(response, message, message).meal.items;
  } finally {
    if (previous !== undefined) process.env.OPENAI_API_KEY = previous;
  }
}

describe('reading the amount the person typed', () => {
  it('reads c as cup, fractions, decimals and spelled halves', () => {
    expect(normalizeQuantityNotation('1/2 c rice')).toBe('0.5 cup rice');
    expect(normalizeQuantityNotation('vitamin c gummies')).toBe('vitamin c gummies');
    const amount = (text: string) => deterministicParse(text)[0]?.amount?.value;
    expect(amount('1/2 c rice')).toEqual({ qty: 0.5, unit: 'cup' });
    expect(amount('200g greek yogurt')).toEqual({ qty: 200, unit: 'g' });
    expect(amount('1 and a half cups rice')).toEqual({ qty: 1.5, unit: 'cup' });
    expect(amount('a half cup of rice')).toEqual({ qty: 0.5, unit: 'cup' });
    expect(amount('quarter cup of almonds')).toEqual({ qty: 0.25, unit: 'cup' });
    expect(deterministicParse('a quarter pounder with cheese')[0]?.food?.value).toBe('quarter pounder with cheese');
  });

  it('finds the one amount stated for an item', () => {
    expect(statedAmountFor(item({}), 'half a cup of rice')).toEqual({ qty: 0.5, unit: 'cup' });
    expect(statedAmountFor(item({ food_name: 'Butter', unit: 'tbsp' }), '600 grams of butter')).toEqual({ qty: 600, unit: 'g' });
    // "another" is a second serving, not a restatement.
    expect(statedAmountFor(item({}), 'another 1/2 cup of rice')).toBeNull();
    // No amount, or a unit that isn't a measure.
    expect(statedAmountFor(item({}), 'rice')).toBeNull();
    expect(statedAmountFor(item({ food_name: 'Rice', unit: 'bowl' }), '1 bowl of rice')).toBeNull();
  });
});

describe('stated amount exit check', () => {
  it('flags a logged amount that clearly differs from the stated one', () => {
    expect(statedAmountMiss(item({ quantity: 1 }), '1/2 c rice')).toBe(true);
    expect(statedAmountMiss(item({ quantity: 0.5 }), '1/2 c rice')).toBe(false);
    expect(statedAmountMiss(item({ food_name: 'Butter', unit: 'tbsp', quantity: 1 }), '600 grams of butter')).toBe(true);
    expect(statedAmountMiss(item({ food_name: 'Steak', unit: 'oz', quantity: 12 }), '12 oz steak')).toBe(false);
    expect(statedAmountMiss(item({ food_name: 'Chicken breast', unit: 'g', quantity: 170 }), '6 oz chicken breast')).toBe(false);
    expect(statedAmountMiss(item({ food_name: 'Chicken breast', unit: 'serving', quantity: 1, normalizedGrams: 85 }), '6 oz chicken breast')).toBe(true);
    // A weight logged with a gram weight behind it is compared by weight.
    expect(statedAmountMiss(item({ food_name: 'Greek yogurt', unit: 'container', quantity: 1, normalizedGrams: 200 }), '200g greek yogurt')).toBe(false);
    // Volume vs volume converts: 2 tbsp is 1/8 cup.
    expect(statedAmountMiss(item({ food_name: 'Peanut butter', unit: 'cup', quantity: 0.125 }), '2 tbsp peanut butter')).toBe(false);
  });

  it('stays quiet when it cannot tell which words belong to which item', () => {
    const rice = item({ quantity: 1 });
    const brownRice = item({ food_name: 'Brown rice', quantity: 0.5 });
    expect(statedAmountMiss(rice, '1/2 c rice', [brownRice])).toBe(false);
    expect(statedAmountMiss(rice, '1/2 cup rice and 1/2 cup more rice')).toBe(false);
    // A coffee size is not a convertible unit.
    expect(statedAmountMiss(item({ food_name: 'Caffe Latte', unit: 'grande', quantity: 1 }), 'a 16 oz latte')).toBe(false);
  });

  it('review findings: one amount for two foods, and per-container sizes', () => {
    // "2 cups rice with broccoli": the 2 cups belong to the rice, not the broccoli.
    const broccoli = item({ food_name: 'Broccoli', quantity: 1, unit: 'cup', calories: 31 });
    expect(statedAmountFor(broccoli, '2 cups rice with broccoli')).toBeNull();
    expect(scaleToStatedAmount(broccoli, '2 cups rice with broccoli').calories).toBe(31);
    // "two 2 oz steaks" is 4 oz in total; never judge it against 2 oz.
    const steak = item({ food_name: 'Steak', quantity: 4, unit: 'oz' });
    expect(statedAmountFor(steak, 'two 2 oz steaks')).toBeNull();
    expect(statedAmountMiss(steak, 'two 2 oz steaks')).toBe(false);
  });

  it('sends the item to Needs Review in the meal, whatever its label', () => {
    const meal = finalizeMealResponse({ items: [item({ quantity: 1 }), item({ food_name: 'Eggs', unit: 'egg', quantity: 2, calories: 143, protein: 12.6, carbs: 0.7, fat: 9.5 })] }, '2 eggs and 1/2 c rice', '2 eggs and 1/2 c rice');
    expect(meal.items[0]!.confidence_label).toBe('Needs Review');
    expect(meal.items[0]!.notes).toContain("doesn't match the amount you said");
    expect(meal.items[1]!.confidence_label).toBe('Matched');
    const estimated = finalizeMealResponse({ items: [item({ food_name: 'Butter', unit: 'tbsp', confidence_label: 'Estimated', source_type: 'AI_ESTIMATE' })] }, '600 grams of butter', '600 grams of butter');
    expect(estimated.items[0]!.confidence_label).toBe('Needs Review');
  });

  it('scales a fixed-serving estimate to the stated amount in the same unit', () => {
    const milk = scaleToStatedAmount(item({ food_name: 'Milk', calories: 120, protein: 8 }), '1.5 cups milk');
    expect(milk.quantity).toBe(1.5);
    expect(milk.calories).toBe(180);
    expect(milk.protein).toBe(12);
    const butter = item({ food_name: 'Butter', unit: 'tbsp', calories: 100 });
    expect(scaleToStatedAmount(butter, '600 grams of butter')).toBe(butter);
  });
});

describe('offline chat logs what was said', () => {
  it.each([
    ['1/2 c rice', 0.5, 'cup'],
    ['1/2 cup rice', 0.5, 'cup'],
    ['3/4 cup oatmeal', 0.75, 'cup'],
    ['1.5 cups milk', 1.5, 'cup'],
    ['half a cup of rice', 0.5, 'cup'],
  ])('%s', async (message, quantity, unit) => {
    const [logged] = await offlineLog(message);
    expect(logged!.quantity).toBe(quantity);
    expect(logged!.unit).toBe(unit);
  }, 30_000);

  it('never shows 600 grams of butter as one tablespoon without review', async () => {
    const [logged] = await offlineLog('600 grams of butter');
    expect(logged!.confidence_label).toBe('Needs Review');
  }, 30_000);

  it('counts nuggets per piece and reads quarter pounder as a burger, not a quarter', async () => {
    const [nuggets] = await offlineLog('6 piece chicken nuggets');
    expect(nuggets!.food_name).toBe('Chicken nuggets');
    expect(nuggets!.calories).toBeLessThan(400);
    // A weight is converted to pieces (about 16 g each), not read as 200 nuggets.
    const [byWeight] = await offlineLog('200 g chicken nuggets');
    expect(byWeight!.calories).toBeGreaterThan(400);
    expect(byWeight!.calories).toBeLessThan(800);
    const [burger] = await offlineLog('a quarter pounder with cheese');
    expect(burger!.quantity).toBe(1);
    expect(burger!.calories).toBe(520);
  }, 30_000);

  it('logs rice, not rice cakes, for a measured cup of rice', async () => {
    const items = await offlineLog('2 eggs and 1/2 c rice');
    expect(items.map((entry) => entry.food_name).join(' ')).not.toMatch(/rice cake/i);
  }, 30_000);
});

it('checks the weight after a plus sign independently from the first food', () => {
  const nuts = item({ food_name: 'Pistachios', quantity: 23, unit: 'g', normalizedGrams: 23 });
  const message = '52 grams of blueberries + 23g of pistachios';
  expect(statedAmountFor(nuts, message)).toEqual({ qty: 23, unit: 'g' });
  expect(statedAmountMiss(nuts, message)).toBe(false);
  expect(statedAmountMiss(nuts, '52g blueberries+75g pistachios')).toBe(true);
});
