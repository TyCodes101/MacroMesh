import { beforeEach, expect, it, vi } from 'vitest';

const queryRaw = vi.hoisted(() => vi.fn());
vi.mock('@/lib/prisma', () => ({ prisma: { $queryRaw: queryRaw } }));
import { sharedCounterStore } from '@/lib/rate-limit/store';

beforeEach(() => { queryRaw.mockReset(); vi.stubEnv('KV_REST_API_URL', ''); vi.stubEnv('UPSTASH_REDIS_REST_URL', ''); });

// The table only accepts positive counts, so the spend-cap check must not write a zero row.
it('reads the window for a zero-cost check instead of writing to it', async () => {
  const check = () => sharedCounterStore().consume({ key: 'spend-capped', start: 0, limit: 0, cost: 0, duration: 1000 });
  queryRaw.mockResolvedValueOnce([]);
  expect(await check()).toBe(true);
  queryRaw.mockResolvedValueOnce([{ count: 1 }]);
  expect(await check()).toBe(false);
  for (const [sql] of queryRaw.mock.calls) expect((sql as string[]).join('?')).not.toMatch(/INSERT|UPDATE/);
});
