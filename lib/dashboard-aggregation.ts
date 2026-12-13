import { getPastSevenDays, isoDay, startOfDayUtc } from '@/lib/date';
import { zeroTotals } from '@/lib/nutrition';

type MealTotalsInput = {
  totalCalories: number;
  totalProtein: number;
  totalCarbs: number;
  totalFat: number;
  totalFiber: number;
  totalSugar: number;
  totalSodium: number;
};

type DatedMealTotalsInput = MealTotalsInput & {
  date: Date;
};

export function sumMealTotals(meals: MealTotalsInput[]) {
  return meals.reduce(
    (acc, meal) => ({
      calories: acc.calories + meal.totalCalories,
      protein: acc.protein + meal.totalProtein,
      carbs: acc.carbs + meal.totalCarbs,
      fat: acc.fat + meal.totalFat,
      fiber: acc.fiber + meal.totalFiber,
      sugar: acc.sugar + meal.totalSugar,
      sodium: acc.sodium + meal.totalSodium,
    }),
    zeroTotals(),
  );
}

export function buildWeeklyTrendFromMeals(meals: DatedMealTotalsInput[], inputDate: Date | string, goal: number) {
  const days = getPastSevenDays(startOfDayUtc(inputDate));
  const firstDay = days[0].getTime();
  const calories = days.map(() => 0);

  // UTC midnights are exactly one day apart, even across local DST changes.
  for (const meal of meals) {
    const timestamp = meal.date.getTime();
    if (!Number.isFinite(timestamp)) throw new RangeError('Invalid time value');
    const index = Math.floor((timestamp - firstDay) / 86_400_000);
    if (index >= 0 && index < days.length) calories[index] += meal.totalCalories;
  }

  return days.map((day, index) => ({
    date: isoDay(day),
    calories: Math.round(calories[index]),
    goal,
  }));
}
