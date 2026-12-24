import { addDaysUtc, isoDay, startOfDayUtc } from '@/lib/date';
import { isAtLowestHealthyWeight, isTeenAge, minimumCalorieGoalFor } from '@/lib/goal-safety';

type MealMetric = {
  date: Date | string;
  totalCalories: number;
  totalProtein: number;
  totalCarbs?: number;
  totalFat?: number;
  mealType?: string;
  items?: Array<{
    foodName: string;
    nutritionSourceType?: string | null;
    nutritionSourceName?: string | null;
  }>;
};

export type GoalTypeValue = 'LOSE_WEIGHT' | 'MAINTAIN' | 'GAIN_MUSCLE';
export type ActivityLevelValue = 'LOW' | 'MODERATE' | 'HIGH' | 'VERY_HIGH';
type ProteinPreference = 'moderate' | 'high';

function round(value: number) {
  return Math.round(Number.isFinite(value) ? value : 0);
}

function groupMealsByDay(meals: MealMetric[]) {
  const days = new Map<string, { calories: number; protein: number; carbs: number; fat: number; meals: number }>();

  for (const meal of meals) {
    const key = isoDay(meal.date);
    const current = days.get(key) ?? { calories: 0, protein: 0, carbs: 0, fat: 0, meals: 0 };
    current.calories += meal.totalCalories;
    current.protein += meal.totalProtein;
    current.carbs += meal.totalCarbs ?? 0;
    current.fat += meal.totalFat ?? 0;
    current.meals += 1;
    days.set(key, current);
  }

  return days;
}

function computeLongestStreakFromDays(days: string[]) {
  const sorted = Array.from(new Set(days)).sort();
  let best = 0;
  let current = 0;
  let last: string | null = null;

  for (const day of sorted) {
    if (!last) {
      current = 1;
      best = Math.max(best, current);
      last = day;
      continue;
    }

    const lastDate = new Date(`${last}T00:00:00.000Z`).getTime();
    const dayDate = new Date(`${day}T00:00:00.000Z`).getTime();
    if (dayDate - lastDate === 86400000) {
      current += 1;
    } else {
      current = 1;
    }

    best = Math.max(best, current);
    last = day;
  }

  return best;
}

function daysInWindow(currentDate: Date | string, length: number) {
  const start = addDaysUtc(currentDate, -(length - 1));
  return Array.from({ length }, (_, index) => isoDay(addDaysUtc(start, index)));
}

function rankedCounts(entries: string[], limit = 3) {
  const counts = new Map<string, { name: string; count: number }>();
  for (const entry of entries) {
    const name = entry.trim();
    const key = name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!key) continue;
    const current = counts.get(key);
    counts.set(key, { name: current?.name ?? name, count: (current?.count ?? 0) + 1 });
  }
  return [...counts.values()]
    .sort((left, right) => right.count - left.count || left.name.localeCompare(right.name))
    .slice(0, limit);
}

function restaurantFromMealItem(item: NonNullable<MealMetric['items']>[number]) {
  if (item.nutritionSourceType !== 'OFFICIAL_RESTAURANT') return null;
  const sourceName = item.nutritionSourceName?.trim() ?? '';
  if (!sourceName) return null;
  const restaurant = sourceName.replace(/\s+official\s+nutrition.*$/i, '').trim();
  return restaurant && restaurant.length <= 60 ? restaurant : null;
}

