import { prisma } from '@/lib/prisma';
import type { CounterStore } from './core';
import { redisSettings } from './config';

const postgres: CounterStore = {
  async consume(window) {
    // Keep a single row per policy and identity. A new window resets it atomically.
    if (window.cost > window.limit) return false;
    // A zero-cost consume only asks whether the window still has room. Writing a zero row would break the
    // table's positive-count check, so read the current window instead.
    if (window.cost === 0) {
      const current = await prisma.$queryRaw<{ count: number }[]>`
        SELECT "count" FROM "RateLimitCounter"
        WHERE "key" = ${window.key} AND "windowStart" >= ${new Date(window.start)}
      `;
      return (current[0]?.count ?? 0) <= window.limit;
    }
    const result = await prisma.$queryRaw<{ count: number }[]>`
      INSERT INTO "RateLimitCounter" ("key", "windowStart", "count")
      VALUES (${window.key}, ${new Date(window.start)}, ${window.cost}::integer)
      ON CONFLICT ("key") DO UPDATE SET
        "windowStart" = EXCLUDED."windowStart",
        "count" = CASE WHEN "RateLimitCounter"."windowStart" < EXCLUDED."windowStart"
          THEN EXCLUDED."count" ELSE "RateLimitCounter"."count" + EXCLUDED."count" END
      WHERE "RateLimitCounter"."windowStart" < EXCLUDED."windowStart"
        OR ("RateLimitCounter"."windowStart" = EXCLUDED."windowStart" AND "RateLimitCounter"."count" <= ${window.limit - window.cost})
      RETURNING "count"
    `;
    return result.length === 1;
  },
};

export function sharedCounterStore(): CounterStore {
  const redis = redisSettings();
  if (!redis) return postgres;
  return {
    async consume(window) {
      const lua = `local n = tonumber(redis.call('GET', KEYS[1]) or '0')
        local cost = tonumber(ARGV[3])
        if n + cost > tonumber(ARGV[1]) then return 0 end
        if redis.call('INCRBY', KEYS[1], cost) == cost then redis.call('PEXPIRE', KEYS[1], ARGV[2]) end
        return 1`;
      const response = await fetch(redis.url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + redis.token, 'Content-Type': 'application/json' },
        body: JSON.stringify(['EVAL', lua, 1, 'macromesh:' + window.key + ':' + window.start, window.limit, window.duration, window.cost]),
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(2_000),
      });
      if (!response.ok) throw new Error('Counter service unavailable');
      const { result } = await response.json();
      if (result !== 0 && result !== 1) throw new Error('Counter service returned an invalid result');
      return result === 1;
    },
  };
}
