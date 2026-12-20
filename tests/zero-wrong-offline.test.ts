import { describe, expect, it } from 'vitest';
import { finalizeFoodItem } from '@/lib/nutrition/trust/finalize';
import { modifierMiss, restaurantItemMiss, sizeMiss, statedCountMiss } from '@/lib/nutrition/trust/restaurantIdentity';
import { fallbackNamesOtherFood } from '@/lib/nutrition/fallbackIdentity';
import { detectKnownFoodEstimates } from '@/lib/nutrition/knownFoodFallback';
import { dropWholeMessageEstimates, isMissedFoodRow, noteMissingFoods } from '@/lib/ai/missingFoods';
import { parseSizeOnlyCorrection } from '@/lib/ai/mealContract';
import type { MealAssistantResponse } from '@/lib/ai/mealAssistantSchema';
import { createReadyPendingMeal } from '@/lib/ai/mealPendingState';
import { buildQaState, createQaItem } from './utils/assistantQaHarness';

// Cases from the route-level offline corpus (npm run qa:corpus); ids in the test names.
describe('chain size the person named', () => {
  it.each([
    ['Starbucks Caramel Macchiato Grande', 'grande', 'starbucks venti caramel macchiato', true], // cc0331
    ['Starbucks Caramel Macchiato Grande', 'grande', 'starbucks tall caramel macchiato', true], // cc0334
    ["McDonald's medium fries", 'medium order', 'medium fries from mcdonalds, oops, small not medium', true], // cc0887
    ['Starbucks Caffe Latte Grande', 'grande', 'starbucks grande latte', false],
    ['Starbucks Caffe Latte Tall', 'tall', 'grande latte from starbucks, make it a tall', false],
    ["McDonald's medium fries", 'medium order', 'medium fries and a small coke', false],
    ['Subway Turkey 6-Inch', 'sub', 'footlong turkey sub from subway', true],
  ])('%s for "%s"', (name, unit, said, miss) => {
    const message = said.split(', ').slice(1).join(', ') || said;
    expect(sizeMiss(name, unit, said, null, message)).toBe(miss);
  });
});

describe('chain item words the person said', () => {
  it.each([
    ['Taco Bell Crunchy Taco', 'two taco bell bean burritos', true], // cc0336: the chain's name doesn't say "taco"
    ['Starbucks Caffe Latte Grande', 'it was grande pumpkin spice latte from starbucks', true], // cc0933
    ['Chick-fil-A Waffle Fries', 'chick-fil-a medium waffle potato fries', false],
    ["McDonald's small fries", "small mcdonald's french fries", false],
    ['Burger King Whopper', 'burger king whpper', false],
    ['Taco Bell Crunchy Taco', 'two taco bell cunchy tacos', false],
  ])('%s for "%s"', (name, said, miss) => {
    expect(restaurantItemMiss(name, said) || modifierMiss(name, said)).toBe(miss);
  });
});

describe('chain item count the person said', () => {
  it.each([
    ['Chick-fil-A Nuggets', 8, 'nuggets', '12 count chick fil a nuggets', true], // cc0289
    ['Chick-fil-A Chicken Sandwich', 1, 'sandwich', '2 chick fil a sandwiches', true], // cc0338
    ['Chick-fil-A Chicken Sandwich', 0.5, 'sandwich', 'dinner: 2 chick fil a sandwiches, and half a cup of low fat cottage cheese', true], // cc0696
    ['Panda Express Chow Mein', 3, 'side', 'dinner: three slices of pepperoni pizza + side of chow mein from panda express', true], // cc0650
    ['Taco Bell Crunchy Taco', 2, 'taco', '2 taco bell crunchy tacos', false],
    ['Chick-fil-A Nuggets', 8, 'nuggets', '8 count chick fil a nuggets', false],
    ['Subway Turkey 6-Inch', 1, 'sub', '6 inch turkey sub from subway', false],
    ['Chick-fil-A Chicken Sandwich', 2, 'sandwich', 'for lunch i had 2 chick fil a sandwiches', false],
  ])('%s x%s %s for "%s"', (name, quantity, unit, said, miss) => {
    expect(statedCountMiss(name, quantity, unit, said)).toBe(miss);
  });
});

describe('common-food fallback keeps only the food named', () => {
  it.each([
    ['Chicken', 'chicken pot pie', true],
    ['Milk', 'cup of unsweetened almond milk', true],
    ['Oatmeal', '1 cup oat milk original', true],
    ['Butter', '2 nutter butter cookies', true],
    ['Rice', 'rice krispies treat', true],
    ['Potatoes', '1 baked sweet potato', true],
    ['Chicken', 'chicken cup noodles', true],
    ['Milk', '1 cup milk', false],
    ['Burger', 'burger fries and soda', false],
    ['Premier Protein Shake', 'premier protein chocolate shake', false],
  ])('%s for "%s"', (name, said, other) => {
    expect(fallbackNamesOtherFood({ food_name: name, source_type: 'GENERIC_REFERENCE' }, said)).toBe(other);
  });

  it('logs egg whites as egg whites, not whole eggs', () => {
    expect(detectKnownFoodEstimates('6 egg whites').map((i) => [i.food_name, i.quantity, i.calories])).toEqual([['Egg whites', 6, 102]]);
    expect(detectKnownFoodEstimates('1 cup egg white').map((i) => [i.food_name, i.calories])).toEqual([['Egg whites', 126]]);
    expect(detectKnownFoodEstimates('four egg whites and 2 eggs').map((i) => [i.food_name, i.quantity])).toEqual([['Egg whites', 4], ['Eggs', 2]]);
  });
});

