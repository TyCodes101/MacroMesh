import { describe, expect, it, vi } from 'vitest';

import { askAboutUncertainFood, askedPhrase, choiceKey, chosenFoodToRemember, pendingChoicePhrase } from '@/lib/ai/foodChoice';
import type { MealAssistantModelOutput, MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { findLearnedFood } from '@/lib/nutrition/learnedFoods';

import { buildQaContext, buildQaState } from './utils/assistantQaHarness';

const uncertain = "This record may not be the food you named. Check it's the right item before saving.";

const item = (overrides: Partial<ParsedFoodItem> = {}): ParsedFoodItem => ({
  food_name: "McDonald's Cheeseburger", quantity: 1, unit: 'burger', calories: 300, protein: 15, carbs: 32, fat: 13, fiber: 2, sugar: 7, sodium: 720,
  confidence_label: 'Needs Review', review_status: 'required', source_type: 'OFFICIAL_RESTAURANT', source_name: "McDonald's nutrition",
  match_type: 'exact_restaurant', notes: uncertain, is_trusted: false, ...overrides,
});

const response = (items: ParsedFoodItem[], overrides: Partial<MealAssistantResponse> = {}) => ({
  intent: 'log_meal', action: 'log_food', assistant_reply: 'Ready to review.', should_lookup_nutrition: true, should_save_meal: false,
  should_ask_clarification: false, clarification_question: null, confidence: 'medium',
  meal: { items, totals: { calories: 300, protein: 15, carbs: 32, fat: 13, fiber: 0, sugar: 0, sodium: 0 }, confidence_score: 0.5 },
  next_state: { currentMealItems: items, pendingMeal: null, pendingClarification: null, lastAssistantQuestion: null, userCorrections: [], saved: false,
    mealType: 'lunch', userName: null, currentMealText: null, confidenceScore: 0.5, lastAssistantReply: 'Ready to review.' },
  ...overrides,
}) as unknown as MealAssistantResponse;

describe('asking instead of guessing', () => {
  it('asks which one it was, with the other matches as choices, and promises to remember', () => {
    const asked = askAboutUncertainFood(response([item({ alternates: ["McDonald's Quarter Pounder with Cheese", "McDonald's Double Cheeseburger"] })]), 'mcdonalds quarter pounder with cheese');
    expect(asked.assistant_reply).toBe("I'm not sure that's the right mcdonalds quarter pounder with cheese. Was it McDonald's Quarter Pounder with Cheese, McDonald's Double Cheeseburger, or something else? I'll remember your answer for next time.");
    expect(asked.food_choice).toEqual({ askedFor: 'mcdonalds quarter pounder with cheese', options: ["McDonald's Quarter Pounder with Cheese", "McDonald's Double Cheeseburger"] });
    expect(asked.next_state.lastAssistantReply).toBe(asked.assistant_reply);
    expect(pendingChoicePhrase(asked.next_state)).toBe('mcdonalds quarter pounder with cheese');
  });

  it('asks an open question when there are no other matches', () => {
    const asked = askAboutUncertainFood(response([item()]), '2 mcdonalds hash browns');
    expect(asked.assistant_reply).toContain('Which mcdonalds hash browns was it?');
  });

  it('leaves a confident meal, an estimate and a pending question alone', () => {
    const sure = response([item({ confidence_label: 'Verified', notes: null })]);
    expect(askAboutUncertainFood(sure, 'cheeseburger')).toBe(sure);
    const estimate = response([item({ confidence_label: 'Estimated', notes: 'Estimated.' })]);
    expect(askAboutUncertainFood(estimate, 'burger')).toBe(estimate);
    const pending = response([item()]);
    pending.next_state.pendingClarification = 'How many?';
    expect(askAboutUncertainFood(pending, 'burger')).toBe(pending);
  });

  it('uses only the words for that food in a longer message', () => {
    expect(askedPhrase(item({ userTextSpan: '2 mcdonalds hash browns' }), 'for lunch i had 2 mcdonalds hash browns and a coke', 2)).toBe('mcdonalds hash browns');
  });

  it("quotes the person's words, not a span rebuilt from the record", () => {
    const rebuilt = item({ userTextSpan: "1 burger McDonald's Cheeseburger", matched_query: 'mcdonalds quarter pounder' });
    expect(askedPhrase(rebuilt, 'a mcdonalds quarter pounder and a large coke', 2)).toBe('mcdonalds quarter pounder');
  });

  it('keeps a save acknowledgment instead of asking about a saved meal', () => {
    const saved = response([item()], { assistant_reply: 'Saved.', should_save_meal: true });
    expect(askAboutUncertainFood(saved, 'save')).toBe(saved);
    const done = response([item()]);
    const savedState = { ...done, next_state: { ...done.next_state, saved: true } };
    expect(askAboutUncertainFood(savedState, 'save')).toBe(savedState);
  });
});

describe('remembering the answer', () => {
  const picked = item({ food_name: "McDonald's Quarter Pounder with Cheese", calories: 520, protein: 30, carbs: 42, fat: 26, confidence_label: 'Verified', notes: null, is_trusted: true });

  it('remembers the picked database food under the words they used, scoped to the brand', () => {
    const food = chosenFoodToRemember('mcdonalds quarter pounder with cheese', [item()], [picked]);
    expect(food).toMatchObject({ matchKey: 'mcdonald quarter pounder with cheese', foodName: "McDonald's Quarter Pounder with Cheese", calories: 520 });
    // Next time: the parser names it with the brand split out, and the remembered food carries that brand.
    expect(findLearnedFood({ name: 'quarter pounder with cheese', brand: "McDonald's", quantity: 1, unit: null }, [food!])?.foodName).toBe("McDonald's Quarter Pounder with Cheese");
    expect(findLearnedFood({ name: "McDonald's quarter pounder with cheese", brand: "McDonald's", quantity: 1, unit: null }, [food!])).not.toBeNull();
    // Another chain's quarter pounder isn't this one.
    expect(findLearnedFood({ name: 'quarter pounder with cheese', brand: 'Burger King', quantity: 1, unit: null }, [food!])).toBeNull();
  });

  it('remembers a brand-less answer for brand-less words', () => {
    const chickFilA = item({ food_name: 'Chick-fil-A Chicken Sandwich', calories: 420, protein: 29, carbs: 41, fat: 18, confidence_label: 'Verified', notes: null });
    const food = chosenFoodToRemember('chicken sandwich', [item({ food_name: "McDonald's McChicken" })], [chickFilA]);
    expect(food?.matchKey).toBe('chicken sandwich');
    expect(findLearnedFood({ name: 'chicken sandwich', brand: null, quantity: 1, unit: null }, [food!])?.foodName).toBe('Chick-fil-A Chicken Sandwich');
  });

  it.each([
    ['an AI estimate', { source_type: 'AI_ESTIMATE' as const, confidence_label: 'Estimated' as const }],
    ['a still-uncertain record', { confidence_label: 'Needs Review' as const, notes: uncertain }],
    ['implausible numbers', { calories: 9000 }],
    ['a different kind of food', { food_name: 'Garden Salad' }],
  ])('never remembers %s', (_label, overrides) => {
    expect(chosenFoodToRemember('quarter pounder with cheese', [item()], [{ ...picked, ...overrides }])).toBeNull();
  });

  it('needs an open question to answer', () => {
    expect(chosenFoodToRemember('quarter pounder with cheese', [item({ confidence_label: 'Verified', notes: null })], [picked])).toBeNull();
  });

  it('keys keep the brand in one spelling and drop plurals', () => {
    expect(choiceKey('mcdonalds hash browns')).toBe('mcdonald hash brown');
    expect(choiceKey('mcd hash browns')).toBe(choiceKey("McDonald's hash browns"));
    // Each chain's answer is its own memory: one can't overwrite the other.
    expect(choiceKey('mcdonalds chicken sandwich')).not.toBe(choiceKey('chick fil a chicken sandwich'));
  });

  it('never remembers a neighbour when the questioned food was removed or items moved', () => {
    const vanilla = item({ food_name: 'Premier Protein Vanilla Shake', calories: 160, protein: 30, carbs: 5, fat: 3, confidence_label: 'Verified', notes: null });
    const questioned = item({ food_name: 'Premier Protein Chocolate Shake' });
    // "remove the first one": the vanilla shake moves into the questioned slot.
    expect(chosenFoodToRemember('chocolate protein shake', [questioned, vanilla], [vanilla])).toBeNull();
    // Same length but another item changed too: not a clean answer.
    expect(chosenFoodToRemember('quarter pounder with cheese', [item(), vanilla], [picked, item({ food_name: 'Fries', confidence_label: 'Verified', notes: null })])).toBeNull();
    // The questioned food unchanged: nothing was answered.
    expect(chosenFoodToRemember('quarter pounder with cheese', [item()], [item({ confidence_label: 'Verified', notes: null })])).toBeNull();
  });
});

describe('next time', () => {
  it('logs the remembered food for the same words, without a database lookup', async () => {
    const remembered = chosenFoodToRemember('mcdonalds quarter pounder with cheese', [item()], [item({
      food_name: "McDonald's Quarter Pounder with Cheese", calories: 520, protein: 30, carbs: 42, fat: 26, confidence_label: 'Verified', notes: null,
    })])!;
    const decision: MealAssistantModelOutput = {
      intent: 'new_food_item', action: 'add_food', assistant_reply: 'Got it.', corrections: [], contains_food_to_log: true,
      items: [{ name: 'quarter pounder with cheese', brand: "McDonald's", quantity: 1, unit: null, modifiers: [], action: 'add', estimate: null }],
      should_lookup_nutrition: true, should_save_meal: false, should_ask_clarification: false, clarification_question: null, confidence: 'high',
    };
    const lookup = vi.fn(async () => null);
    const response = await runMealAssistant({ message: 'mcdonalds quarter pounder with cheese', state: buildQaState(), context: buildQaContext() }, {
      classify: vi.fn(async () => decision),
      resolveItemNutrition: lookup,
      generateAssistantReply: vi.fn(async () => null),
      learnedFoods: [remembered],
    });
    expect(response.meal.items).toHaveLength(1);
    expect(response.meal.items[0]).toMatchObject({ food_name: "McDonald's Quarter Pounder with Cheese", calories: 520, source_name: 'Your saved version' });
    expect(lookup).not.toHaveBeenCalled();
  });
});

describe('alternateFoodNames', () => {
  const result = (name: string, overrides: Record<string, unknown> = {}) => ({
    id: name, name, brand: null, restaurant: "McDonald's", sourceLabel: 'Restaurant verified', sourceType: 'OFFICIAL_RESTAURANT', sourceName: null,
    providerId: null, servingQuantity: 1, servingUnit: 'serving', calories: 300, protein: 15, carbs: 30, fat: 12, barcode: null, mealType: 'lunch',
    confidenceScore: 0.8, estimated: false, needsReview: false, reason: null, sourceReusableMealId: null,
    items: [item({ food_name: name, confidence_label: 'Matched', match_type: 'fuzzy_restaurant', notes: null })], ...overrides,
  }) as never;

  it('offers up to three other checked records, never estimates, flagged records or duplicates', async () => {
    const { alternateFoodNames } = await import('@/lib/food-intelligence/engine');
    expect(alternateFoodNames(result('Cheeseburger'), [
      result('Double Cheeseburger'), result('Cheeseburger'), result('Guess', { estimated: true }), result('Flagged', { needsReview: true }),
      result('McDouble'), result('Quarter Pounder with Cheese'), result('Big Mac'),
    ])).toEqual(["McDonald's Double Cheeseburger", "McDonald's McDouble", "McDonald's Quarter Pounder with Cheese"]);
  });

  it('offers nothing when the top record is an exact verified match', async () => {
    const { alternateFoodNames } = await import('@/lib/food-intelligence/engine');
    const exact = result('Big Mac', { items: [item({ food_name: 'Big Mac', confidence_label: 'Verified', match_type: 'exact_restaurant', notes: null })] });
    expect(alternateFoodNames(exact, [result('McDouble')])).toEqual([]);
  });
});

it('does not turn an edit into a food name or erase the original warning', () => {
  const meal = response([item({food_name:'Yogurt'}), item({food_name:'Blueberries',confidence_label:'Estimated'})], {
    intent:'quantity_change', assistant_reply:'Updated blueberries to 100 g.',
  });
  expect(askAboutUncertainFood(meal, 'change the blueberries to 100g')).toBe(meal);
  expect(meal.meal.items[0].review_status).toBe('required');
});

describe('a name with two common meanings (USDA table)', () => {
  it('asks "hot dog on a bun or without", applies the pick to that food only, and remembers it', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('USDA_FDC_API_KEY', '');
    const first = await runMealAssistant({ message: '2 hot dogs', state: buildQaState() }, { saveMeal: async () => undefined });
    const asked = askAboutUncertainFood(first, '2 hot dogs');
    expect(asked.food_choice?.options).toEqual(['Hot dog on a bun', 'Hot dog without a bun']);
    expect(asked.assistant_reply).toMatch(/I'll remember your answer/);

    const answered = await runMealAssistant({ message: 'Hot dog on a bun', state: asked.next_state }, { saveMeal: async () => undefined });
    expect(answered.meal.items).toHaveLength(1);
    expect(answered.meal.items[0]).toMatchObject({ food_name: 'Hot dog on a bun', quantity: 2, confidence_label: 'Estimated' });
    expect(answered.meal.items[0]!.notes).toMatch(/USDA FoodData Central/);

    const remembered = chosenFoodToRemember(pendingChoicePhrase(asked.next_state)!, asked.next_state.currentMealItems, answered.meal.items);
    expect(remembered).toMatchObject({ matchKey: 'hot dog', foodName: 'Hot dog on a bun' });
    vi.unstubAllEnvs();
  });
});

// Live 2026-12-21: "Which 8.4 oz red bull was it?" and "Which glass of 2% milk, 1 cup was it?" asked with
// nothing to pick from, over records that were plainly the food named.
describe('no open question over a record that names the food', () => {
  it.each([
    ['an 8.4 oz red bull', 'Red bull energy drink'],
    ['glass of 2% milk, 1 cup', 'Milk, reduced fat (2%)'],
    ['a cup of black coffee', 'Coffee, brewed'],
  ])('%s', (message, foodName) => {
    const flagged = response([item({ food_name: foodName, source_type: 'GENERIC_REFERENCE' })]);
    const result = askAboutUncertainFood(flagged, message);
    expect(result.assistant_reply).not.toMatch(/was it\?/);
    expect(result.meal.items[0]!.confidence_label).toBe('Needs Review');
  });

  it('still asks when the record misses a food word', () => {
    const asked = askAboutUncertainFood(response([item({ food_name: 'Coffee, brewed' })]), 'a cup of iced mocha coffee');
    expect(asked.assistant_reply).toMatch(/was it\?/);
  });
});
