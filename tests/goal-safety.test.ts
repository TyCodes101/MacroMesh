import { describe, expect, it } from 'vitest';

import { buildCalorieOptions, computeAdaptiveTargets, type AdaptiveProfile } from '@/lib/adaptive-targets/engine';
import { calorieMinimumNote, goalForAge, isAtLowestHealthyWeight, minimumCalorieGoalFor } from '@/lib/goal-safety';
import { calculateGoalTargets } from '@/lib/growth-metrics';
import { buildProfileSettingsSnapshot } from '@/lib/profile-settings';

const person: AdaptiveProfile = {
  age: 30, heightCm: 170, sex: 'FEMALE', goal: 'LOSE_WEIGHT', activityLevel: 'LOW', goalWeightLbs: 90, weeklyRateLbs: 2, currentCalorieGoal: 1800, proteinGoal: 100,
};

describe('goal safety', () => {
  it('keeps teens off weight loss and above their own minimum', () => {
    expect(goalForAge('LOSE_WEIGHT', 17)).toBe('MAINTAIN');
    expect(goalForAge('LOSE_WEIGHT', 18)).toBe('LOSE_WEIGHT');
    expect(goalForAge('GAIN_MUSCLE', 15)).toBe('GAIN_MUSCLE');
    expect(goalForAge('LOSE_WEIGHT', null)).toBe('LOSE_WEIGHT');
    expect([minimumCalorieGoalFor(17), minimumCalorieGoalFor(18), minimumCalorieGoalFor(null)]).toEqual([1600, 1200, 1200]);
    expect(calorieMinimumNote(15)).toBe('MacroMesh uses a minimum goal of 1,600 calories for ages 13–17.');
    expect(calorieMinimumNote(null)).toBe('MacroMesh uses a minimum goal of 1,200 calories.');
  });

  it('corrects a teen goal an old build saved', () => {
    const snapshot = buildProfileSettingsSnapshot({
      name: 'A', profile: { age: 15, heightCm: 165, weightLbs: 120, goal: 'LOSE_WEIGHT', activityLevel: 'LOW', dailyCalorieGoal: 1200, proteinGoal: 90 },
    } as Parameters<typeof buildProfileSettingsSnapshot>[0]);
    expect(snapshot).toMatchObject({ goal: 'MAINTAIN', dailyCalorieGoal: 1600 });
  });

  it('plans no loss at or under BMI 18.5, and needs a height to say so', () => {
    expect(isAtLowestHealthyWeight(110, 170)).toBe(true);
    expect(isAtLowestHealthyWeight(150, 170)).toBe(false);
    expect(isAtLowestHealthyWeight(80, null)).toBe(false);

    const under = buildCalorieOptions(1900, person, 110);
    expect(under.options.lose.calories).toBe(under.options.maintain.calories);
    expect(buildCalorieOptions(1900, person, 150).options.lose.calories).toBeLessThan(1900);

    const base = { goalWeightLbs: 90, activityLevel: 'LOW' as const, ratePerWeekLbs: 2, age: 30, heightCm: 170, sex: 'FEMALE' as const };
    const targets = (goal: 'LOSE_WEIGHT' | 'MAINTAIN', weightLbs: number) => calculateGoalTargets({ ...base, goal, weightLbs }).dailyCalorieGoal;
    expect(targets('LOSE_WEIGHT', 110)).toBe(targets('MAINTAIN', 110));
    expect(targets('LOSE_WEIGHT', 150)).toBeLessThan(targets('MAINTAIN', 150));
  });

  it('says why the weekly check-in stopped planning loss', () => {
    const result = computeAdaptiveTargets({ today: '2026-12-04', profile: person, weights: [{ day: '2026-12-04', weightLbs: 110 }], intake: [] } as unknown as Parameters<typeof computeAdaptiveTargets>[0]);
    expect(result.limits.healthyWeightNoDeficit).toBe(true);
    expect(result.summary).toContain('low end of a healthy weight');
  });
});
