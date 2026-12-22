import { describe, expect, it } from 'vitest';

import {
  buildDashboardStreaks,
  buildStreakMilestone,
  buildNutritionAnalytics,
  calculateGoalTargets,
  summarizeWeightTrend,
} from '@/lib/growth-metrics';

describe('growth metrics helpers', () => {
  const meals = [
    { date: new Date('2026-06-02T12:00:00.000Z'), totalCalories: 900, totalProtein: 95, totalCarbs: 80, totalFat: 28 },
    { date: new Date('2026-06-01T12:00:00.000Z'), totalCalories: 2100, totalProtein: 170, totalCarbs: 210, totalFat: 64 },
    { date: new Date('2026-05-31T12:00:00.000Z'), totalCalories: 1900, totalProtein: 145, totalCarbs: 190, totalFat: 55 },
    { date: new Date('2026-05-29T12:00:00.000Z'), totalCalories: 2200, totalProtein: 185, totalCarbs: 215, totalFat: 70 },
  ];

  it('computes dashboard streak stats from recent logged meals', () => {
    const streaks = buildDashboardStreaks({
      currentDate: '2026-06-02T00:00:00.000Z',
      meals,
      proteinGoal: 160,
    });

    expect(streaks.currentStreakDays).toBe(3);
    expect(streaks.mealsLoggedThisWeek).toBe(4);
    expect(streaks.proteinGoalHitDaysThisWeek).toBe(3);
    expect(streaks.summary).toMatch(/3 day streak/i);
    expect(streaks.milestone.nextMilestone).toBe(7);
    expect(streaks.milestone.message).toBe('4 days until your 7-day streak.');
  });

  it('keeps yesterday’s streak until today is over', () => {
    const day = (date: string) => ({ date, totalCalories: 2000, totalProtein: 150 });
    const input = { currentDate: '2026-06-04', proteinGoal: 160 };
    const paused = buildDashboardStreaks({ ...input, meals: ['2026-06-01', '2026-06-02', '2026-06-03'].map(day) });
    expect(paused.currentStreakDays).toBe(3);
    expect(paused.summary).toBe('3 day streak. Log today to keep it going');
    expect(buildDashboardStreaks({ ...input, meals: ['2026-06-01', '2026-06-02'].map(day) }).currentStreakDays).toBe(0);
  });

  it('counts a streak longer than the loaded two weeks', () => {
    const days = Array.from({ length: 40 }, (_, index) => new Date(Date.UTC(2026, 5, 2 - index)));
    const streaks = buildDashboardStreaks({
      currentDate: '2026-06-02', proteinGoal: 160, olderLoggedDays: days.slice(14),
      meals: days.slice(0, 14).map((date) => ({ date, totalCalories: 2000, totalProtein: 150 })),
    });
    expect(streaks.currentStreakDays).toBe(40);
    expect(streaks.longestStreakDays).toBe(40);
    expect(streaks.milestone.nextMilestone).toBe(60);
  });

  it('builds subtle streak milestone progress copy', () => {
    expect(buildStreakMilestone(5)).toMatchObject({
      nextMilestone: 7,
      daysUntilNext: 2,
      message: '2 days until your 7-day streak.',
    });
    expect(buildStreakMilestone(15)).toMatchObject({
      nextMilestone: 30,
      message: "You're halfway to a 30-day streak.",
    });
    expect(buildStreakMilestone(100)).toMatchObject({
      nextMilestone: null,
      message: '100-day streak reached. Keep the rhythm steady.',
    });
  });

  it('builds calorie and protein analytics for seven and thirty day windows', () => {
    const analytics = buildNutritionAnalytics({
      currentDate: '2026-06-02T00:00:00.000Z',
      meals,
      calorieGoal: 2100,
      proteinGoal: 160,
    });

    expect(analytics.sevenDayAverageCalories).toBe(1775);
    expect(analytics.sevenDayAverageProtein).toBe(149);
    expect(analytics.thirtyDayAverageCalories).toBe(1775);
    expect(analytics.highestProteinDay?.protein).toBe(185);
    expect(analytics.macroConsistencySummary).toMatch(/protein|calorie|consistent/i);
    expect(analytics.sevenDayLoggedDays).toBe(4);
    expect(analytics.calorieGoalHitDays).toBe(3);
    expect(analytics.proteinGoalHitDays).toBe(3);
    expect(analytics.weeklySummary).toBe('You averaged 149g protein across 4 logged days.');
  });

  it('derives common foods, restaurants, meal type, and weekend patterns from confirmed meals', () => {
    const analytics = buildNutritionAnalytics({
      currentDate: '2026-07-15T00:00:00.000Z',
      calorieGoal: 2200,
      proteinGoal: 160,
      meals: [
        {
          date: '2026-07-12T18:00:00.000Z',
          mealType: 'DINNER',
          totalCalories: 2400,
          totalProtein: 170,
          items: [{ foodName: 'Chicken bowl', nutritionSourceType: 'OFFICIAL_RESTAURANT', nutritionSourceName: 'Cava official nutrition' }],
        },
        {
          date: '2026-07-11T18:00:00.000Z',
          mealType: 'DINNER',
          totalCalories: 2200,
          totalProtein: 165,
          items: [{ foodName: 'Chicken bowl', nutritionSourceType: 'OFFICIAL_RESTAURANT', nutritionSourceName: 'Cava official nutrition' }],
        },
        {
          date: '2026-07-14T12:00:00.000Z',
          mealType: 'LUNCH',
          totalCalories: 1800,
          totalProtein: 140,
          items: [{ foodName: 'Turkey sandwich', nutritionSourceType: 'GENERIC_REFERENCE', nutritionSourceName: 'USDA FoodData Central' }],
        },
      ],
    });

    expect(analytics.mostLoggedFoods[0]).toEqual({ name: 'Chicken bowl', count: 2 });
    expect(analytics.mostLoggedRestaurants[0]).toEqual({ name: 'Cava', count: 2 });
    expect(analytics.mostCommonMealType).toEqual({ name: 'dinner', count: 2 });
    expect(analytics.weekendAverageCalories).toBe(2300);
    expect(analytics.weekdayAverageCalories).toBe(1800);
  });

  it('calculates explainable macro goals for a guided setup', () => {
    const targets = calculateGoalTargets({
      weightLbs: 180,
      goalWeightLbs: 170,
      goal: 'LOSE_WEIGHT',
      activityLevel: 'MODERATE',
      ratePerWeekLbs: 1,
      proteinPreference: 'high',
    });

    expect(targets.dailyCalorieGoal).toBeGreaterThanOrEqual(1500);
    expect(targets.dailyCalorieGoal).toBeLessThan(2600);
    expect(targets.proteinGoal).toBe(153);
    expect(targets.fatGoal).toBeGreaterThan(40);
    expect(targets.carbsGoal).toBeGreaterThan(0);
  });

  it('summarizes weight trend without mutating profile weight', () => {
    const trend = summarizeWeightTrend([
      { date: new Date('2026-05-20T00:00:00.000Z'), weightLbs: 184 },
      { date: new Date('2026-05-27T00:00:00.000Z'), weightLbs: 182.5 },
      { date: new Date('2026-06-02T00:00:00.000Z'), weightLbs: 181 },
    ]);

    expect(trend.latestWeightLbs).toBe(181);
    expect(trend.changeLbs).toBe(-3);
    expect(trend.direction).toBe('down');
  });
});