export function buildStreakMilestone(currentStreakDays: number) {
  const streak = Math.max(0, Math.floor(Number.isFinite(currentStreakDays) ? currentStreakDays : 0));
  const milestones = [3, 7, 14, 30, 60, 100];
  const nextMilestone = milestones.find((milestone) => milestone > streak) ?? null;
  const achievedMilestone = [...milestones].reverse().find((milestone) => milestone <= streak) ?? null;

  if (!nextMilestone) {
    return {
      achievedMilestone,
      nextMilestone: null,
      daysUntilNext: 0,
      progressPercent: 100,
      message: '100-day streak reached. Keep the rhythm steady.',
    };
  }

  const daysUntilNext = nextMilestone - streak;
  const progressPercent = Math.max(0, Math.min(100, Math.round((streak / nextMilestone) * 100)));
  const halfway = streak >= Math.ceil(nextMilestone / 2) && daysUntilNext > 2;

  return {
    achievedMilestone,
    nextMilestone,
    daysUntilNext,
    progressPercent,
    message: halfway
      ? `You're halfway to a ${nextMilestone}-day streak.`
      : `${daysUntilNext} day${daysUntilNext === 1 ? '' : 's'} until your ${nextMilestone}-day streak.`,
  };
}

export function buildDashboardStreaks({
  currentDate = new Date(),
  meals,
  proteinGoal,
  olderLoggedDays = [],
}: {
  currentDate?: Date | string;
  meals: MealMetric[];
  proteinGoal: number;
  /** Logged days before the ones in `meals`, for streaks longer than the loaded window. */
  olderLoggedDays?: Array<Date | string>;
}) {
  const byDay = groupMealsByDay(meals);
  const loggedDays = new Set([...byDay.keys(), ...olderLoggedDays.map((day) => isoDay(day))]);
  const week = daysInWindow(currentDate, 7);
  let currentStreakDays = 0;
  // Today isn't over: a day not logged yet pauses the streak at yesterday's count instead of ending it.
  const loggedToday = loggedDays.has(isoDay(startOfDayUtc(currentDate)));

  for (let day = addDaysUtc(currentDate, loggedToday ? 0 : -1); ; day = addDaysUtc(day, -1)) {
    if (!loggedDays.has(isoDay(day))) break;
    currentStreakDays += 1;
  }

  const mealsLoggedThisWeek = week.reduce((sum, day) => sum + (byDay.get(day)?.meals ?? 0), 0);
  const proteinGoalHitDaysThisWeek = week.filter((day) => (byDay.get(day)?.protein ?? 0) >= proteinGoal * 0.85).length;
  const longestStreakDays = computeLongestStreakFromDays([...loggedDays]);

  return {
    currentStreakDays,
    longestStreakDays,
    mealsLoggedThisWeek,
    proteinGoalHitDaysThisWeek,
    milestone: buildStreakMilestone(currentStreakDays),
    summary: currentStreakDays > 0
      ? loggedToday ? `${currentStreakDays} day streak` : `${currentStreakDays} day streak. Log today to keep it going`
      : 'Start a logging streak today',
  };
}