describe('size corrections', () => {
  it('reads "oops, small not medium" as small', () => {
    expect(parseSizeOnlyCorrection('oops, small not medium')).toBe('small');
    expect(parseSizeOnlyCorrection('oops, venti not grande')).toBe('venti');
  });
});

function response(items: ReturnType<typeof createQaItem>[], message: string): MealAssistantResponse {
  const state = createReadyPendingMeal({ state: buildQaState({ currentMealItems: items }), items, rawText: message });
  return {
    intent: 'new_food_item', action: 'add_food', assistant_reply: 'Ready to review.', items: [], corrections: [],
    contains_food_to_log: true, should_lookup_nutrition: true, should_save_meal: false, should_ask_clarification: false,
    clarification_question: null, confidence: 'high',
    meal: { items, totals: { calories: 0, protein: 0, carbs: 0, fat: 0, fiber: 0, sugar: 0, sodium: 0 }, confidence_score: 0.9 },
    next_state: state,
  } as unknown as MealAssistantResponse;
}

describe('a listed food nothing could look up', () => {
  const bigMac = createQaItem({ food_name: "McDonald's Big Mac", unit: 'burger', calories: 590, source_type: 'OFFICIAL_RESTAURANT', original_user_text: 'x' });

  it('gets its own uncounted Needs Review row, kept in the pending meal (cc0740)', () => {
    const message = 'breakfast was a plain bagel, mcdonalds big mac';
    const result = noteMissingFoods(response([bigMac], message), message);
    expect(result.meal.items.map((i) => [i.food_name, i.calories, i.confidence_label])).toEqual([["McDonald's Big Mac", 590, 'Verified'], ['Plain bagel', 0, 'Needs Review']]);
    expect(result.next_state.pendingMeal?.items).toHaveLength(2);
    expect(result.assistant_reply).toMatch(/plain bagel.*Needs Review and not counted/);
  });

  it('leaves once a later turn logs that food', () => {
    const message = 'breakfast was a plain bagel, mcdonalds big mac';
    const first = noteMissingFoods(response([bigMac], message), message);
    const bagel = createQaItem({ food_name: 'Bagel, plain', calories: 270 });
    const items = [...first.meal.items, bagel];
    const later = noteMissingFoods(response(items, 'a plain bagel'), 'a plain bagel');
    expect(later.meal.items.some(isMissedFoodRow)).toBe(false);
    expect(later.meal.items).toHaveLength(2);
  });
});

describe('a whole-sentence estimate next to the food it names', () => {
  it('goes when the sentence also matched the food (cc0926)', () => {
    const message = 'it was the fairlife core power 42 gram one';
    const whole = { ...createQaItem({ food_name: 'It Was The Fairlife Core Power 42 Gram One', calories: 300, source_type: 'AI_ESTIMATE' }), original_user_text: message };
    const shake = { ...createQaItem({ food_name: 'Fairlife Core Power Elite 42g Protein Shake', calories: 230 }), original_user_text: message };
    expect(dropWholeMessageEstimates(response([whole, shake], message), message).meal.items.map((i) => i.food_name)).toEqual([shake.food_name]);
  });
});

describe('fries sizes and chains', () => {
  it.each([
    ['large fries from mcdonalds', [["McDonald's large fries", 480]]], // cc0888: "fry" in the record didn't count as "fries"
    ["mcdonalds medium fries", [["McDonald's medium fries", 320]]], // McDonald's US medium is 320, as in the catalog row
    ["ate wendy's dave's single, large fries from mcdonalds", [["McDonald's large fries", 480]]], // cc0751
    ["mcdonalds big mac and wendy's fries", [["McDonald's Big Mac", 580], ["Wendy's fries", 320]]],
  ])('"%s"', (said, expected) => {
    expect(detectKnownFoodEstimates(said).map((item) => [item.food_name, item.calories])).toEqual(expected);
  });

  it('counts "fries" as naming a fry record', () => {
    expect(restaurantItemMiss("McDonald's large fry", 'large fries from mcdonalds')).toBe(false);
  });
});

describe('customizations that are missing from a standard restaurant record', () => {
  it.each([
    ["McDonald's Big Mac", 'a Big Mac without Big Mac sauce'],
    ["McDonald's McChicken", 'McChicken, hold the mayo'],
    ['Burger King Whopper', 'a Whopper with cheese'],
    ['Burger King Whopper', 'Whopper with extra bacon'],
    ["McDonald's Big Mac", 'Big Mac no pickles'],
  ])('demotes %s for "%s" even when the match used a plain alias', (food_name, message) => {
    const item = { ...createQaItem({ food_name, calories: 400, protein: 25, fat: 20, carbs: 30 }),
      source_type: 'OFFICIAL_RESTAURANT', confidence_label: 'Verified', is_trusted: true } as const;
    expect(finalizeFoodItem(item, food_name, message)).toMatchObject({
      confidence_label: 'Needs Review', is_trusted: false, review_status: 'required',
    });
  });
});
