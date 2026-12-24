import { beforeEach, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/analytics/route';

const weights = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({
  prisma: { meal: { findMany: async () => [] }, weightEntry: { findMany: weights } },
}));
vi.mock('@/lib/current-user', () => ({
  getCurrentUserWithProfile: async () => ({ id: 'guest', profile: { dailyCalorieGoal: 2100, proteinGoal: 120 } }),
  hasDatabaseConnectionString: () => true,
}));
vi.mock('@/lib/request-day', () => ({ getRequestToday: () => '2026-12-31' }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: async () => null }));
vi.mock('@/lib/persistence', () => ({ logWriteFailure: vi.fn() }));

const read = async (query = '') => (await GET(new Request('https://example.test/api/analytics' + query))).json();
beforeEach(() => {
  weights.mockReset().mockResolvedValue([]);
});

it('leaves history out of standard responses', async () => {
  expect(await read()).not.toHaveProperty('weightEntries');
});

it('uses one user-scoped read for both the trend and requested history', async () => {
  weights.mockResolvedValue([{ id: 'w', date: new Date('2026-12-30'), weightLbs: 180 }]);
  const data = await read('?includeWeights=1');
  expect(weights).toHaveBeenCalledTimes(1);
  expect(weights).toHaveBeenCalledWith({
    where: { userId: 'guest' }, take: 30, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
    select: { id: true, date: true, weightLbs: true, measuredAt: true, createdAt: true },
  });
  expect(data.weightTrend.latestWeightLbs).toBe(180);
  expect(data.weightEntries).toEqual([{ id: 'w', date: '2026-12-30T00:00:00.000Z', weightLbs: 180 }]);
});

it('distinguishes empty history from a failed lookup so iOS can fall back', async () => {
  expect((await read('?includeWeights=1')).weightEntries).toEqual([]);
  weights.mockRejectedValueOnce(new Error('offline'));
  expect(await read('?includeWeights=1')).not.toHaveProperty('weightEntries');
});