export function buildNutritionAnalytics({
  currentDate = new Date(),
  meals,
  calorieGoal,
  proteinGoal,
}: {
  currentDate?: Date | string;
  meals: MealMetric[];
  calorieGoal: number;
  proteinGoal: number;
}) {
  const byDay = groupMealsByDay(meals);
  const sevenLogged = daysInWindow(currentDate, 7).map((day) => ({ day, totals: byDay.get(day) })).filter((entry) => entry.totals);
  const thirtyLogged = daysInWindow(currentDate, 30).map((day) => ({ day, totals: byDay.get(day) })).filter((entry) => entry.totals);
  const sevenDayAverageCalories = sevenLogged.length ? round(sevenLogged.reduce((sum, entry) => sum + (entry.totals?.calories ?? 0), 0) / sevenLogged.length) : 0;
  const sevenDayAverageProtein = sevenLogged.length ? round(sevenLogged.reduce((sum, entry) => sum + (entry.totals?.protein ?? 0), 0) / sevenLogged.length) : 0;
  const thirtyDayAverageCalories = thirtyLogged.length ? round(thirtyLogged.reduce((sum, entry) => sum + (entry.totals?.calories ?? 0), 0) / thirtyLogged.length) : 0;
  const highestProteinDay = thirtyLogged.reduce<{ date: string; protein: number } | null>((best, entry) => {
    const protein = round(entry.totals?.protein ?? 0);
    return !best || protein > best.protein ? { date: entry.day, protein } : best;
  }, null);
  const calorieConsistentDays = sevenLogged.filter((entry) => Math.abs((entry.totals?.calories ?? 0) - calorieGoal) <= calorieGoal * 0.15).length;
  const proteinConsistentDays = sevenLogged.filter((entry) => (entry.totals?.protein ?? 0) >= proteinGoal * 0.85).length;
  const thirtyDayKeys = new Set(daysInWindow(currentDate, 30));
  const recentMeals = meals.filter((meal) => thirtyDayKeys.has(isoDay(meal.date)));
  const mostLoggedFoods = rankedCounts(recentMeals.flatMap((meal) => meal.items?.map((item) => item.foodName) ?? []));
  const mostLoggedRestaurants = rankedCounts(recentMeals.flatMap((meal) => meal.items?.map(restaurantFromMealItem).filter((name): name is string => Boolean(name)) ?? []));
  const mealTypeCounts = rankedCounts(recentMeals.map((meal) => meal.mealType?.toLowerCase() ?? '').filter(Boolean), 1);
  const weekendDays = thirtyLogged.filter((entry) => {
    const day = new Date(`${entry.day}T00:00:00.000Z`).getUTCDay();
    return day === 0 || day === 6;
  });
  const weekdayDays = thirtyLogged.filter((entry) => {
    const day = new Date(`${entry.day}T00:00:00.000Z`).getUTCDay();
    return day > 0 && day < 6;
  });
  const weekendAverageCalories = weekendDays.length
    ? round(weekendDays.reduce((sum, entry) => sum + (entry.totals?.calories ?? 0), 0) / weekendDays.length)
    : null;
  const weekdayAverageCalories = weekdayDays.length
    ? round(weekdayDays.reduce((sum, entry) => sum + (entry.totals?.calories ?? 0), 0) / weekdayDays.length)
    : null;

  return {
    sevenDayAverageCalories,
    sevenDayAverageProtein,
    thirtyDayAverageCalories,
    highestProteinDay,
    sevenDayLoggedDays: sevenLogged.length,
    calorieGoalHitDays: calorieConsistentDays,
    proteinGoalHitDays: proteinConsistentDays,
    mostLoggedFoods,
    mostLoggedRestaurants,
    mostCommonMealType: mealTypeCounts[0] ?? null,
    weekendAverageCalories,
    weekdayAverageCalories,
    weeklySummary: sevenLogged.length
      ? `You averaged ${sevenDayAverageProtein}g protein across ${sevenLogged.length} logged day${sevenLogged.length === 1 ? '' : 's'}.`
      : 'Log meals on a few days to unlock weekly patterns.',
    macroConsistencySummary: sevenLogged.length
      ? `${proteinConsistentDays} protein days, ${calorieConsistentDays} calorie-consistent days this week`
      : 'No analytics yet',
  };
}

export type FormulaSex = 'MALE' | 'FEMALE' | 'UNSPECIFIED';

/** Mifflin-St Jeor resting energy for adults with height and age, otherwise null. */
export function estimateRestingCalories({
  weightLbs,
  age,
  heightCm,
  sex = 'UNSPECIFIED',
}: {
  weightLbs: number;
  age?: number | null;
  heightCm?: number | null;
  sex?: FormulaSex;
}) {
  if (typeof age !== 'number' || age < 18 || !heightCm || heightCm <= 0) return null;
  const weightKg = weightLbs * 0.45359237;
  const sexOffset = { MALE: 5, FEMALE: -161, UNSPECIFIED: -78 }[sex];
  return 10 * weightKg + 6.25 * heightCm - 5 * age + sexOffset;
}

