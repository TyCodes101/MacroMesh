import { expect, it } from 'vitest';

import { buildWeeklyTrendFromMeals } from '@/lib/dashboard-aggregation';

function meal(date: Date, totalCalories: number) {
  return {
    date, totalCalories, totalProtein: 30, totalCarbs: 60, totalFat: 10,
    totalFiber: 4, totalSugar: 5, totalSodium: 300,
  };
}

it('uses UTC boundaries and rounds only after summing each day', () => {
  const meals = [
    meal(new Date('2026-01-02T00:00:00Z'), 900),
    meal(new Date('2026-01-01T23:59:59.999Z'), 123.3),
    meal(new Date('2025-12-25T23:59:59.999Z'), 800),
    meal(new Date('2025-12-26T00:00:00Z'), 200),
    meal(new Date('2025-12-31T22:00:00-05:00'), 100.3),
  ];
  const trend = buildWeeklyTrendFromMeals(meals, '2026-01-02T01:30:00+02:00', 2100);
  expect(trend.map(day => day.calories)).toEqual([200, 0, 0, 0, 0, 0, 224]);
  expect(trend[0]).toEqual({ date: '2025-12-26', calories: 200, goal: 2100 });
  expect(trend[6].date).toBe('2026-01-01');
});

it('rejects invalid dates instead of silently dropping a meal', () => {
  expect(() => buildWeeklyTrendFromMeals([meal(new Date(NaN), 100)], '2026-01-01', 2100)).toThrow(RangeError);
});

it.runIf(process.env.BENCH_DASHBOARD === '1')('profiles weekly calorie trend', () => {
  const today = new Date('2026-01-14T00:00:00Z');
  for (const size of [56, 5600]) {
    const meals = Array.from({ length: size }, (_, i) =>
      meal(new Date(Date.UTC(2026, 0, 14 - (i % 14), i % 24)), 450));
    const iterations = size === 56 ? 500 : 5;
    const run = () => buildWeeklyTrendFromMeals(meals, today, 2100);
    for (let i = 0; i < 20; i++) run();
    const samples = Array.from({ length: 15 }, () => {
      let checksum = 0;
      const start = performance.now();
      for (let i = 0; i < iterations; i++) checksum += run()[6].calories;
      const elapsed = performance.now() - start;
      expect(checksum).toBe(iterations * (size / 14) * 450);
      return elapsed * 1000 / iterations;
    }).sort((a, b) => a - b);
    console.log({ size, medianMicroseconds: samples[7], maxMicroseconds: samples[14] });
  }
});
