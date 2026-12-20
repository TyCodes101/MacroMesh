import { afterEach, describe, expect, it, vi } from 'vitest';

import { normalizeParsedMealResponse } from '@/lib/ai/normalize';
import type { MealAssistantModelOutput, MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import type { ParsedFoodItem, ParsedMealResponse } from '@/lib/ai/types';
import { lookupNutrition } from '@/lib/nutrition/nutritionLookup';
import type { NutritionLookupProvider } from '@/lib/nutrition/types';

const allowedVerificationLabels = ['Verified', 'Matched', 'Estimated', 'Needs Review'];

function buildState(overrides?: Partial<MealAssistantState>): MealAssistantState {
  return {
    currentMealItems: [],
    pendingClarification: null,
    lastAssistantQuestion: null,
    userCorrections: [],
    saved: false,
    mealType: 'lunch',
    userName: 'Tyler Cox',
    currentMealText: null,
    confidenceScore: 0.82,
    sourceReusableMealId: null,
    editingMealId: null,
    ...overrides,
  };
}

function buildDecision(overrides?: Partial<MealAssistantModelOutput>): MealAssistantModelOutput {
  return {
    intent: 'new_food_item',
    assistant_reply: 'Got it.',
    items: [],
    corrections: [],
    should_lookup_nutrition: false,
    should_save_meal: false,
    should_ask_clarification: false,
    clarification_question: null,
    confidence: 'high',
    ...overrides,
  };
}

function buildItem(overrides: Partial<ParsedFoodItem>): ParsedFoodItem {
  return {
    food_name: 'Food item',
    quantity: 1,
    unit: 'serving',
    calories: 100,
    protein: 5,
    carbs: 10,
    fat: 3,
    fiber: 0,
    sugar: 0,
    sodium: 0,
    notes: null,
    is_trusted: true,
    source_type: 'GENERIC_REFERENCE',
    source_name: 'Test nutrition source',
    confidence_label: 'Matched',
    matched_query: null,
    original_user_text: null,
    provider_used: null,
    used_ai_fallback: false,
    catalog_food_id: null,
    ...overrides,
  };
}

function buildMeal(items: ParsedFoodItem[], confidenceScore = 0.84): ParsedMealResponse {
  return normalizeParsedMealResponse({
    needs_clarification: false,
    clarifying_question: null,
    meal_type: 'snack',
    confidence_score: confidenceScore,
    items,
  });
}

function buildClarification(question: string): ParsedMealResponse {
  return normalizeParsedMealResponse({
    needs_clarification: true,
    clarifying_question: question,
    meal_type: 'snack',
    confidence_score: 0.35,
    items: [],
  });
}

function provider(id: string, response: ParsedMealResponse | null): NutritionLookupProvider {
  return {
    id,
    lookup: vi.fn(() => response),
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('nutrition accuracy engine', () => {
  it('does_not_match_quest_protein_chips_to_generic_chips', async () => {
    const genericChips = buildMeal([
      buildItem({
        food_name: 'Potato chips',
        calories: 160,
        protein: 2,
        carbs: 15,
        fat: 10,
        source_name: 'Generic nutrition reference',
        confidence_label: 'Matched',
      }),
    ]);
    const questChips = buildMeal([
      buildItem({
        food_name: 'Quest BBQ Protein Chips',
        quantity: 1,
        unit: 'bag',
        calories: 140,
        protein: 19,
        carbs: 5,
        fat: 5,
        source_name: 'Quest nutrition reference',
        confidence_label: 'Verified',
        match_type: 'exact_branded',
      }),
    ], 0.95);

    const response = await lookupNutrition(
      { text: 'Quest Protein Chips', mealType: 'snack' },
      { providers: [provider('generic-first', genericChips), provider('quest-second', questChips)] },
    );

    expect(response?.needs_clarification).toBe(false);
    expect(response?.items[0]).toMatchObject({
      food_name: 'Quest BBQ Protein Chips',
      protein: 19,
      confidence_label: 'Verified',
    });
  });

  it.each([
    ['Skittles', 'Snickers Bar', 'Skittles'],
    ['Coke Zero', 'Coca-Cola Classic', 'Coke Zero'],
    ['McDouble', 'Generic hamburger', "McDonald's"],
    ['Fairlife Protein Shake', 'Whole milk', 'Fairlife'],
  ])('rejects unsafe substitution for %s', async (query, unsafeName, expectedClarificationText) => {
    const unsafeResponse = buildMeal([
      buildItem({
        food_name: unsafeName,
        calories: query === 'Coke Zero' ? 140 : 250,
        protein: query === 'Fairlife Protein Shake' ? 4 : 6,
        carbs: query === 'Coke Zero' ? 39 : 30,
        fat: query === 'Coke Zero' ? 0 : 10,
        source_name: 'Generic nutrition reference',
        confidence_label: 'Matched',
      }),
    ]);

    const response = await lookupNutrition(
      { text: query, mealType: 'snack' },
      { providers: [provider('unsafe', unsafeResponse)] },
    );

    expect(response).toMatchObject({
      needs_clarification: true,
      items: [],
    });
    expect(response?.clarifying_question).toMatch(new RegExp(expectedClarificationText, 'i'));
  });

  it.each(['chips', 'protein shake', 'salad', 'bowl', 'sandwich', 'fries'])(
    'requires clarification for ambiguous %s before nutrition is presented',
    async (query) => {
      const response = await lookupNutrition({ text: query, mealType: 'snack' });

      expect(response).toMatchObject({
        needs_clarification: true,
        items: [],
      });
      expect(response?.clarifying_question).toMatch(/which|what|brand|restaurant|serving|size|how much/i);
    },
  );

  it('rejects a protein product with implausibly low protein', async () => {
    const weakProteinShake = buildMeal([
      buildItem({
        food_name: 'Fairlife Protein Shake',
        calories: 150,
        protein: 4,
        carbs: 12,
        fat: 8,
        source_name: 'Fairlife nutrition reference',
        confidence_label: 'Verified',
      }),
    ]);

    const response = await lookupNutrition(
      { text: 'Fairlife Protein Shake', mealType: 'snack' },
      { providers: [provider('bad-protein', weakProteinShake)] },
    );

    expect(response).toMatchObject({
      needs_clarification: true,
      items: [],
    });
    expect(response?.clarifying_question).toMatch(/protein|macros|exact/i);
  });

  it('rejects macro totals that do not roughly align with calories', async () => {
    const impossibleMacros = buildMeal([
      buildItem({
        food_name: 'Granola bar',
        calories: 100,
        protein: 30,
        carbs: 30,
        fat: 30,
        source_name: 'Generic nutrition reference',
        confidence_label: 'Matched',
      }),
    ]);

    const response = await lookupNutrition(
      { text: 'granola bar', mealType: 'snack' },
      { providers: [provider('macro-conflict', impossibleMacros)] },
    );

    expect(response).toMatchObject({
      needs_clarification: true,
      items: [],
    });
    expect(response?.clarifying_question).toMatch(/macros|calories|serving/i);
  });

  it('returns only verification labels from the resolver', async () => {
    const response = await lookupNutrition(
      { text: 'banana', mealType: 'snack' },
      {
        providers: [
          provider('database-match', buildMeal([
            buildItem({
              food_name: 'Banana',
              calories: 105,
              protein: 1,
              carbs: 27,
              fat: 0,
              source_name: 'USDA FoodData Central',
              // @ts-expect-error The test intentionally exercises an unsupported provider label.
              confidence_label: 'High confidence',
            }),
          ])),
        ],
      },
    );

    expect(response?.items[0]?.confidence_label).toBe('Matched');
    expect(allowedVerificationLabels).toContain(response?.items[0]?.confidence_label);
  });

  it('preserves review-before-save when lookup requires clarification', async () => {
    const classify = vi.fn().mockResolvedValue(buildDecision({
      intent: 'new_food_item',
      assistant_reply: 'I can save that.',
      should_lookup_nutrition: true,
      should_save_meal: true,
      items: [{ name: 'chips', brand: null, quantity: 1, unit: 'serving', modifiers: [], action: 'add' }],
    }));
    const resolveItemNutrition = vi.fn().mockResolvedValue(buildClarification('Which chips and serving size should I use?'));
    const saveMeal = vi.fn().mockResolvedValue(undefined);

    const response = await runMealAssistant(
      { message: 'chips, save it', state: buildState() },
      { classify, resolveItemNutrition, saveMeal },
    );

    expect(response.should_ask_clarification).toBe(true);
    expect(response.next_state.pendingClarification).toMatch(/chips/i);
    expect(response.next_state.saved).toBe(false);
    expect(saveMeal).not.toHaveBeenCalled();
  });
});
describe('generic food identity safety', () => {
  it.each([
    ['smoked salmon', 'chicken breast'],
    ['roasted almonds', 'banana'],
    ['plain yogurt', 'plain tomato soup'],
    ['chicken soup', 'tomato soup'],
    ['chocolate milk', 'plain milk'],
    ['green bell peppers', 'Peppers, sweet, green, raw'],
  ])('does not return an candidate lacking name evidence for %s', async (query, candidate) => {
    const response = await lookupNutrition(
      { text: query, mealType: 'snack' },
      { providers: [provider('unrelated', buildMeal([buildItem({ food_name: candidate, original_user_text: query, matched_query: query })]))] },
    );
    expect(response).toMatchObject({ needs_clarification: true, items: [] });
    expect(response?.clarifying_question).toBe('I could not validate a match for that food. Can you give another name or a nutrition label?');
  });
});
it.each([
  ['roasted almonds', 'Almonds, dry roasted, without salt'],
  ['plain yogurt', 'Yogurt, plain, whole milk'],
  ['green peppers', 'Peppers, sweet, green, raw'],
  ['apples', 'Apple, raw'],
  ['berries', 'Berry, raw'],
  ['tomatoes', 'Tomato, red, raw'],
  ['eggs', 'Egg, whole, raw'],
])('retains reordered matches for %s', async (query, candidate) => {
  const response = await lookupNutrition(
    { text: query, mealType: 'snack' },
    { providers: [provider('matching', buildMeal([buildItem({ food_name: candidate })]))] },
  );
  expect(response?.needs_clarification).toBe(false);
  expect(response?.items[0]?.food_name).toBe(candidate);

});
it('clarifies when a multi-item candidate misses a requested food', async () => { const response = await lookupNutrition({ text: 'apple and banana', mealType: 'snack' }, { providers: [provider('partial', buildMeal([buildItem({ food_name: 'Apple, raw' }), buildItem({ food_name: 'Yogurt, plain' })]))] }); expect(response).toMatchObject({ needs_clarification: true, items: [] }); });
it('retains a complete reordered multi-item match', async () => { const response = await lookupNutrition({ text: 'apple and banana', mealType: 'snack' }, { providers: [provider('matching', buildMeal([buildItem({ food_name: 'Banana, raw' }), buildItem({ food_name: 'Apple, raw' })]))] }); expect(response?.needs_clarification).toBe(false); expect(response?.items).toHaveLength(2); });
it('clarifies when a multi-item candidate loses explicit counts', async () => { const response = await lookupNutrition({ text: '2 apples and 3 bananas', mealType: 'snack' }, { providers: [provider('wrong-counts', buildMeal([buildItem({ food_name: 'Apple, raw', quantity: 1 }), buildItem({ food_name: 'Banana, raw', quantity: 1 })]))] }); expect(response).toMatchObject({ needs_clarification: true, items: [] }); });
it('clarifies unverified multi-item household measures', async () => { const response = await lookupNutrition({ text: 'a cup of oats and yogurt', mealType: 'snack' }, { providers: [provider('unverified', buildMeal([buildItem({ food_name: 'Oats, cooked' }), buildItem({ food_name: 'Yogurt, plain' })]))] }); expect(response).toMatchObject({ needs_clarification: true, items: [], clarifying_question: 'I could not verify the amount for each food. Can you log each item separately with its amount?' }); });
it('clarifies when a single-item candidate loses an explicit count', async () => { const response = await lookupNutrition({ text: '3 apples', mealType: 'snack' }, { providers: [provider('unverified', buildMeal([buildItem({ food_name: 'Apples, raw', quantity: 1 })]))] }); expect(response).toMatchObject({ needs_clarification: true, items: [] }); });
it('clarifies when a quantified multi-food request collapses into one candidate', async () => { const response = await lookupNutrition({ text: '2 apples and 3 bananas', mealType: 'snack' }, { providers: [provider('unverified', buildMeal([buildItem({ food_name: 'Apples and bananas', quantity: 1 })]))] }); expect(response).toMatchObject({ needs_clarification: true, items: [] }); });
it('clarifies a bare count with an unrelated unit even when the number matches', async () => { const response = await lookupNutrition({ text: '3 apples', mealType: 'snack' }, { providers: [provider('unverified', buildMeal([buildItem({ food_name: 'Apples, raw', quantity: 3, unit: 'g' })]))] }); expect(response).toMatchObject({ needs_clarification: true, items: [] }); });
it('retains a bare count with a matching food unit', async () => { const response = await lookupNutrition({ text: '3 apples', mealType: 'snack' }, { providers: [provider('matching', buildMeal([buildItem({ food_name: 'Apples, raw', quantity: 3, unit: 'apple' })]))] }); expect(response?.needs_clarification).toBe(false); expect(response?.items[0]?.quantity).toBe(3); });
it('clarifies an unverified count in conversational input', async () => { const response = await lookupNutrition({ text: 'I had three apples', mealType: 'snack' }, { providers: [provider('unverified', buildMeal([buildItem({ food_name: 'Apples, raw', quantity: 1 })]))] }); expect(response).toMatchObject({ needs_clarification: true, items: [] }); });
it('does not treat an adjective as a count unit', async () => { const response = await lookupNutrition({ text: '3 green apples', mealType: 'snack' }, { providers: [provider('unverified', buildMeal([buildItem({ food_name: 'Green apples, raw', quantity: 3, unit: 'green' })]))] }); expect(response).toMatchObject({ needs_clarification: true, items: [] }); });
it('clarifies spelled-out quantified components collapsed into one candidate', async () => { const response = await lookupNutrition({ text: 'three apples and two bananas', mealType: 'snack' }, { providers: [provider('unverified', buildMeal([buildItem({ food_name: 'Apples and bananas', quantity: 1 })]))] }); expect(response).toMatchObject({ needs_clarification: true, items: [] }); });
it('clarifies independently quantified foods joined by with', async () => { const response = await lookupNutrition({ text: '2 apples with 3 bananas', mealType: 'snack' }, { providers: [provider('unverified', buildMeal([buildItem({ food_name: 'Apples and bananas', quantity: 2, unit: 'banana' })]))] }); expect(response).toMatchObject({ needs_clarification: true, items: [] }); });
it('does not interpret a percent in a food name as a second amount', async () => { const response = await lookupNutrition({ text: '2% milk', mealType: 'snack' }, { providers: [provider('matching', buildMeal([buildItem({ food_name: 'Milk, 2%', quantity: 1, unit: 'serving' })]))] }); expect(response?.needs_clarification).toBe(false); });
const testBasis = { type: 'per_100g', provider_quantity: 100, provider_unit: 'g', provider_weight_grams: 100, scale_factor: 2, base_nutrition: { calories: 100, protein: 5, carbs: 10, fat: 3, fiber: 0, sugar: 0, sodium: 0 } } as const;
it('clarifies when returned nutrients contradict their recorded basis', async () => { const item = buildItem({ food_name: 'Oats, raw', quantity: 200, unit: 'g', nutrition_basis: testBasis }); const response = await lookupNutrition({ text: '200 g oats', mealType: 'snack' }, { providers: [provider('basis', buildMeal([item]))] }); expect(response).toMatchObject({ needs_clarification: true, items: [] }); });
it('accepts nutrients consistent with their recorded basis', async () => { const item = buildItem({ food_name: 'Oats, raw', quantity: 200, unit: 'g', calories: 200, protein: 10, carbs: 20, fat: 6, nutrition_basis: testBasis }); const response = await lookupNutrition({ text: '200 g oats', mealType: 'snack' }, { providers: [provider('basis', buildMeal([item]))] }); expect(response?.needs_clarification).toBe(false); });
it('clarifies when a self-consistent basis uses the wrong weight factor', async () => { const item = buildItem({ food_name: 'Oats, raw', quantity: 200, unit: 'g', nutrition_basis: { ...testBasis, scale_factor: 1 } }); const response = await lookupNutrition({ text: '200 g oats', mealType: 'snack' }, { providers: [provider('basis', buildMeal([item]))] }); expect(response).toMatchObject({ needs_clarification: true, items: [] }); });
it('prefers a consistent candidate over a higher-scored inconsistent basis', async () => { const bad = buildItem({ food_name: 'Oats, raw', quantity: 200, unit: 'g', nutrition_basis: testBasis }); const good = buildItem({ food_name: 'Oats, raw', quantity: 200, unit: 'g', calories: 200, protein: 10, carbs: 20, fat: 6, nutrition_basis: testBasis }); const response = await lookupNutrition({ text: '200 g oats', mealType: 'snack' }, { providers: [provider('local-bad', buildMeal([bad])), provider('other', buildMeal([good]))] }); expect(response).toMatchObject({ needs_clarification: false, items: [{ calories: 200 }] }); });
it('accepts a compatible converted weight basis', async () => { const item = buildItem({ food_name: 'Oats, raw', quantity: 2, unit: 'oz', calories: 56.7, protein: 2.83, carbs: 5.67, fat: 1.7, nutrition_basis: { ...testBasis, scale_factor: 0.56699 } }); const response = await lookupNutrition({ text: '2 oz oats', mealType: 'snack' }, { providers: [provider('basis', buildMeal([item]))] }); expect(response).toMatchObject({ needs_clarification: false, items: [{ unit: 'oz' }] }); });
it('does not hide a doubled small weight factor behind absolute tolerance', async () => { const item = buildItem({ food_name: 'Oats, raw', quantity: 1, unit: 'g', calories: 2, protein: 0.1, carbs: 0.2, fat: 0.06, nutrition_basis: { ...testBasis, scale_factor: 0.02 } }); const response = await lookupNutrition({ text: '1 g oats', mealType: 'snack' }, { providers: [provider('basis', buildMeal([item]))] }); expect(response).toMatchObject({ needs_clarification: true, items: [] }); });
it('retains a correctly scaled small weight', async () => { const item = buildItem({ food_name: 'Oats, raw', quantity: 1, unit: 'g', calories: 1, protein: 0.05, carbs: 0.1, fat: 0.03, nutrition_basis: { ...testBasis, scale_factor: 0.01 } }); const response = await lookupNutrition({ text: '1 g oats', mealType: 'snack' }, { providers: [provider('basis', buildMeal([item]))] }); expect(response).toMatchObject({ needs_clarification: false, items: [{ calories: 1 }] }); });
it('clarifies when a candidate total contradicts its items', async () => { const item = buildItem({ food_name: 'Oats, raw', calories: 100, protein: 5, carbs: 10, fat: 3 }); const meal = buildMeal([item]); const response = await lookupNutrition({ text: 'oats', mealType: 'snack' }, { providers: [provider('totals', { ...meal, totals: { ...meal.totals, calories: 999 } })] }); expect(response).toMatchObject({ needs_clarification: true, items: [] }); });
it('accepts small total rounding differences', async () => { const item = buildItem({ food_name: 'Oats, raw', calories: 100, protein: 5, carbs: 10, fat: 3 }); const meal = buildMeal([item]); const response = await lookupNutrition({ text: 'oats', mealType: 'snack' }, { providers: [provider('totals', { ...meal, totals: { ...meal.totals, calories: 100.01 } })] }); expect(response).toMatchObject({ needs_clarification: false }); });
it.each(['protein', 'carbs', 'fat', 'fiber', 'sugar', 'sodium'] as const)('clarifies when total %s contradicts its items', async (key) => { const item = buildItem({ food_name: 'Oats, raw', calories: 100, protein: 5, carbs: 10, fat: 3 }); const meal = buildMeal([item]); const response = await lookupNutrition({ text: 'oats', mealType: 'snack' }, { providers: [provider('totals', { ...meal, totals: { ...meal.totals, [key]: meal.totals[key] + 100 } })] }); expect(response).toMatchObject({ needs_clarification: true, items: [], clarifying_question: 'The nutrition total did not match the items. Can you confirm the foods and portions?' }); });
it('prefers consistent meal totals over a higher-scored contradiction', async () => { const item = buildItem({ food_name: 'Oats, raw', calories: 100, protein: 5, carbs: 10, fat: 3 }); const meal = buildMeal([item]); const bad = { ...meal, totals: { ...meal.totals, calories: 999 } }; const response = await lookupNutrition({ text: 'oats', mealType: 'snack' }, { providers: [provider('local-bad', bad), provider('other', meal)] }); expect(response).toMatchObject({ needs_clarification: false, totals: { calories: 100 } }); });