import { expect, it } from 'vitest';
import { formatFoodAmount, nameForAmount } from '@/lib/food-amount';
import { polishMealText } from '@/lib/meal-display';
import { finalizeForStorage } from '@/lib/nutrition/trust/finalize';
import { findCatalogFoodById, scaleCatalogFood } from '@/lib/nutrition/catalog';
import { buildStoredItemNotes } from '@/lib/mealTrace';
import { buildLoggerDraftFromMealRecord } from '@/lib/reusable-meals';

it.each([
  [1, 'bananas', '1 banana'], [2, 'banana', '2 bananas'], [2, 'sandwich', '2 sandwiches'], [1, 'glass', '1 glass'],
  [1, 'cookies', '1 cookie'], [150, 'g', '150 g'], [0.5, 'cups', '0.5 cup'], [2, 'slice (28 g)', '2 slices (28 g)'],
])('writes %s %s as %s', (quantity, unit, text) => expect(formatFoodAmount(quantity, unit)).toBe(text));

it.each([
  ['Banana', 2, 'banana', 'Bananas'], ['Bananas', 1, 'bananas', 'Banana'], ['Large egg', 3, 'egg', 'Large eggs'], ['Rice', 2, 'cup', 'Rice'],
])('names %s for %s %s as %s', (name, quantity, unit, text) => expect(nameForAmount(name, quantity, unit)).toBe(text));

it("keeps McDonald's capitals", () => {
  expect(polishMealText("McDonald's Big Mac, bananas and coke")).toBe("McDonald's Big Mac, Bananas and Coke");
});

it('keeps a published item verified when the saved meal is opened without its catalog link', () => {
  const item = scaleCatalogFood(findCatalogFoodById('mcdonalds_big_mac')!, 1);
  const record = (calories: number) => buildLoggerDraftFromMealRecord({
    id: 'meal', mealType: 'DINNER', rawText: 'big mac', items: [{
      foodName: item.food_name, quantity: item.quantity, unit: item.unit, calories, protein: item.protein, carbs: item.carbs, fat: item.fat,
      fiber: item.fiber, sugar: item.sugar, sodium: item.sodium, notes: buildStoredItemNotes(item),
      nutritionSourceType: item.source_type, nutritionSourceName: item.source_name, catalogFoodId: null,
    }],
  }).items[0]!;
  expect(finalizeForStorage(record(item.calories))).toMatchObject({ confidence_label: 'Verified', catalog_food_id: 'mcdonalds_big_mac' });
  // Different numbers are not the menu's, so they never get its badge back.
  expect(record(item.calories + 100).catalog_food_id).toBeNull();
  expect(finalizeForStorage(record(item.calories + 100)).confidence_label).not.toBe('Verified');
});
