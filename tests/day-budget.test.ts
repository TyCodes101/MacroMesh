import { beforeEach, expect, it, vi } from 'vitest';
import { getDashboardData, getDayBudget } from '@/lib/dashboard';

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  user: vi.fn(),
  connected: vi.fn(),
}));
vi.mock('@/lib/prisma', () => ({ prisma: { meal: { findMany: mocks.findMany } } }));
vi.mock('@/lib/current-user', () => ({
  getCurrentUserWithProfile: mocks.user,
  hasDatabaseConnectionString: mocks.connected,
}));
vi.mock('@/lib/request-day', () => ({ getRequestToday: () => '2026-12-31' }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.user.mockResolvedValue({ id: 'guest', profile: { dailyCalorieGoal: 2033, proteinGoal: 120 } });
  mocks.connected.mockReturnValue(true);
  mocks.findMany.mockResolvedValue([]);
});

it('reads only the request day and matches dashboard rounding and fixture exclusions', async () => {
  const meal = {
    date: new Date('2026-12-31'), createdAt: new Date('2026-12-31'), mealType: 'LUNCH',
    rawText: 'toast', items: [], totalCalories: 100.25, totalProtein: 5.4, totalCarbs: 13.6,
    totalFat: 3, totalFiber: 2, totalSugar: 1, totalSodium: 120,
  };
  mocks.findMany.mockResolvedValue([meal, meal, { ...meal, rawText: 'test fixture' },
    { ...meal, items: [{ foodName: 'QA meal' }] }]);
  const full = await getDashboardData();
  expect(mocks.findMany).toHaveBeenCalledTimes(2);
  mocks.findMany.mockClear();
  const budget = await getDayBudget(await mocks.user());
  expect(budget?.mealCount).toBe(2);
  expect(budget?.totals).toEqual(full?.totals);
  expect(budget?.macroGoals).toEqual(full?.macroGoals);
  expect(budget?.remainingCalories).toBe(full?.remainingCalories);
  expect(mocks.findMany).toHaveBeenCalledTimes(1);
  expect(mocks.findMany.mock.calls[0][0].where).toEqual({
    userId: 'guest', date: { gte: new Date('2026-12-31'), lt: new Date('2027-01-01') },
  });
});

it('preserves missing profiles, empty days and offline goals without reading storage offline', async () => {
  expect(await getDayBudget(null)).toBeNull();
  const user = await mocks.user();
  const empty = await getDayBudget(user);
  expect(empty).toMatchObject({ mealCount: 0, remainingCalories: 2033 });
  mocks.connected.mockReturnValue(false);
  expect(await getDayBudget(user)).toEqual(empty);
  expect(mocks.findMany).toHaveBeenCalledTimes(1);
});