/** Formula maintenance calories: Mifflin-St Jeor times activity, or a per-pound estimate without age and height. */
export function estimateMaintenanceCalories({
  weightLbs,
  activityLevel,
  age,
  heightCm,
  sex = 'UNSPECIFIED',
}: {
  weightLbs: number;
  activityLevel: ActivityLevelValue;
  age?: number | null;
  heightCm?: number | null;
  sex?: FormulaSex;
}) {
  const activityMultiplier = { LOW: 13, MODERATE: 15, HIGH: 17, VERY_HIGH: 19 }[activityLevel];
  const activityFactor = { LOW: 1.375, MODERATE: 1.55, HIGH: 1.725, VERY_HIGH: 1.9 }[activityLevel];
  const resting = estimateRestingCalories({ weightLbs, age, heightCm, sex });
  return resting === null ? weightLbs * activityMultiplier : resting * activityFactor;
}

export function calculateGoalTargets({
  weightLbs,
  goalWeightLbs,
  goal,
  activityLevel,
  ratePerWeekLbs = 0,
  proteinPreference = 'moderate',
  age,
  heightCm,
  sex = 'UNSPECIFIED',
}: {
  age?: number | null;
  heightCm?: number | null;
  sex?: 'MALE' | 'FEMALE' | 'UNSPECIFIED';
  weightLbs: number;
  goalWeightLbs?: number | null;
  goal: GoalTypeValue;
  activityLevel: ActivityLevelValue;
  ratePerWeekLbs?: number;
  proteinPreference?: ProteinPreference;
}) {
  const weightKg = weightLbs * 0.45359237;
  const maintenanceCalories = estimateMaintenanceCalories({ weightLbs, activityLevel, age, heightCm, sex });
  const weeklyAdjustment = Math.min(Math.max(ratePerWeekLbs, 0), weightLbs * 0.01) * 500;
  const deficitCap = isTeenAge(age) || isAtLowestHealthyWeight(weightLbs, heightCm) ? 0 : 500;
  const targetDelta = typeof goalWeightLbs === 'number' && Number.isFinite(goalWeightLbs) ? goalWeightLbs - weightLbs : null;
  const shouldAdjustForGoal =
    targetDelta === null ||
    (goal === 'LOSE_WEIGHT' && targetDelta < -0.5) ||
    (goal === 'GAIN_MUSCLE' && targetDelta > 0.5);
  const directionAdjustment = shouldAdjustForGoal
    ? goal === 'LOSE_WEIGHT'
      ? -Math.min(weeklyAdjustment, deficitCap)
      : goal === 'GAIN_MUSCLE'
        ? Math.min(weeklyAdjustment * 0.65, 300)
        : 0
    : 0;
  const dailyCalorieGoal = Math.max(minimumCalorieGoalFor(age), round(maintenanceCalories + directionAdjustment));
  const proteinPerPound = proteinPreference === 'high' || goal !== 'MAINTAIN' ? 0.9 : 0.75;
  const referenceWeight = goalWeightLbs && goalWeightLbs > 0 ? Math.min(weightLbs, goalWeightLbs) : weightLbs;
  const fatGoal = round((dailyCalorieGoal * 0.25) / 9);
  const proteinGoal = Math.min(
    round(referenceWeight * proteinPerPound),
    Math.floor(weightKg * 2.2),
    Math.floor((dailyCalorieGoal - fatGoal * 9) / 4),
  );
  const carbsGoal = Math.max(0, round((dailyCalorieGoal - proteinGoal * 4 - fatGoal * 9) / 4));

  return {
    dailyCalorieGoal,
    proteinGoal,
    carbsGoal,
    fatGoal,
  };
}

export function summarizeWeightTrend(entries: Array<{ date: Date | string; weightLbs: number }>) {
  const ordered = [...entries].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  const latest = ordered[0];
  const oldest = ordered[ordered.length - 1];
  const changeLbs = latest && oldest ? Math.round((latest.weightLbs - oldest.weightLbs) * 10) / 10 : 0;

  return {
    latestWeightLbs: latest?.weightLbs ?? null,
    changeLbs,
    direction: changeLbs < 0 ? 'down' : changeLbs > 0 ? 'up' : 'flat',
  };
}
