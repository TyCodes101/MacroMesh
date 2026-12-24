import { describe, expect, it } from 'vitest';

import {
  KCAL_PER_LB,
  adaptiveConfig,
  buildCalorieOptions,
  computeAdaptiveTargets,
  dailyWeights,
  isCheckInDue,
  macrosForCalories,
  nextCheckInDay,
  smoothWeightTrend,
  weightSlopePerDay,
  type AdaptiveInput,
  type AdaptiveProfile,
  type IntakeDay,
  type WeightPoint,
} from '@/lib/adaptive-targets/engine';

const TODAY = '2026-12-04';

function dayOffset(offset: number, from = TODAY) {
  const date = new Date(`${from}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

/** Deterministic water-weight noise in roughly +/-1.5 lb, so tests don't flake. */
function noise(index: number, amplitude = 1.5) {
  return Math.sin(index * 12.9898) * amplitude;
}

/**
 * A simulated person: eats `intake` a day, really burns `trueMaintenance`, starts at `startWeight` `days` ago.
 * Weight follows energy balance plus daily noise.
 */
function simulate({
  days = 28,
  startWeight = 200,
  trueMaintenance = 2500,
  intake = 2000,
  weighEvery = 1,
  logEvery = 1,
  noiseLbs = 1.5,
}: {
  days?: number;
  startWeight?: number;
  trueMaintenance?: number;
  intake?: number;
  weighEvery?: number;
  logEvery?: number;
  noiseLbs?: number;
} = {}) {
  const weights: WeightPoint[] = [];
  const intakeDays: IntakeDay[] = [];
  const dailyChange = (intake - trueMaintenance) / KCAL_PER_LB;
  for (let index = 0; index < days; index += 1) {
    const day = dayOffset(index - days + 1);
    const real = startWeight + dailyChange * index;
    if (index % weighEvery === 0) weights.push({ day, weightLbs: real + noise(index, noiseLbs) });
    if (index % logEvery === 0) intakeDays.push({ day, calories: intake });
  }
  return { weights, intake: intakeDays };
}

const adult: AdaptiveProfile = {
  age: 30,
  heightCm: 178,
  sex: 'UNSPECIFIED',
  weightLbs: 200,
  goal: 'LOSE_WEIGHT',
  activityLevel: 'MODERATE',
  goalWeightLbs: 175,
  weeklyRateLbs: 1,
  currentCalorieGoal: 2000,
  proteinGoal: 160,
};

function input(overrides: Partial<AdaptiveInput> = {}): AdaptiveInput {
  return { today: TODAY, profile: adult, weights: [], intake: [], ...overrides };
}

describe('weight trend smoothing', () => {
  it('averages several weigh-ins on the same day and drops impossible readings', () => {
    expect(dailyWeights([
      { day: '2026-12-01', weightLbs: 180 },
      { day: '2026-12-01T18:00:00.000Z', weightLbs: 182 },
      { day: '2026-12-02', weightLbs: 0 },
      { day: '2026-12-02', weightLbs: Number.NaN },
      { day: 'not a day', weightLbs: 180 },
    ])).toEqual([{ day: '2026-12-01', weightLbs: 181 }]);
  });

  it('ignores a single water spike far more than the raw scale does', () => {
    const steady = Array.from({ length: 14 }, (_, index) => ({ day: dayOffset(index - 14), weightLbs: 180 }));
    const trend = smoothWeightTrend([...steady, { day: TODAY, weightLbs: 186 }]);
    const last = trend.at(-1)!;
    expect(last.weightLbs).toBe(186);
    // One 6 lb spike is clamped to 2.5% of body weight, then smoothed: the trend moves under half a pound.
    expect(last.trendLbs - 180).toBeLessThan(0.5);
  });

  it('catches up across a gap instead of treating a week away as one day', () => {
    const trend = smoothWeightTrend([
      { day: '2026-11-01', weightLbs: 180 },
      { day: '2026-11-15', weightLbs: 178 },
    ]);
    const oneDay = smoothWeightTrend([
      { day: '2026-11-01', weightLbs: 180 },
      { day: '2026-11-02', weightLbs: 178 },
    ]);
    expect(180 - trend[1].trendLbs).toBeGreaterThan(180 - oneDay[1].trendLbs);
  });

  it('fits the real slope through noisy daily weights', () => {
    const { weights } = simulate({ trueMaintenance: 2500, intake: 2000 });
    const slope = weightSlopePerDay(smoothWeightTrend(weights).slice(-21));
    expect(slope! * 7).toBeCloseTo(-1, 0);
  });
});

describe('maintain, lose and gain numbers', () => {
  it('always returns three numbers that sit around maintenance', () => {
    const { options } = buildCalorieOptions(2500, adult, 200);
    expect(options.maintain.calories).toBe(2500);
    expect(options.lose.calories).toBe(2000);
    expect(options.lose.ratePerWeekLbs).toBe(1);
    expect(options.gain.calories).toBeGreaterThan(2500);
    expect(options.gain.calories).toBeLessThanOrEqual(2500 + adaptiveConfig.maxSurplusKcal);
  });

  it('drops all three numbers as weight comes down', () => {
    const heavy = computeAdaptiveTargets(input({ profile: { ...adult, weightLbs: 220 } }));
    const lighter = computeAdaptiveTargets(input({ profile: { ...adult, weightLbs: 190 } }));
    expect(lighter.options.maintain.calories).toBeLessThan(heavy.options.maintain.calories);
    expect(lighter.options.lose.calories).toBeLessThan(heavy.options.lose.calories);
    expect(lighter.options.gain.calories).toBeLessThan(heavy.options.gain.calories);
  });

  it('caps the loss rate at 1% of body weight a week and the deficit at 25%', () => {
    const fast = buildCalorieOptions(2000, { ...adult, weeklyRateLbs: 3 }, 150);
    expect(fast.options.lose.ratePerWeekLbs).toBeLessThanOrEqual(1.5);
    expect(2000 - fast.options.lose.calories).toBeLessThanOrEqual(500);
  });

  it('never goes under the floor, even for a small person asking to lose fast', () => {
    const small: AdaptiveProfile = { ...adult, age: 55, heightCm: 152, weightLbs: 120, activityLevel: 'LOW', weeklyRateLbs: 2 };
    const { options, floor } = buildCalorieOptions(1500, small, 120);
    expect(floor).toBeGreaterThanOrEqual(1200);
    expect(options.lose.calories).toBeGreaterThanOrEqual(floor);
  });

  it('gives under-18s no deficit, matching onboarding', () => {
    const teen = buildCalorieOptions(2400, { ...adult, age: 16 }, 160);
    expect(teen.isTeen).toBe(true);
    expect(teen.options.lose.calories).toBe(teen.options.maintain.calories);
    expect(teen.options.lose.ratePerWeekLbs).toBe(0);
  });
});

describe('adaptive check-in', () => {
  it('measures real maintenance from intake and weight trend', () => {
    // Formula guess for this profile is around 2,860; the person really burns 2,500.
    const data = simulate({ trueMaintenance: 2500, intake: 2000 });
    const result = computeAdaptiveTargets(input({ ...data, profile: { ...adult, currentCalorieGoal: 2000 } }));
    expect(result.mode).toBe('adaptive');
    expect(result.confidence).toBe('high');
    expect(result.measuredMaintenance).toBeGreaterThan(2350);
    expect(result.measuredMaintenance).toBeLessThan(2650);
    expect(Math.abs(result.estimatedMaintenance - 2500)).toBeLessThan(200);
    expect(result.needs).toEqual([]);
  });

  it('lowers the target when weight loss stalls (the plateau case)', () => {
    // Eating 2,300 against a 2,300 burn: weight is flat even though the target says 2,300 should lose.
    const data = simulate({ trueMaintenance: 2300, intake: 2300, startWeight: 185 });
    const result = computeAdaptiveTargets(input({
      ...data,
      profile: { ...adult, weightLbs: 185, currentCalorieGoal: 2300 },
    }));
    expect(result.mode).toBe('adaptive');
    expect(result.recommendedCalories).toBeLessThan(2300);
    expect(result.change).toBeGreaterThanOrEqual(-adaptiveConfig.maxWeeklyChangeKcal);
  });

  it('raises the target when someone is losing faster than they chose', () => {
    const data = simulate({ trueMaintenance: 2800, intake: 1800 });
    const result = computeAdaptiveTargets(input({ ...data, profile: { ...adult, currentCalorieGoal: 1800, weeklyRateLbs: 1 } }));
    expect(result.weeklyTrendChangeLbs!).toBeLessThan(-1.5);
    expect(result.recommendedCalories).toBeGreaterThan(1800);
  });

  it('moves at most 150 calories a week', () => {
    const data = simulate({ trueMaintenance: 3200, intake: 1600 });
    const result = computeAdaptiveTargets(input({ ...data, profile: { ...adult, currentCalorieGoal: 1600 } }));
    expect(result.change).toBe(adaptiveConfig.maxWeeklyChangeKcal);
    expect(result.limits.weeklyCapApplied).toBe(true);
  });

  it('keeps the target when the change would be under 25 calories', () => {
    const data = simulate({ trueMaintenance: 2500, intake: 2000 });
    const first = computeAdaptiveTargets(input({ ...data, profile: { ...adult, currentCalorieGoal: 2000 } }));
    const settled = computeAdaptiveTargets(input({ ...data, profile: { ...adult, currentCalorieGoal: first.goalCalories + 10 } }));
    expect(settled.change).toBe(0);
  });

  it('jumps straight to the floor when the current target is unsafe', () => {
    const result = computeAdaptiveTargets(input({ profile: { ...adult, currentCalorieGoal: 900 } }));
    expect(result.recommendedCalories).toBeGreaterThanOrEqual(1200);
    expect(result.limits.floorApplied).toBe(true);
  });

  it('does not trust partly logged days', () => {
    // Real intake is 2,000 but only breakfast (500) is logged: counting those days would make maintenance look ~1,000.
    const data = simulate({ trueMaintenance: 2500, intake: 2000 });
    const partial = data.intake.map((day) => ({ ...day, calories: 500 }));
    const result = computeAdaptiveTargets(input({ weights: data.weights, intake: partial }));
    expect(result.mode).toBe('formula');
    expect(result.data.loggedDays).toBe(0);
    expect(result.needs.join(' ')).toMatch(/fully logged/);
  });

  it('falls back to the formula with a clear ask when data is sparse', () => {
    const data = simulate({ weighEvery: 7, logEvery: 4 });
    const result = computeAdaptiveTargets(input(data));
    expect(result.mode).toBe('formula');
    expect(result.confidence).toBe('low');
    expect(result.needs.length).toBeGreaterThan(0);
    expect(result.summary).toMatch(/Add .* to measure what you really burn/);
  });

  it('works with no weigh-ins at all, using profile weight', () => {
    const result = computeAdaptiveTargets(input());
    expect(result.mode).toBe('formula');
    expect(result.trendWeightLbs).toBeNull();
    expect(result.options.maintain.calories).toBeGreaterThan(2000);
  });

  it('keeps what it learned when logging lapses, shifted for weight change', () => {
    const weights = Array.from({ length: 8 }, (_, index) => ({ day: dayOffset(index * 2 - 14), weightLbs: 190 }));
    const withHistory = computeAdaptiveTargets(input({
      weights,
      previous: { day: dayOffset(-7), estimatedMaintenance: 2400, trendWeightLbs: 195, learned: true },
    }));
    expect(withHistory.mode).toBe('formula');
    expect(withHistory.confidence).toBe('medium');
    // Learned 2,400 at 195 lb; 5 lb lighter shifts it down a little, not back to the ~2,800 formula guess.
    expect(withHistory.estimatedMaintenance).toBeLessThan(2400);
    expect(withHistory.estimatedMaintenance).toBeGreaterThan(2250);
  });

  it('switches to maintenance once the goal weight is reached', () => {
    const data = simulate({ startWeight: 176, trueMaintenance: 2400, intake: 2300 });
    const result = computeAdaptiveTargets(input({ ...data, profile: { ...adult, goalWeightLbs: 176, currentCalorieGoal: 2300 } }));
    expect(result.goalReached).toBe(true);
    expect(result.goalCalories).toBe(result.options.maintain.calories);
    expect(result.summary).toMatch(/reached your goal weight/);
  });

  it('bounds measured maintenance when logs are implausible', () => {
    // Logs 6,000 a day while losing weight: something is wrong, so the estimate is held near the formula.
    const data = simulate({ trueMaintenance: 7000, intake: 6000 });
    const result = computeAdaptiveTargets(input(data));
    expect(result.measuredMaintenance!).toBeLessThanOrEqual(result.formulaMaintenance * 1.4 + 10);
  });

  it('ignores today because the day is not over', () => {
    const data = simulate();
    const withToday = computeAdaptiveTargets(input({ ...data, intake: [...data.intake, { day: TODAY, calories: 300 }] }));
    const without = computeAdaptiveTargets(input(data));
    expect(withToday.data.loggedDays).toBe(without.data.loggedDays);
  });

  it('blends Apple Health active energy into the formula estimate', () => {
    const base = computeAdaptiveTargets(input());
    const active = computeAdaptiveTargets(input({ averageActiveEnergyKcal: 900 }));
    expect(active.formulaMaintenance).not.toBe(base.formulaMaintenance);
  });

  it('keeps protein the person set and recomputes carbs and fat', () => {
    const macros = macrosForCalories(2000, 160, 200);
    expect(macros.protein).toBe(160);
    expect(macros.fat).toBe(56);
    expect(macros.protein * 4 + macros.carbs * 4 + macros.fat * 9).toBeGreaterThan(1980);
  });
});

describe('weekly cadence', () => {
  it('is due on the first run and every 7 days after', () => {
    expect(isCheckInDue(null, TODAY)).toBe(true);
    expect(isCheckInDue(dayOffset(-6), TODAY)).toBe(false);
    expect(isCheckInDue(dayOffset(-7), TODAY)).toBe(true);
    expect(nextCheckInDay(dayOffset(-2), TODAY)).toBe(dayOffset(5));
    expect(nextCheckInDay(dayOffset(-10), TODAY)).toBe(TODAY);
  });
});

describe('robustness across noisy scales', () => {
  function seeded(seed: number) {
    let state = seed >>> 0;
    return () => {
      state = (state * 1664525 + 1013904223) >>> 0;
      return state / 2 ** 32;
    };
  }

  it('stays within 300 calories of the truth for 200 random people, and inside every safety limit', () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const random = seeded(seed);
      const trueMaintenance = 1800 + Math.round(random() * 1400);
      const intake = trueMaintenance - 750 + Math.round(random() * 1000);
      const startWeight = 130 + random() * 120;
      const weights: WeightPoint[] = [];
      const intakeDays: IntakeDay[] = [];
      for (let index = 0; index < 28; index += 1) {
        const day = dayOffset(index - 27);
        // Box-Muller: about 1 lb of daily water noise.
        const gaussian = Math.sqrt(-2 * Math.log(random() || 1e-9)) * Math.cos(2 * Math.PI * random());
        if (random() < 0.8) weights.push({ day, weightLbs: startWeight + ((intake - trueMaintenance) / KCAL_PER_LB) * index + gaussian });
        if (random() < 0.85) intakeDays.push({ day, calories: intake });
      }
      const currentCalorieGoal = 1400 + Math.round(random() * 1600);
      const profile: AdaptiveProfile = { ...adult, weightLbs: startWeight, goalWeightLbs: null, currentCalorieGoal };
      const result = computeAdaptiveTargets(input({
        profile,
        weights,
        intake: intakeDays,
        previous: { day: dayOffset(-7), estimatedMaintenance: trueMaintenance, trendWeightLbs: startWeight, learned: true },
      }));

      expect(result.mode, `seed ${seed}`).toBe('adaptive');
      expect(Math.abs(result.estimatedMaintenance - trueMaintenance), `seed ${seed}`).toBeLessThan(300);
      expect(result.recommendedCalories).toBeGreaterThanOrEqual(1200);
      if (!result.limits.floorApplied) expect(Math.abs(result.change)).toBeLessThanOrEqual(adaptiveConfig.maxWeeklyChangeKcal);
    }
  });
});
