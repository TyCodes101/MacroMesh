import { prisma } from '@/lib/prisma';
import { day, hour, type CounterStore } from './core';
import { redisSettings } from './config';

// The longest window is a day, so a counter untouched for three can't be limiting anyone.
const EXPIRED_MS = 3 * day;
const PRUNE_EVERY_MS = 6 * hour;
let prunedAt = Number.NEGATIVE_INFINITY;

/** Clears old counters now and then, a batch at a time. A failure never blocks the request being counted. */
async function pruneExpired(now: number) {
  if (now - prunedAt < PRUNE_EVERY_MS) return;
  prunedAt = now;
  const cutoff = new Date(now - EXPIRED_MS);
  try {
    // The outer date check runs again on the locked row, so a counter reused meanwhile stays.
    await prisma.$executeRaw`
      DELETE FROM "RateLimitCounter"
      WHERE "windowStart" < ${cutoff} AND "key" IN (
        SELECT "key" FROM "RateLimitCounter" WHERE "windowStart" < ${cutoff} ORDER BY "windowStart" LIMIT 5000
      )`;
  } catch {
    console.warn(JSON.stringify({ event: 'rate_limit.prune_failed' }));
  }
}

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
    await pruneExpired(Date.now());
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
