import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseBrandReveal, parsePrepCorrection, withPrep } from '@/lib/ai/followUpCorrections';
import type { MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import { applyCountCorrection, parseCountOnlyCorrection } from '@/lib/ai/mealContract';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import type { ParsedFoodItem, ParsedMealResponse } from '@/lib/ai/types';
import { deterministicParse } from '@/lib/nutrition/ir/deterministicParse';
import { finalizeFoodItem, finalizeMealResponse } from '@/lib/nutrition/trust/finalize';
import { checkIdentity } from '@/lib/nutrition/trust/identityGate';

function item(overrides: Partial<ParsedFoodItem> & Pick<ParsedFoodItem, 'food_name' | 'calories'>): ParsedFoodItem {
  return {
    quantity: 1, unit: 'serving', protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0, notes: null,
    is_trusted: true, source_type: 'GENERIC_REFERENCE', source_name: 'USDA FoodData Central', confidence_label: 'Matched',
    match_type: 'verified_database', provider_used: 'usda', ...overrides,
  };
}

function meal(items: ParsedFoodItem[]): ParsedMealResponse {
  const sum = (key: 'calories' | 'protein' | 'carbs' | 'fat') => items.reduce((total, entry) => total + entry[key], 0);
  return { needs_clarification: false, clarifying_question: null, meal_type: 'lunch', confidence_score: 0.9, items,
    totals: { calories: sum('calories'), protein: sum('protein'), carbs: sum('carbs'), fat: sum('fat'), fiber: 0, sugar: 0, sodium: 0 } };
}

function state(items: ParsedFoodItem[]): MealAssistantState {
  return { currentMealItems: items, pendingClarification: null, lastAssistantQuestion: null, userCorrections: [], saved: false,
    mealType: 'lunch', userName: 'Sam', currentMealText: items.map((entry) => entry.food_name).join(', '), confidenceScore: 0.9,
    sourceReusableMealId: null, editingMealId: null };
}

describe('follow-up parsing', () => {
  it('reads a brand reveal only when the brand is the whole answer', () => {
    expect(parseBrandReveal('it was a premier protein', 'Protein shake')?.brand).toBe('Premier Protein');
    expect(parseBrandReveal("it's fairlife", 'chocolate protein shake')?.brand).toBe('Fairlife');
    expect(parseBrandReveal('it was a premier protein shake', 'Protein shake')?.brand).toBe('Premier Protein');
    // A different food, or an item that already has a brand, is not a reveal.
    expect(parseBrandReveal('it was a premier protein bar', 'Protein shake')).toBeNull();
    expect(parseBrandReveal('it was premier protein', 'Fairlife Core Power')).toBeNull();
    expect(parseBrandReveal('it was big', 'Protein shake')).toBeNull();
  });

  it('reads a cooking-method correction', () => {
    expect(parsePrepCorrection('it was fried')).toBe('fried');
    expect(parsePrepCorrection('no, it was grilled')).toBe('grilled');
    expect(parsePrepCorrection('they were breaded actually')).toBe('breaded');
    expect(parsePrepCorrection('it was fried chicken')).toBeNull();
    expect(withPrep('Grilled chicken breast', 'fried')).toBe('fried chicken breast');
  });

  it('counts containers and "only had" corrections', () => {
    expect(deterministicParse('3 12 oz beers')[0]?.count?.value).toBe(3);
    expect(parseCountOnlyCorrection('wait i only had 2')).toEqual({ count: 2 });
    const beers = item({ food_name: 'Beer', quantity: 36, unit: 'fl oz', calories: 459, userTextSpan: '3 12 oz beers', normalizedGrams: 1065 });
    const two = applyCountCorrection(beers, { count: 2 })!;
    expect(two.calories).toBe(306);
    // A second correction starts from the corrected count, not the first spoken one.
    const one = applyCountCorrection(two, { count: 1 })!;
    expect(one.quantity).toBe(12);
    expect(one.calories).toBe(153);
  });

  it('never calls puffed cereal or a branded bar the plain food', () => {
    expect(checkIdentity({ query: 'brown rice', recordName: 'Brown rice, puffed' }).verdict).toBe('conflict');
    expect(checkIdentity({ query: 'protein bar', recordName: 'Nutrition bar (Snickers Marathon Protein Bar)' }).verdict).toBe('conflict');
    expect(checkIdentity({ query: 'brown rice', recordName: 'Rice, brown, long-grain, cooked' }).verdict).toBe('exact');
    // A product named in parentheses counts even when its brand isn't in the lexicon.
    expect(checkIdentity({ query: 'protein bar', recordName: 'Nutrition bar (South Beach Living High Protein Bar)' }).verdict).toBe('conflict');
    expect(checkIdentity({ query: 'south beach protein bar', recordName: 'Nutrition bar (South Beach Living High Protein Bar)' }).verdict).not.toBe('conflict');
    expect(checkIdentity({ query: 'chicken nuggets', recordName: 'Chicken nuggets (Includes breaded)' }).verdict).toBe('exact');
  });

  it('keeps the product form and flavor the person named', () => {
    expect(checkIdentity({ query: 'quest chocolate chip cookie dough bar', recordName: 'Quest Chocolate Chip Cookie' }).verdict).toBe('conflict');
    expect(checkIdentity({ query: 'quest cookies and cream', recordName: 'Quest Chocolate Chip Cookie' }).verdict).toBe('conflict');
    expect(checkIdentity({ query: 'quest chocolate chip cookie dough bar', recordName: 'Quest Chocolate Chip Cookie Dough Protein Bar' }).verdict).toBe('exact');
    expect(checkIdentity({ query: 'quest cookies and cream bar', recordName: 'Quest Cookies & Cream Protein Bar' }).verdict).toBe('exact');
  });

  it('never trusts the parts of a homemade dish', () => {
    const butter = item({ food_name: 'Butter', quantity: 1, unit: 'tbsp', calories: 102, normalizedGrams: 14.2 });
    const [logged] = finalizeMealResponse({ items: [butter] }, 'homemade sourdough with butter').items;
    expect(logged?.confidence_label).toBe('Estimated');
  });
});

describe('stated amounts nobody eats in one sitting', () => {
  it('flags 600 g of butter, 300 g of olive oil and 50 tbsp of peanut butter', () => {
    const butter = finalizeFoodItem(item({ food_name: 'Butter, NFS', quantity: 600, unit: 'g', calories: 4458, normalizedGrams: 600 }), '600 grams of butter');
    expect(butter.confidence_label).toBe('Needs Review');
    expect(butter.calories).toBe(4458);
    const oil = finalizeFoodItem(item({ food_name: 'Olive oil', quantity: 300, unit: 'g', calories: 2652, normalizedGrams: 300 }), '300 g of olive oil');
    expect(oil.confidence_label).toBe('Needs Review');
    const pb = finalizeFoodItem(item({ food_name: 'Peanut butter', quantity: 50, unit: 'tbsp', calories: 4784 }), '50 tbsp peanut butter');
    expect(pb.confidence_label).toBe('Needs Review');
  });

  it('leaves a normal tablespoon alone', () => {
    const tbsp = item({ food_name: 'Butter', quantity: 1, unit: 'tbsp', calories: 102, normalizedGrams: 14.2 });
    expect(finalizeFoodItem(tbsp, '1 tbsp butter')).toBe(tbsp);
  });
});

describe('meal assistant follow-ups', () => {
  const originalKey = process.env.OPENAI_API_KEY;
  beforeEach(() => { delete process.env.OPENAI_API_KEY; });
  afterEach(() => { if (originalKey) process.env.OPENAI_API_KEY = originalKey; });

  async function reply(message: string, items: ParsedFoodItem[], records: Record<string, ParsedFoodItem | null>) {
    return runMealAssistant({ message, state: state(items) }, {
      resolveItemNutrition: async ({ item: requested }) => {
        const key = Object.keys(records).find((name) => requested.name.toLowerCase().includes(name));
        const record = key ? records[key] : null;
        return record ? meal([record]) : null;
      },
    });
  }

  it('switches a generic shake to the brand the person names', async () => {
    const shake = item({ food_name: 'Protein shake', unit: 'bottle', calories: 150, confidence_label: 'Estimated', source_type: 'AI_ESTIMATE', userTextSpan: 'a chocolate protein shake' });
    const premier = item({ food_name: 'Premier Protein Chocolate Shake', unit: 'bottle', calories: 160, protein: 30, carbs: 5, fat: 3, source_name: 'Premier Protein', confidence_label: 'Verified' });
    const response = await reply('it was a premier protein', [shake], { premier: premier });
    expect(response.meal.items[0]?.food_name).toBe('Premier Protein Chocolate Shake');
    expect(response.meal.items[0]?.calories).toBe(160);
  });

  it('flags the item when the named brand has no record', async () => {
    const shake = item({ food_name: 'Protein shake', unit: 'bottle', calories: 150, userTextSpan: 'a chocolate protein shake' });
    const response = await reply('it was a premier protein', [shake], {});
    expect(response.meal.items[0]?.confidence_label).toBe('Needs Review');
  });

  it('adds frying fat when "it was fried" has no record', async () => {
    const breast = item({ food_name: 'Grilled chicken breast', quantity: 4, unit: 'oz', calories: 187, protein: 35, fat: 4, normalizedGrams: 113 });
    const response = await reply('it was fried', [breast], {});
    const fried = response.meal.items[0]!;
    expect(fried.food_name).toMatch(/^fried chicken breast/i);
    expect(fried.calories).toBeGreaterThan(250);
    expect(fried.confidence_label).toBe('Estimated');
  });

  it('uses the fried record when the database has one', async () => {
    const breast = item({ food_name: 'Grilled chicken breast', quantity: 4, unit: 'oz', calories: 187, protein: 35, fat: 4, normalizedGrams: 113 });
    const friedRecord = item({ food_name: 'Fried chicken breast', quantity: 4, unit: 'oz', calories: 296, protein: 31, carbs: 11, fat: 14, normalizedGrams: 113 });
    const response = await reply('it was fried', [breast], { 'fried chicken breast': friedRecord });
    expect(response.meal.items[0]?.calories).toBe(296);
  });

  it('scales a drink to the corrected size when no record has it', async () => {
    const macchiato = item({ food_name: 'Starbucks Toasted Gingerbread Cream Grande', unit: 'grande', calories: 250, protein: 10, carbs: 35, fat: 7, source_type: 'OFFICIAL_RESTAURANT', match_type: 'exact_restaurant', confidence_label: 'Verified' });
    const response = await reply('it was venti', [macchiato], {});
    expect(response.meal.items[0]?.calories).toBeGreaterThan(250);
    expect(response.meal.items[0]?.confidence_label).toBe('Estimated');
  });

  it('uses the chain\'s own row for the corrected size', async () => {
    const macchiato = item({ food_name: 'Starbucks Caramel Macchiato Grande', unit: 'grande', calories: 250, protein: 10, carbs: 35, fat: 7, source_type: 'OFFICIAL_RESTAURANT', match_type: 'exact_restaurant', confidence_label: 'Verified' });
    const response = await reply('it was venti', [macchiato], {});
    expect([response.meal.items[0]?.calories, response.meal.items[0]?.confidence_label]).toEqual([310, 'Verified']);
  });

  it('never keeps the old size Verified', async () => {
    const fries = item({ food_name: "McDonald's medium fries", unit: 'medium order', calories: 320, source_type: 'OFFICIAL_RESTAURANT', match_type: 'exact_restaurant', confidence_label: 'Verified' });
    const response = await reply('make it a large', [fries], {});
    // McDonald's publishes the large too, so the new size carries its own row.
    expect([response.meal.items[0]?.calories, response.meal.items[0]?.confidence_label]).toEqual([480, 'Verified']);
    expect(response.meal.items[0]?.food_name).toMatch(/large/i);
  });

  it('flags a chain item when its new size has no menu row', async () => {
    const sandwich = item({ food_name: "Wendy's medium fries", unit: 'medium order', calories: 350, source_type: 'OFFICIAL_RESTAURANT', match_type: 'exact_restaurant', confidence_label: 'Verified' });
    const response = await reply('make it a large', [sandwich], {});
    expect(response.meal.items[0]?.confidence_label).not.toBe('Verified');
  });

  it('keeps the logged amount when a swap names only the food', async () => {
    const white = item({ food_name: 'White rice', quantity: 0.5, unit: 'cup', calories: 103, carbs: 22, normalizedGrams: 79, userTextSpan: '1/2 c of white rice' });
    const brown = item({ food_name: 'Rice, brown, long-grain, cooked', quantity: 1, unit: 'cup', calories: 218, carbs: 46, fat: 2, protein: 5, normalizedGrams: 195 });
    const response = await reply('oops i meant brown rice', [white], { 'brown rice': brown });
    const logged = response.meal.items[0]!;
    expect(logged.food_name).toMatch(/brown/i);
    expect(logged.calories).toBeLessThan(110);
  });

  it('never trusts a swap that lands on a different form of the food', async () => {
    const white = item({ food_name: 'White rice', quantity: 0.5, unit: 'cup', calories: 103, normalizedGrams: 79 });
    const puffed = item({ food_name: 'Brown rice, puffed', quantity: 100, unit: 'g', calories: 377, carbs: 80, normalizedGrams: 100 });
    const response = await reply('oops i meant brown rice', [white], { 'brown rice': puffed });
    expect(['Verified', 'Matched']).not.toContain(response.meal.items[0]?.confidence_label);
  });

  it('counts from the last message when "only had 2" follows a weighed log', async () => {
    const beer = item({ food_name: 'Beer', quantity: 1068, unit: 'g', calories: 459, normalizedGrams: 1068 });
    const response = await runMealAssistant({
      message: 'wait i only had 2',
      state: state([beer]),
      conversationHistory: [{ role: 'user', text: '3 12 oz beers' }],
    } as Parameters<typeof runMealAssistant>[0], {});
    expect(response.meal.items[0]?.calories).toBe(306);
  });

  it('keeps 4 oz when "sorry, baked salmon" replaces 4 oz of chicken', async () => {
    const chicken = item({ food_name: 'Chicken, Breast, Roasted', quantity: 4, unit: 'oz', calories: 187, confidence_label: 'Estimated', source_type: 'AI_ESTIMATE' });
    const salmon = item({ food_name: 'Fish, salmon, baked or broiled', quantity: 1, unit: 'cup', calories: 370, normalizedGrams: 180 });
    const response = await reply('oops i meant baked salmon', [chicken], { salmon });
    expect(response.meal.items[0]?.calories).toBeLessThan(312);
  });
});

