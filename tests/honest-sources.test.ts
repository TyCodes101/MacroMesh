import { describe, expect, it } from 'vitest';

import type { ParsedFoodItem } from '@/lib/ai/types';
import { calendarDayInTimeZone, formatMealTime } from '@/lib/calendar-day';
import { countLabel, formatFoodAmount } from '@/lib/food-amount';
import { buildInsightsViewModel } from '@/lib/insights';
import { buildStoredItemNotes } from '@/lib/mealTrace';
import { formatSourceCounts, getItemSourceLine, summarizeParsedItems, summarizeStoredItems } from '@/lib/trust';

const item = (overrides: Partial<ParsedFoodItem>) => ({
  food_name: 'Rice', quantity: 1, unit: 'cup', calories: 200, protein: 4, carbs: 45, fat: 0, fiber: 0, sugar: 0, sodium: 0,
  is_trusted: false, source_type: 'GENERIC_REFERENCE', source_name: 'USDA FoodData Central', catalog_food_id: null, ...overrides,
}) as ParsedFoodItem;

describe('source line for a food', () => {
  it('names the source and the part that was guessed', () => {
    expect(getItemSourceLine(item({ is_trusted: true, confidence_label: 'Matched' }))).toBe('USDA');
    expect(getItemSourceLine(item({ confidence_label: 'Estimated', notes: "You didn't say how much, so this is a usual serving." }))).toBe('USDA, usual size');
    expect(getItemSourceLine(item({ confidence_label: 'Estimated', source_type: 'AI_ESTIMATE', source_name: 'OpenAI estimate', used_ai_fallback: true }))).toBe('AI estimate');
    expect(getItemSourceLine(item({ confidence_label: 'Estimated', source_type: 'AI_ESTIMATE', source_name: 'Fallback estimate' }))).toBe('Typical values');
  });

  it('says what to check when a food needs review', () => {
    expect(getItemSourceLine(item({ confidence_label: 'Needs Review', notes: 'No exact row. Check the calories before saving.' }))).toBe('Check the calories before saving.');
    expect(getItemSourceLine(item({ confidence_label: 'Needs Review', notes: null }))).toBe('Check the food and amount before saving.');
  });
});

describe('source counts', () => {
  it('reads the same before and after a meal is saved', () => {
    const foods = [
      item({ is_trusted: true, confidence_label: 'Matched', used_ai_fallback: false }),
      item({ confidence_label: 'Estimated', used_ai_fallback: false }),
    ];
    const saved = foods.map((food) => ({ nutritionSourceType: food.source_type, notes: buildStoredItemNotes(food) }));
    expect(summarizeParsedItems(foods).coverageSummary).toBe('1 matched, 1 estimated');
    expect(summarizeStoredItems(saved).coverageSummary).toBe('1 matched, 1 estimated');
  });

  it('uses plain words for one food and for all foods', () => {
    expect(formatSourceCounts(1, 0)).toBe('1 food matched');
    expect(formatSourceCounts(3, 0)).toBe('All 3 foods matched');
    expect(formatSourceCounts(0, 2)).toBe('All 2 foods estimated');
  });
});

describe('amounts and days', () => {
  it('writes amounts the way a person would', () => {
    expect(formatFoodAmount(2, 'banana')).toBe('2 bananas');
    expect(formatFoodAmount(2, 'large')).toBe('2 large');
    expect(formatFoodAmount(150, 'g')).toBe('150 g');
    expect(formatFoodAmount(0.5, 'cup')).toBe('0.5 cup');
    expect(formatFoodAmount(1.5, 'cup')).toBe('1.5 cups');
    expect(formatFoodAmount(3, 'slice (28 g)')).toBe('3 slices (28 g)');
    expect(formatFoodAmount(2, 'sandwich')).toBe('2 sandwiches');
    expect(formatFoodAmount(2, 'fl oz')).toBe('2 fl oz');
    expect(countLabel(1, 'day')).toBe('1 day');
    expect(countLabel(0, 'day')).toBe('0 days');
  });

  it('keeps an evening meal on the same day as the person’s clock', () => {
    const evening = new Date('2026-12-21T02:30:00.000Z');
    expect(calendarDayInTimeZone(evening, 'America/New_York')).toBe('2026-12-20');
    expect(formatMealTime(evening.toISOString(), 'America/New_York')).toBe('9:30 PM');
  });
});

describe('consistency score', () => {
  const meal = (date: string) => ({
    date: new Date(`${date}T00:00:00.000Z`), mealType: 'LUNCH' as const, totalCalories: 600, totalProtein: 40, totalCarbs: 50,
    totalFat: 20, totalFiber: 0, totalSugar: 0, totalSodium: 0, items: [],
  });
  const score = (dates: string[]) => buildInsightsViewModel({
    currentDate: '2026-12-20', profile: { dailyCalorieGoal: 2000, proteinGoal: 120, activityLevel: 'MODERATE' },
    todayMeals: [], weeklyMeals: dates.map(meal),
  }).weeklyTrends.consistencyScore;

  it('waits for three logged days', () => {
    expect(score(['2026-12-20'])).toBe('After 3 logged days');
    expect(score(['2026-12-18', '2026-12-19', '2026-12-20'])).toBe('100 of 100');
  });
});
