import { expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ updateSavedMeal: vi.fn(), getDashboardData: vi.fn() }));

vi.mock('@/lib/meals', async (original) => ({ ...await original<object>(), updateSavedMeal: mocks.updateSavedMeal }));
vi.mock('@/lib/dashboard', () => ({ getDashboardData: mocks.getDashboardData }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: vi.fn(async () => null) }));

import { PATCH } from '@/app/api/meals/[mealId]/route';
import catalog from '@/data/nutrition-catalog.json';
import type { ParsedFoodItem } from '@/lib/ai/types';
import { mapMealForNative } from '@/lib/native-meals';
import { finalizeForStorage } from '@/lib/nutrition/trust/finalize';

// The iPhone editor stays open on this answer. As a raw row every food read as "Food item",
// and a second edit saved that name over the real one.
it('answers a meal edit in the shape the iPhone app can edit again', async () => {
  const day = new Date('2026-12-20T12:00:00Z');
  mocks.getDashboardData.mockResolvedValue({ mealCount: 1 });
  mocks.updateSavedMeal.mockResolvedValue({
    id: 'meal-a', mealType: 'LUNCH', rawText: 'big mac', date: day, createdAt: day, confidenceScore: 0.9,
    totalCalories: 590, totalProtein: 25, totalCarbs: 46, totalFat: 34,
    items: [{
      foodName: 'Big Mac', quantity: 1, unit: 'sandwich', calories: 590, protein: 25, carbs: 46, fat: 34, fiber: 3, sugar: 9, sodium: 1050,
      notes: null, nutritionSourceType: 'OFFICIAL_RESTAURANT', nutritionSourceName: "McDonald's", catalogFoodId: null,
    }],
  });

  const response = await PATCH(new Request('https://app.test/api/meals/meal-a', {
    method: 'PATCH',
    body: JSON.stringify({
      meal_type: 'lunch', confidence_score: 0.9,
      items: [{ food_name: 'Big Mac', quantity: 1, unit: 'sandwich', calories: 590, protein: 25, carbs: 46, fat: 34, fiber: 3, sugar: 9, sodium: 1050 }],
    }),
  }), { params: Promise.resolve({ mealId: 'meal-a' }) });

  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    meal: {
      id: 'meal-a', mealType: 'lunch', date: day.toISOString(), totalCalories: 590,
      items: [{ food_name: 'Big Mac', source_name: "McDonald's", source_type: 'OFFICIAL_RESTAURANT', confidence_label: expect.any(String) }],
    },
    dashboard: { mealCount: 1 },
  });
});

// Rows added to the catalog file reach the database table later, so a saved meal can lack the link.
it('keeps a restaurant food Verified through an edit when its catalog link was not stored', () => {
  const day = new Date('2026-12-20T12:00:00Z');
  const row = catalog.foods.find((food) => food.canonicalName === "McDonald's Big Mac")!;
  const source = catalog.sources.find((entry) => entry.id === row.sourceId)!;
  const [item] = mapMealForNative({
    id: 'meal-a', mealType: 'LUNCH', rawText: 'big mac', date: day, createdAt: day, confidenceScore: 0.9,
    totalCalories: row.calories, totalProtein: row.protein, totalCarbs: row.carbs, totalFat: row.fat,
    items: [{
      foodName: row.canonicalName, quantity: row.servingQuantity, unit: row.servingUnit, calories: row.calories, protein: row.protein,
      carbs: row.carbs, fat: row.fat, fiber: row.fiber, sugar: row.sugar, sodium: row.sodium,
      notes: 'Trace: matchType=exact_restaurant | trusted=yes | confidence=Verified | checked=yes',
      nutritionSourceType: source.sourceType, nutritionSourceName: source.name, catalogFoodId: null,
    }],
  }).items;

  expect(item).toMatchObject({ catalog_food_id: row.id, confidence_label: 'Verified' });
  expect(finalizeForStorage(item as ParsedFoodItem).confidence_label).toBe('Verified');
  expect(finalizeForStorage({ ...item, catalog_food_id: null } as ParsedFoodItem).confidence_label).toBe('Needs Review');
});
