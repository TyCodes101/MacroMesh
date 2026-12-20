import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MealAssistantModelOutput, MealAssistantState } from '@/lib/ai/mealAssistantSchema';
import { runMealAssistant } from '@/lib/ai/runMealAssistant';
import type { ParsedFoodItem, ParsedMealResponse } from '@/lib/ai/types';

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

function buildItem(overrides?: Partial<ParsedFoodItem>): ParsedFoodItem {
  return {
    food_name: 'Chipotle chicken bowl',
    quantity: 1,
    unit: 'bowl',
    calories: 980,
    protein: 68,
    carbs: 74,
    fat: 34,
    fiber: 10,
    sugar: 4,
    sodium: 1760,
    notes: 'Verified match.',
    is_trusted: true,
    source_type: 'OFFICIAL_RESTAURANT',
    source_name: 'Chipotle official nutrition',
    confidence_label: 'Verified',
    matched_query: null,
    original_user_text: null,
    provider_used: null,
    used_ai_fallback: false,
    catalog_food_id: null,
    ...overrides,
  };
}

function buildParsedMealResponse(items: ParsedFoodItem[]): ParsedMealResponse {
  return {
    needs_clarification: false,
    clarifying_question: null,
    meal_type: 'lunch',
    confidence_score: 0.96,
    items,
    totals: {
      calories: items.reduce((sum, item) => sum + item.calories, 0),
      protein: items.reduce((sum, item) => sum + item.protein, 0),
      carbs: items.reduce((sum, item) => sum + item.carbs, 0),
      fat: items.reduce((sum, item) => sum + item.fat, 0),
      fiber: items.reduce((sum, item) => sum + item.fiber, 0),
      sugar: items.reduce((sum, item) => sum + item.sugar, 0),
      sodium: items.reduce((sum, item) => sum + item.sodium, 0),
    },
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

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('runMealAssistant', () => {
  it('preserves a selected multi-unit product and its full serving basis through a weight correction and save', async () => {
    const sticks = buildItem({
      food_name: 'Mozzarella sticks', quantity: 2, unit: 'piece',
      calories: 180, protein: 9, carbs: 14, fat: 10, fiber: 0, sugar: 0, sodium: 0,
      sourceId: 'fixture-sticks', provider_used: 'synthetic-commercial',
      nutrition_basis: {
        type: 'per_unit', provider_quantity: 2, provider_unit: 'piece', provider_weight_grams: 60,
        scale_factor: 1,
        base_nutrition: { calories: 180, protein: 9, carbs: 14, fat: 10, fiber: 0, sugar: 0, sodium: 0 },
      },
    });
    const other = buildItem({ food_name: 'Plain yogurt', calories: 100 });
    const saveMeal = vi.fn().mockResolvedValue(undefined);
    const resolveItemNutrition = vi.fn();
    const edit = await runMealAssistant({
      message: 'make the mozzarella sticks 30 g',
      state: buildState({ currentMealItems: [sticks, other], currentMealText: 'Mozzarella sticks and plain yogurt' }),
    }, {
      classify: vi.fn().mockResolvedValue(buildDecision({
        intent: 'quantity_change',
        action: 'update_item_quantity',
        operations: [{
          action: 'update_item_quantity', target_item: sticks.food_name, target_item_index: 0,
          items: [{ name: sticks.food_name, brand: null, quantity: 30, unit: 'g', modifiers: [], action: 'update' }],
        }],
      })),
      resolveItemNutrition,
      saveMeal,
    });
    expect(resolveItemNutrition).not.toHaveBeenCalled();
    expect(saveMeal).not.toHaveBeenCalled();
    expect(edit.meal.items).toHaveLength(2);
    expect(edit.meal.items[0]).toMatchObject({
      food_name: sticks.food_name, sourceId: sticks.sourceId, quantity: 30, unit: 'g',
      calories: 90, protein: 4.5, carbs: 7, fat: 5,
    });
    expect(edit.meal.items[1]).toMatchObject({ food_name: other.food_name, calories: 100 });
    expect(edit.meal.totals.calories).toBe(190);

    const saved = await runMealAssistant({ message: 'save it', state: edit.next_state }, {
      classify: vi.fn().mockResolvedValue(buildDecision({ intent: 'save_meal', should_save_meal: true })),
      saveMeal,
    });
    expect(saved.next_state.saved).toBe(true);
    expect(saveMeal).toHaveBeenCalledOnce();
    expect(saveMeal.mock.calls[0]?.[0].items).toMatchObject([
      { sourceId: sticks.sourceId, quantity: 30, unit: 'g', calories: 90 },
      { food_name: other.food_name, calories: 100 },
    ]);
  });

  it('passes recent chat history into the assistant classifier for ChatGPT-style context', async () => {
    const classify = vi.fn().mockResolvedValue(
      buildDecision({
        intent: 'clarification_answer',
        assistant_reply: 'I logged 2 slices from the pizza question.',
        should_lookup_nutrition: true,
        items: [
          {
            name: 'pizza',
            brand: 'Little Caesars',
            quantity: 2,
            unit: 'slices',
            modifiers: [],
            action: 'add',
          },
        ],
      }),
    );

    await runMealAssistant(
      {
        message: '2',
        state: buildState(),
        conversationHistory: [
          { role: 'user', text: 'Little Caesars pizza' },
          { role: 'assistant', text: 'For Little Caesars, was that one slice, a few slices, or a whole pizza?' },
          { role: 'user', text: '2' },
        ],
      },
      {
        classify,
        resolveItemNutrition: vi.fn().mockResolvedValue(
          buildParsedMealResponse([
            buildItem({
              food_name: 'Little Caesars pizza',
              quantity: 2,
              unit: 'slices',
              calories: 570,
              protein: 24,
              carbs: 72,
              fat: 20,
              source_type: 'AI_ESTIMATE',
              source_name: 'Little Caesars-style fallback estimate',
            }),
          ]),
        ),
      },
    );

    expect(classify).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationHistory: expect.arrayContaining([
          { role: 'user', text: 'Little Caesars pizza' },
          { role: 'assistant', text: 'For Little Caesars, was that one slice, a few slices, or a whole pizza?' },
          { role: 'user', text: '2' },
        ]),
      }),
    );
  });

  it('handles a common food log and returns structured meal state', async () => {
    const item = buildItem();
    const response = await runMealAssistant(
      {
        message: 'Chipotle bowl with chicken',
        state: buildState(),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'new_food_item',
            should_lookup_nutrition: true,
            items: [
              {
                name: 'Chipotle chicken bowl',
                brand: 'Chipotle',
                quantity: 1,
                unit: 'bowl',
                modifiers: [],
                action: 'add',
              },
            ],
          }),
        ),
        resolveItemNutrition: vi.fn().mockResolvedValue(buildParsedMealResponse([item])),
      },
    );

    expect(response.meal.items).toHaveLength(1);
    expect(response.meal.items[0]?.food_name).toBe('Chipotle chicken bowl');
    expect(response.next_state.currentMealText).toContain('Chipotle chicken bowl');
    expect(response.assistant_reply).toMatch(/980 calories/i);
  });

  it('logs a baked potato as one specific potato item instead of duplicate potato matches', async () => {
    const response = await runMealAssistant(
      {
        message: 'a baked potato',
        state: buildState({ mealType: 'lunch' }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'new_food_item',
            should_lookup_nutrition: true,
            items: [
              {
                name: 'baked potato',
                brand: null,
                quantity: 1,
                unit: null,
                modifiers: [],
                action: 'add',
              },
              {
                name: 'potatoes',
                brand: null,
                quantity: 1,
                unit: 'cup',
                modifiers: [],
                action: 'add',
              },
            ],
          }),
        ),
        resolveItemNutrition: vi.fn(async ({ item }) => {
          if (/baked potato/i.test(item.name)) {
            return buildParsedMealResponse([
              buildItem({
                food_name: 'Potato, baked, NFS',
                quantity: 1,
                unit: 'potato',
                calories: 160,
                protein: 4,
                carbs: 37,
                fat: 0,
                source_type: 'GENERIC_REFERENCE',
                source_name: 'USDA FoodData Central',
              }),
            ]);
          }

          return buildParsedMealResponse([
            buildItem({
              food_name: 'Potatoes',
              quantity: 1,
              unit: 'cup',
              calories: 160,
              protein: 4,
              carbs: 37,
              fat: 0,
              source_type: 'GENERIC_REFERENCE',
              source_name: 'Potatoes common serving estimate',
            }),
          ]);
        }),
      },
    );

    expect(response.should_ask_clarification).toBe(false);
    expect(response.meal.items).toHaveLength(1);
    expect(response.meal.items[0]?.food_name).toMatch(/baked potato|potato, baked/i);
    expect(response.meal.items[0]?.food_name).not.toBe('Potatoes');
    expect(response.assistant_reply).not.toMatch(/and Potatoes/i);
  });

  it('does not carry a high-confidence Snickers card forward when corrected to Skittles', async () => {
    const snickers = buildItem({
      food_name: 'Candies, MARS SNACKFOOD US, SNICKERS Bar',
      quantity: 100,
      unit: 'g',
      calories: 491,
      protein: 7,
      carbs: 61,
      fat: 23,
      source_type: 'GENERIC_REFERENCE',
      source_name: 'USDA FoodData Central',
      confidence_label: 'Matched',
    });

    const response = await runMealAssistant(
      {
        message: 'A skittles pack I meant',
        state: buildState({
          currentMealItems: [snickers],
          currentMealText: 'Snickers',
        }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'correction',
            assistant_reply: 'I need a little more detail for a reliable estimate.',
            should_lookup_nutrition: false,
            should_ask_clarification: true,
            clarification_question: 'Which Skittles pack size should I use?',
            confidence: 'low',
          }),
        ),
      },
    );

    expect(response.meal.items.map((item) => item.food_name).join(' ')).not.toMatch(/snickers/i);
    expect(response.next_state.currentMealItems.map((item) => item.food_name).join(' ')).not.toMatch(/snickers/i);
    if (response.should_ask_clarification) {
      expect(response.clarification_question).toMatch(/skittles/i);
      expect(response.meal.items).toHaveLength(0);
    } else {
      expect(response.meal.items[0]?.food_name).toMatch(/skittles/i);
    }
    expect(response.assistant_reply).not.toMatch(/snickers/i);
  });

  it('clears stale active food when a replacement clarification has no reliable item', async () => {
    const snickers = buildItem({
      food_name: 'Candies, MARS SNACKFOOD US, SNICKERS Bar',
      quantity: 100,
      unit: 'g',
      calories: 491,
      protein: 7,
      carbs: 61,
      fat: 23,
      source_type: 'GENERIC_REFERENCE',
      source_name: 'USDA FoodData Central',
      confidence_label: 'Matched',
    });

    const response = await runMealAssistant(
      {
        message: 'A sour candy pack I meant',
        state: buildState({
          currentMealItems: [snickers],
          currentMealText: 'Snickers',
        }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'correction',
            assistant_reply: 'I need a little more detail for a reliable estimate.',
            should_lookup_nutrition: false,
            should_ask_clarification: true,
            clarification_question: 'Which sour candy pack should I use?',
            confidence: 'low',
          }),
        ),
      },
    );

    expect(response.should_ask_clarification).toBe(true);
    expect(response.meal.items).toHaveLength(0);
    expect(response.next_state.currentMealItems).toHaveLength(0);
    expect(response.assistant_reply).not.toMatch(/snickers/i);
  });

  it('replaces a stale clarification with the corrected branded food', async () => {
    const correctedItem = buildItem({
      food_name: 'Quaker White Cheddar Rice Cakes',
      unit: 'cake',
      calories: 110,
      protein: 2,
      carbs: 22,
      fat: 2,
      fiber: 1,
      sugar: 1,
      sodium: 180,
      source_type: 'GENERIC_REFERENCE',
      source_name: 'Branded database',
    });

    const response = await runMealAssistant(
      {
        message: 'They were rice cakes',
        state: buildState({
          pendingClarification: 'Was that rice or rice cakes?',
          lastAssistantQuestion: 'Was that rice or rice cakes?',
          currentMealItems: [buildItem({ food_name: 'Rice', unit: 'cup', calories: 200, protein: 4, carbs: 45, fat: 0 })],
          currentMealText: 'rice',
        }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'correction',
            should_lookup_nutrition: true,
            items: [
              {
                name: 'rice cakes',
                brand: 'Quaker',
                quantity: 2,
                unit: 'cake',
                modifiers: ['white cheddar'],
                action: 'replace',
              },
            ],
          }),
        ),
        resolveItemNutrition: vi.fn().mockResolvedValue(buildParsedMealResponse([correctedItem])),
      },
    );

    expect(response.clarification_question).toBeNull();
    expect(response.meal.items[0]?.food_name).toBe('Quaker White Cheddar Rice Cakes');
    expect(response.assistant_reply).toMatch(/updated|updating|got you|that makes sense/i);
    expect(response.assistant_reply).not.toMatch(/was that rice or rice cakes/i);
  });

  it('saves the current meal when the assistant classifies a save command', async () => {
    const saveMeal = vi.fn().mockResolvedValue(undefined);
    const currentItem = buildItem();

    const response = await runMealAssistant(
      {
        message: 'save it',
        state: buildState({
          currentMealItems: [currentItem],
          currentMealText: 'Chipotle chicken bowl',
        }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'save_meal',
            should_save_meal: true,
          }),
        ),
        saveMeal,
      },
    );

    expect(saveMeal).toHaveBeenCalledTimes(1);
    expect(response.next_state.saved).toBe(true);
    expect(response.assistant_reply).toMatch(/saved|logged|that one is in/i);
  });

  it('preserves branded packaged-food details for lookup resolution', async () => {
    const resolveItemNutrition = vi.fn().mockResolvedValue(
      buildParsedMealResponse([
        buildItem({
          food_name: 'Quaker White Cheddar Rice Cakes',
          unit: 'cake',
          calories: 110,
          protein: 2,
          carbs: 22,
          fat: 2,
          fiber: 1,
          sugar: 1,
          sodium: 180,
          source_type: 'GENERIC_REFERENCE',
          source_name: 'Branded database',
        }),
      ]),
    );

    await runMealAssistant(
      {
        message: '3 quaker oats rice cakes white cheddar',
        state: buildState(),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'new_food_item',
            should_lookup_nutrition: true,
            items: [
              {
                name: 'rice cakes',
                brand: 'Quaker',
                quantity: 3,
                unit: 'cake',
                modifiers: ['white cheddar'],
                action: 'add',
              },
            ],
          }),
        ),
        resolveItemNutrition,
      },
    );

    expect(resolveItemNutrition).toHaveBeenCalledWith(
      expect.objectContaining({
        item: expect.objectContaining({
          brand: 'Quaker',
          name: 'rice cakes',
          modifiers: ['white cheddar'],
          quantity: 3,
        }),
      }),
    );
  });

  it('returns a calm off-topic reply without changing the meal', async () => {
    const resolveItemNutrition = vi.fn();

    const response = await runMealAssistant(
      {
        message: 'how is the weather',
        state: buildState({ currentMealItems: [buildItem()], currentMealText: 'Chipotle chicken bowl' }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'casual_message',
            assistant_reply: 'I can keep working on this meal, or you can send the next food.',
          }),
        ),
        resolveItemNutrition,
      },
    );

    expect(resolveItemNutrition).not.toHaveBeenCalled();
    expect(response.meal.items).toHaveLength(1);
    expect(response.assistant_reply).toBe('I can keep working on this meal, or you can send the next food.');
  });


  it('turns repeated bare acknowledgments into a contextual meal reply', async () => {
    const currentItem = buildItem({ food_name: 'Fairlife protein shake', calories: 150, protein: 30, carbs: 4, fat: 2 });

    const response = await runMealAssistant(
      {
        message: 'okay',
        state: buildState({
          currentMealItems: [currentItem],
          currentMealText: 'Fairlife protein shake',
          lastAssistantReply: 'Got it.',
        }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'casual_message',
            assistant_reply: 'Got it.',
          }),
        ),
      },
    );

    expect(response.assistant_reply).toMatch(/Fairlife protein shake/i);
    expect(response.assistant_reply).not.toMatch(/^(got it|okay|alright|makes sense)[.!]?$/i);
    expect(response.meal.items).toHaveLength(1);
  });

  it('removes repeated weak openings while preserving useful food-log content', async () => {
    const currentItem = buildItem({ food_name: 'Quaker White Cheddar Rice Cakes', calories: 110, protein: 2, carbs: 22, fat: 2 });

    const response = await runMealAssistant(
      {
        message: '2 white cheddar rice cakes',
        state: buildState({
          currentMealItems: [currentItem],
          currentMealText: 'Quaker White Cheddar Rice Cakes',
          lastAssistantReply: 'Got it, I added the protein shake.',
        }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'new_food_item',
            assistant_reply: 'Got it, I added the white cheddar rice cakes.',
            should_lookup_nutrition: true,
            items: [
              {
                name: 'rice cakes',
                brand: 'Quaker',
                quantity: 2,
                unit: 'cake',
                modifiers: ['white cheddar'],
                action: 'add',
              },
            ],
          }),
        ),
        resolveItemNutrition: vi.fn().mockResolvedValue(buildParsedMealResponse([currentItem])),
      },
    );

    expect(response.assistant_reply).toMatch(/white cheddar rice cakes/i);
    expect(response.assistant_reply).not.toMatch(/^Got it,/i);
  });

  it('suppresses repeated clarification loops when the same question comes back again', async () => {
    const repeatedQuestion = 'Was that rice or rice cakes?';

    const response = await runMealAssistant(
      {
        message: 'white cheddar',
        state: buildState({
          pendingClarification: repeatedQuestion,
          lastAssistantQuestion: repeatedQuestion,
        }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'clarification_answer',
            should_ask_clarification: true,
            clarification_question: repeatedQuestion,
            assistant_reply: repeatedQuestion,
          }),
        ),
      },
    );

    expect(response.assistant_reply).toBe("Got it, I'm checking that again.");
    expect(response.clarification_question).toBeNull();
    expect(response.next_state.pendingClarification).toBe(repeatedQuestion);
    expect(response.next_state.lastAssistantQuestion).toBe(repeatedQuestion);
  });


  it('repairs suspicious generic estimates for multiple pizza slices', async () => {
    const response = await runMealAssistant(
      {
        message: '5 slices of pizza',
        state: buildState({ mealType: 'dinner' }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'new_food_item',
            should_lookup_nutrition: true,
            items: [
              {
                name: 'pizza',
                brand: null,
                quantity: 5,
                unit: 'slices',
                modifiers: [],
                action: 'add',
              },
            ],
          }),
        ),
        resolveItemNutrition: vi.fn().mockResolvedValue(
          buildParsedMealResponse([
            buildItem({
              food_name: 'Estimated mixed meal',
              quantity: 1,
              unit: 'meal',
              calories: 520,
              protein: 30,
              carbs: 45,
              fat: 20,
              source_type: 'AI_ESTIMATE',
              source_name: 'AI estimate',
              confidence_label: 'Estimated',
            }),
          ]),
        ),
      },
    );

    expect(response.meal.items[0]?.food_name).toBe('slices of pizza');
    expect(response.meal.items[0]?.quantity).toBe(5);
    expect(response.meal.totals.calories).toBeGreaterThan(1000);
    expect(response.assistant_reply).toMatch(/5 slices of pizza/i);
    expect(response.assistant_reply).not.toMatch(/estimated mixed meal/i);
  });

  it('renames generic resolver output back to the food the user actually logged', async () => {
    const response = await runMealAssistant(
      {
        message: '2 chicken tacos',
        state: buildState(),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'new_food_item',
            should_lookup_nutrition: true,
            items: [
              {
                name: 'chicken tacos',
                brand: null,
                quantity: 2,
                unit: 'tacos',
                modifiers: [],
                action: 'add',
              },
            ],
          }),
        ),
        resolveItemNutrition: vi.fn().mockResolvedValue(
          buildParsedMealResponse([
            buildItem({
              food_name: 'Estimated mixed meal',
              quantity: 1,
              unit: 'meal',
              calories: 420,
              source_type: 'AI_ESTIMATE',
              confidence_label: 'Estimated',
            }),
          ]),
        ),
      },
    );

    expect(response.meal.items[0]?.food_name).toBe('chicken tacos');
    expect(response.meal.items[0]?.quantity).toBe(2);
    expect(response.assistant_reply).not.toMatch(/estimated mixed meal/i);
  });

  it('bot QA: rejects unrelated restaurant matches for cottage cheese gram servings', async () => {
    const response = await runMealAssistant(
      {
        message: 'i had about 24 grams of cottage cheese',
        state: buildState({ mealType: 'snack' }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'new_food_item',
            should_lookup_nutrition: true,
            items: [
              {
                name: 'cottage cheese',
                brand: null,
                quantity: 24,
                unit: 'g',
                modifiers: [],
                action: 'add',
              },
            ],
          }),
        ),
        resolveItemNutrition: vi.fn().mockResolvedValue(
          buildParsedMealResponse([
            buildItem({
              food_name: 'Chick-fil-A Nuggets 8 Count',
              quantity: 1,
              unit: 'count',
              calories: 31.25,
              protein: 3.13,
              carbs: 1.38,
              fat: 1.5,
              source_type: 'OFFICIAL_RESTAURANT',
              source_name: 'Chick-fil-A official nutrition',
              confidence_label: 'Verified',
            }),
          ]),
        ),
      },
    );

    expect(response.meal.items).toHaveLength(1);
    expect(response.meal.items[0]?.food_name).toMatch(/cottage cheese/i);
    expect(response.meal.items[0]?.food_name).not.toMatch(/chick-fil-a|nuggets/i);
    expect(response.assistant_reply).toMatch(/cottage cheese/i);
    expect(response.assistant_reply).not.toMatch(/chick-fil-a|nuggets/i);
  });

  it('bot QA: repairs generic bread matches when the user clearly logged toast', async () => {
    const response = await runMealAssistant(
      {
        message: 'i had 2 pieces of toast',
        state: buildState({ mealType: 'breakfast' }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'new_food_item',
            should_lookup_nutrition: true,
            items: [
              {
                name: 'toast',
                brand: null,
                quantity: 2,
                unit: 'slices',
                modifiers: [],
                action: 'add',
              },
            ],
          }),
        ),
        resolveItemNutrition: vi.fn().mockResolvedValue(
          buildParsedMealResponse([
            buildItem({
              food_name: 'Bread',
              quantity: 2,
              unit: 'slice',
              calories: 380,
              protein: 14,
              carbs: 72,
              fat: 4,
              source_type: 'AI_ESTIMATE',
              source_name: 'AI estimate',
              confidence_label: 'Estimated',
            }),
          ]),
        ),
      },
    );

    expect(response.meal.items).toHaveLength(1);
    expect(response.meal.items[0]?.food_name).toBe('Toast');
    expect(response.meal.items[0]?.quantity).toBe(2);
    expect(response.assistant_reply).toMatch(/toast/i);
    expect(response.assistant_reply).not.toMatch(/\bbread\b/i);
  });

  it('bot QA: uses USDA data for direct typo cottage cheese instead of a local estimate', async () => {
    vi.stubEnv('OPENAI_API_KEY', '');
    vi.stubEnv('USDA_FDC_API_KEY', 'test-key');
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        foods: [
          {
            fdcId: 170851,
            description: 'Cottage cheese, 2% milkfat',
            dataType: 'Foundation',
            servingSize: 100,
            servingSizeUnit: 'g',
            householdServingFullText: '100 g',
            foodNutrients: [
              { nutrientName: 'Energy', nutrientNumber: '1008', unitName: 'KCAL', value: 84 },
              { nutrientName: 'Protein', nutrientNumber: '1003', value: 11 },
              { nutrientName: 'Carbohydrate, by difference', nutrientNumber: '1005', value: 4.3 },
              { nutrientName: 'Total lipid (fat)', nutrientNumber: '1004', value: 2.3 },
            ],
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const response = await runMealAssistant({
      message: 'i had 24 grams of cotaage cheese',
      state: buildState({ mealType: 'snack' }),
    });

    // The bundled USDA table answers before the live search, so no request is needed.
    expect(fetchMock).not.toHaveBeenCalled();
    expect(response.meal.items[0]).toMatchObject({
      food_name: expect.stringMatching(/cottage cheese/i),
      quantity: 24,
      unit: 'g',
      provider_used: 'usda-fdc',
      source_name: 'USDA FoodData Central',
    });
    expect(response.meal.items[0]?.notes).toMatch(/FNDDS/);
    expect(response.meal.totals.calories).toBeGreaterThan(17);
    expect(response.meal.totals.calories).toBeLessThan(24);
    expect(response.assistant_reply).toMatch(/24g cottage cheese/i);
    expect(response.assistant_reply).not.toMatch(/chipotle|chick-fil-a|24 Cottage cheese/i);
  });

  it('keeps rice cakes plural when the user logs multiple rice cakes', async () => {
    const response = await runMealAssistant(
      {
        message: '2 rice cakes',
        state: buildState({ mealType: 'snack' }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'new_food_item',
            should_lookup_nutrition: true,
            items: [
              {
                name: 'rice cake',
                brand: null,
                quantity: 2,
                unit: 'cake',
                modifiers: [],
                action: 'add',
              },
            ],
          }),
        ),
        resolveItemNutrition: vi.fn().mockResolvedValue(
          buildParsedMealResponse([
            buildItem({
              food_name: 'Rice cake',
              quantity: 2,
              unit: 'cake',
              calories: 70,
              protein: 1,
              carbs: 15,
              fat: 0,
              source_type: 'AI_ESTIMATE',
              confidence_label: 'Estimated',
            }),
          ]),
        ),
      },
    );

    expect(response.meal.items[0]?.food_name).toBe('rice cakes');
    expect(response.assistant_reply).toMatch(/2 rice cakes/i);
  });

  it('keeps blueberries alongside greek yogurt when the resolver only finds yogurt', async () => {
    const response = await runMealAssistant(
      {
        message: 'Some blueberries with greek yogurt!',
        state: buildState(),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'new_food_item',
            assistant_reply: 'Got it.',
            should_lookup_nutrition: true,
            items: [
              {
                name: 'Greek yogurt',
                brand: null,
                quantity: 1,
                unit: 'serving',
                modifiers: [],
                action: 'add',
              },
            ],
          }),
        ),
        resolveItemNutrition: vi.fn().mockResolvedValue(
          buildParsedMealResponse([
            buildItem({
              food_name: 'Greek yogurt',
              quantity: 1,
              unit: 'serving',
              calories: 100,
              protein: 17,
              carbs: 6,
              fat: 0.5,
              source_type: 'GENERIC_REFERENCE',
              source_name: 'USDA-style reference',
            }),
          ]),
        ),
      },
    );

    const foodNames = response.meal.items.map((item) => item.food_name.toLowerCase()).join(' ');
    expect(foodNames).toContain('greek yogurt');
    expect(foodNames).toContain('blueberries');
    expect(response.assistant_reply).toMatch(/blueberries/i);
    expect(response.assistant_reply).not.toMatch(/^got it\.?$/i);
  });

  it('does not collapse a full chipotle bowl into only white rice', async () => {
    const response = await runMealAssistant(
      {
        message: 'Chipotle bowl with white rice, double chicken, cheese, corn salsa, lettuce, and green salsa',
        state: buildState(),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'new_food_item',
            assistant_reply: 'Alright, I’ve got 1 Chipotle white rice.',
            should_lookup_nutrition: true,
            items: [
              {
                name: 'white rice',
                brand: 'Chipotle',
                quantity: 1,
                unit: 'serving',
                modifiers: [],
                action: 'add',
              },
            ],
          }),
        ),
        resolveItemNutrition: vi.fn().mockResolvedValue(
          buildParsedMealResponse([
            buildItem({
              food_name: 'Chipotle white rice',
              quantity: 1,
              unit: 'serving',
              calories: 210,
              protein: 4,
              carbs: 40,
              fat: 4,
              source_type: 'OFFICIAL_RESTAURANT',
              source_name: 'Chipotle official nutrition',
            }),
            buildItem({
              food_name: 'Chipotle double chicken',
              quantity: 1,
              unit: 'serving',
              calories: 360,
              protein: 64,
              carbs: 0,
              fat: 14,
              source_type: 'OFFICIAL_RESTAURANT',
              source_name: 'Chipotle official nutrition',
            }),
            buildItem({
              food_name: 'Chipotle cheese',
              quantity: 1,
              unit: 'serving',
              calories: 110,
              protein: 6,
              carbs: 1,
              fat: 8,
              source_type: 'OFFICIAL_RESTAURANT',
              source_name: 'Chipotle official nutrition',
            }),
            buildItem({
              food_name: 'Chipotle corn salsa',
              quantity: 1,
              unit: 'serving',
              calories: 80,
              protein: 3,
              carbs: 16,
              fat: 2,
              source_type: 'OFFICIAL_RESTAURANT',
              source_name: 'Chipotle official nutrition',
            }),
            buildItem({
              food_name: 'Chipotle lettuce',
              quantity: 1,
              unit: 'serving',
              calories: 5,
              protein: 0,
              carbs: 1,
              fat: 0,
              source_type: 'OFFICIAL_RESTAURANT',
              source_name: 'Chipotle official nutrition',
            }),
            buildItem({
              food_name: 'Chipotle green salsa',
              quantity: 1,
              unit: 'serving',
              calories: 15,
              protein: 0,
              carbs: 4,
              fat: 0,
              source_type: 'OFFICIAL_RESTAURANT',
              source_name: 'Chipotle official nutrition',
            }),
          ]),
        ),
      },
    );

    expect(response.meal.items).toHaveLength(1);
    expect(response.meal.items[0]?.food_name).toMatch(/chipotle bowl/i);
    expect(response.meal.items[0]?.food_name).toMatch(/double chicken/i);
    expect(response.meal.totals.calories).toBeGreaterThan(700);
    expect(response.assistant_reply).toMatch(/chipotle bowl/i);
    expect(response.assistant_reply).not.toMatch(/chipotle white rice/i);
  });

  it('asks for pizza portion instead of replying only got it for vague little caesars pizza', async () => {
    const resolveItemNutrition = vi.fn();

    const response = await runMealAssistant(
      {
        message: 'Little Caesars pizza',
        state: buildState(),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'new_food_item',
            assistant_reply: 'Got it.',
            should_lookup_nutrition: true,
            items: [
              {
                name: 'pizza',
                brand: 'Little Caesars',
                quantity: 1,
                unit: null,
                modifiers: [],
                action: 'add',
              },
            ],
          }),
        ),
        resolveItemNutrition,
      },
    );

    expect(resolveItemNutrition).not.toHaveBeenCalled();
    expect(response.assistant_reply).toMatch(/slice|whole|pizza/i);
    expect(response.assistant_reply).not.toMatch(/^got it\.?$/i);
    expect(response.should_ask_clarification).toBe(true);
    expect(response.meal.items).toHaveLength(0);
  });

  it('applies compound operations atomically from structured assistant output', async () => {
    const resolveItemNutrition = vi.fn();

    const response = await runMealAssistant(
      {
        message: 'remove fries and make it two burgers',
        state: buildState({
          currentMealItems: [
            buildItem({ food_name: 'McDouble', quantity: 1, unit: 'burger', calories: 390, protein: 22, carbs: 33, fat: 19 }),
            buildItem({ food_name: 'Medium Fry', quantity: 1, unit: 'order', calories: 340, protein: 4, carbs: 44, fat: 16 }),
          ],
          currentMealText: '1 McDouble, 1 Medium Fry',
        }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'correction',
            assistant_reply: 'Done.',
            action: 'update_item_quantity',
            operations: [
              {
                action: 'remove_item',
                target_item: 'Medium Fry',
                target_item_index: 1,
                items: [{ name: 'fries', brand: null, quantity: 1, unit: 'order', modifiers: [], action: 'remove' }],
              },
              {
                action: 'update_item_quantity',
                target_item: 'McDouble',
                target_item_id: '0:mcdouble',
                target_item_index: 0,
                items: [{ name: 'McDouble', brand: "McDonald's", quantity: 2, unit: 'burger', modifiers: [], action: 'update' }],
              },
            ],
            should_lookup_nutrition: false,
          }),
        ),
        resolveItemNutrition,
      },
    );

    expect(resolveItemNutrition).not.toHaveBeenCalled();
    expect(response.meal.items).toHaveLength(1);
    expect(response.meal.items[0]?.food_name).toBe('McDouble');
    expect(response.meal.items[0]?.quantity).toBe(2);
    expect(response.meal.totals.calories).toBe(780);
    expect(response.assistant_reply).toMatch(/removed|fries/i);
    expect(response.assistant_reply).toMatch(/2|two/i);
    expect(response.next_state.saved).toBe(false);
  });

  it('supports compound quantity-plus-save operations in one turn', async () => {
    const saveMeal = vi.fn().mockResolvedValue(undefined);
    const resolveItemNutrition = vi.fn();

    const response = await runMealAssistant(
      {
        message: 'make it two and save it',
        state: buildState({
          currentMealItems: [
            buildItem({
              food_name: 'Fairlife Core Power Elite 42g Protein Shake',
              quantity: 1,
              unit: 'bottle',
              calories: 230,
              protein: 42,
              carbs: 8,
              fat: 3.5,
              source_type: 'GENERIC_REFERENCE',
              source_name: 'Fairlife nutrition reference',
            }),
          ],
          currentMealText: '1 bottle Fairlife Core Power Elite 42g Protein Shake',
          mealType: 'snack',
        }),
      },
      {
        classify: vi.fn().mockResolvedValue(
          buildDecision({
            intent: 'quantity_change',
            assistant_reply: 'Done.',
            action: 'update_item_quantity',
            operations: [
              {
                action: 'update_item_quantity',
                target_item: 'Fairlife Core Power Elite 42g Protein Shake',
                target_item_id: '0:fairlife core power elite 42g protein shake',
                target_item_index: 0,
                items: [{ name: 'Fairlife Core Power Elite 42g Protein Shake', brand: 'Fairlife', quantity: 2, unit: 'bottle', modifiers: [], action: 'update' }],
              },
              {
                action: 'save_meal',
                items: [],
              },
            ],
            should_lookup_nutrition: false,
            should_save_meal: false,
          }),
        ),
        resolveItemNutrition,
        saveMeal,
      },
    );

    expect(resolveItemNutrition).not.toHaveBeenCalled();
    expect(saveMeal).toHaveBeenCalledTimes(1);
    expect(response.meal.items).toHaveLength(1);
    expect(response.meal.items[0]?.quantity).toBe(2);
    expect(response.meal.totals.calories).toBe(460);
    expect(response.next_state.saved).toBe(true);
    expect(response.assistant_reply).toMatch(/saved|logged/i);
  });

  it('handles explicit swap corrections without duplicating meal items', async () => {
    const currentItems = [
      buildItem({
        food_name: 'McDouble',
        unit: 'burger',
        calories: 390,
        protein: 22,
        carbs: 33,
        fat: 19,
        source_type: 'OFFICIAL_RESTAURANT',
        source_name: "McDonald's official nutrition",
      }),
      buildItem({
        food_name: 'Medium Fry',
        unit: 'order',
        calories: 340,
        protein: 4,
        carbs: 44,
        fat: 16,
        source_type: 'OFFICIAL_RESTAURANT',
        source_name: "McDonald's official nutrition",
      }),
    ];
    const resolveItemNutrition = vi.fn(async ({ item }) => {
      if (/apple slices/i.test(item.name)) {
        return buildParsedMealResponse([
          buildItem({
            food_name: 'Apple slices',
            quantity: 1,
            unit: 'serving',
            calories: 35,
            protein: 0,
            carbs: 8,
            fat: 0,
            source_type: 'GENERIC_REFERENCE',
            source_name: 'Apple slices nutrition reference',
          }),
        ]);
      }
      return null;
    });

    const response = await runMealAssistant(
      {
        message: 'swap the fries for apple slices',
        state: buildState({
          currentMealItems: currentItems,
          currentMealText: 'McDouble and medium fry',
        }),
      },
      {
        classify: vi.fn().mockResolvedValue(buildDecision({ intent: 'correction', should_lookup_nutrition: false })),
        resolveItemNutrition,
      },
    );

    expect(response.meal.items).toHaveLength(2);
    expect(response.meal.items.map((item) => item.food_name)).toEqual(['McDouble', 'Apple slices']);
    expect(response.assistant_reply).toMatch(/swapped medium fry for 1 order apple slices/i);
    expect(response.next_state.currentMealText).toContain('Apple slices');
  });

});

it.each(['item','items','oz'])('checks the model unit %s against an already scaled restaurant serving', async unit => {
  const { findCatalogFoodById, scaleCatalogFood } = await import('@/lib/nutrition/catalog');
  const row = scaleCatalogFood(findCatalogFoodById('mcdonalds_cheeseburger')!, 2, 'burger');
  const resolveItemNutrition = vi.fn().mockResolvedValue(buildParsedMealResponse([row]));
  const result = await runMealAssistant({
    message:"this afternoon I ended up eating two McDonald's cheeseburgers", state:buildState(),
  }, {
    classify:vi.fn().mockResolvedValue(buildDecision({ should_lookup_nutrition:true, items:[
      { name:'cheeseburger', brand:"McDonald's", quantity:2, unit, modifiers:[], action:'add' },
    ] })),
    resolveItemNutrition,
  });
  expect(resolveItemNutrition).toHaveBeenCalledOnce();
  expect(result.meal.items[0]).toMatchObject({
    quantity:2, unit:'burger', calories:600, confidence_label:unit === 'oz' ? 'Needs Review' : 'Verified',
  });
});
