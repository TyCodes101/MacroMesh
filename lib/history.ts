import type { ParsedFoodItem } from '@/lib/ai/types';
import { getCurrentUserId, hasDatabaseConnectionString } from '@/lib/current-user';
import { prisma } from '@/lib/prisma';
import { addDaysUtc, isoDay } from '@/lib/date';
import { getRequestToday } from '@/lib/request-day';
import { summarizeStoredItems } from '@/lib/trust';
import { formatMealTitleForDisplay, isFixtureMealRecord } from '@/lib/meal-display';
import { loggedOrder } from '@/lib/meal-rows';

export type MealHistoryEntry = {
  id: string;
  title: string;
  mealType: string;
  time: string;
  totalCalories: number;
  totalProtein: number;
  totalCarbs: number;
  totalFat: number;
  trustedCount: number;
  estimatedCount: number;
  reportFoods?: string[];
};

export type MealHistoryGroup = {
  date: string;
  meals: MealHistoryEntry[];
};

export type RecentMealQuickLog = {
  id: string;
  title: string;
  mealType: string;
  totalCalories: number;
  date?: string;
  createdAt: string;
  rawText: string | null;
  confidenceScore: number;
  items: ParsedFoodItem[];
};

export type MealHistory = {
  days: MealHistoryGroup[];
  /** The first day loaded. */
  start: string;
  /** The newest logged day before the ones loaded, or null when nothing is older. */
  olderDay: string | null;
};

/** Whole weeks counted back from today, as History shows them, so no week is ever half loaded. */
const recentDays = 35;
const olderStep = 28;

/** The last five weeks, or enough more to reach `openDay` when an older day is asked for. */
export async function getMealHistory(openDay: string | null = null): Promise<MealHistory> {
  const today = await getRequestToday();
  let start = addDaysUtc(today, 1 - recentDays);
  while (openDay && isoDay(start) > openDay) start = addDaysUtc(start, -olderStep);
  const none = { days: [], start: isoDay(start), olderDay: null };

  if (!hasDatabaseConnectionString()) {
    return none;
  }

  const userId = await getCurrentUserId();

  if (!userId) {
    return none;
  }

  const [rows, older] = await Promise.all([
    prisma.meal.findMany({
      where: { userId, date: { gte: start, lt: addDaysUtc(today, 1) } },
      include: { items: loggedOrder },
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    }),
    prisma.meal.findFirst({ where: { userId, date: { lt: start } }, orderBy: { date: 'desc' }, select: { date: true } }),
  ]);
  const meals = rows.filter((meal) => !isFixtureMealRecord({ rawText: meal.rawText, items: meal.items }));

  const grouped = new Map<string, MealHistoryEntry[]>();

  for (const meal of meals) {
    const key = isoDay(meal.date);
    const summary = summarizeStoredItems(meal.items);
    const title = formatMealTitleForDisplay(meal.rawText, meal.items.map((item) => ({ food_name: item.foodName, quantity: item.quantity, unit: item.unit })));

    if (!grouped.has(key)) {
      grouped.set(key, []);
    }

    grouped.get(key)?.push({
      id: meal.id,
      title,
      mealType: meal.mealType.toLowerCase(),
      time: meal.createdAt.toISOString(),
      totalCalories: Math.round(meal.totalCalories),
      totalProtein: Math.round(meal.totalProtein),
      totalCarbs: Math.round(meal.totalCarbs),
      totalFat: Math.round(meal.totalFat),
      trustedCount: summary.trustedCount,
      estimatedCount: summary.estimatedCount,
      reportFoods: meal.items.map(item => item.foodName),
    });
  }

  return {
    days: Array.from(grouped.entries()).map(([date, mealsForDay]) => ({ date, meals: mealsForDay })),
    start: isoDay(start),
    olderDay: older ? isoDay(older.date) : null,
  };
}

export async function getRecentMealsForQuickLog(limit = 6): Promise<RecentMealQuickLog[]> {
  if (!hasDatabaseConnectionString()) {
    return [];
  }

  const userId = await getCurrentUserId();

  if (!userId) {
    return [];
  }

  const meals = (await prisma.meal.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: limit * 2,
    select: {
      id: true,
      mealType: true,
      date: true,
      rawText: true,
      confidenceScore: true,
      totalCalories: true,
      createdAt: true,
      items: {
        select: {
          foodName: true,
          quantity: true,
          unit: true,
          calories: true,
          protein: true,
          carbs: true,
          fat: true,
          fiber: true,
          sugar: true,
          sodium: true,
          notes: true,
          nutritionSourceType: true,
          nutritionSourceName: true,
          catalogFoodId: true,
        },
      },
    },
  })).filter((meal) => !isFixtureMealRecord({ rawText: meal.rawText, items: meal.items })).slice(0, limit);

  return meals.map((meal) => ({
    id: meal.id,
    title: formatMealTitleForDisplay(meal.rawText, meal.items.map((item) => ({ food_name: item.foodName, quantity: item.quantity, unit: item.unit }))),
    mealType: meal.mealType.toLowerCase(),
    totalCalories: Math.round(meal.totalCalories),
    date: meal.date.toISOString(),
    createdAt: meal.createdAt.toISOString(),
    rawText: meal.rawText,
    confidenceScore: meal.confidenceScore ?? 0.82,
    items: meal.items.map((item) => ({
      food_name: item.foodName,
      quantity: item.quantity,
      unit: item.unit,
      calories: item.calories,
      protein: item.protein,
      carbs: item.carbs,
      fat: item.fat,
      fiber: item.fiber,
      sugar: item.sugar,
      sodium: item.sodium,
      notes: item.notes ?? null,
      is_trusted: item.nutritionSourceType !== 'AI_ESTIMATE',
      source_type: item.nutritionSourceType ?? null,
      source_name: item.nutritionSourceName ?? null,
      catalog_food_id: item.catalogFoodId ?? null,
    })),
  }));
}
