import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST as guest } from '@/app/api/session/guest/route';
import { POST as mealAssistant } from '@/app/api/meal-assistant/route';
import { POST as diagnostics } from '@/app/api/diagnostics/route';
import { memoryStore, minute } from '@/lib/rate-limit/core';
import { clientIp } from '@/lib/rate-limit/identity';
import { limitRequest } from '@/lib/rate-limit/policy';
import { scrubErrorEvent } from '@/lib/observability/sentry-privacy';
import { globalAiLimit, redisSettings } from '@/lib/rate-limit/config';

function headers(ip: string) {
  return new Headers({ 'x-vercel-forwarded-for': ip });
}

describe('launch route boundaries', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('uses the standard daily budget and no Redis when optional configuration is absent', () => {
    vi.stubEnv('AI_DAILY_REQUEST_BUDGET', undefined);
    vi.stubEnv('UPSTASH_REDIS_REST_URL', undefined);
    vi.stubEnv('UPSTASH_REDIS_REST_TOKEN', undefined);
    expect(globalAiLimit()).toBe(10_000);
    expect(redisSettings()).toBeNull();
  });

  it('uses in-memory limits when starting a local production build without a database', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('VERCEL_ENV', undefined);
    vi.stubEnv('DATABASE_URL', undefined);
    const local = headers('192.0.2.80');
    expect(await limitRequest(local, 'ai', 'local-production-test')).toBeNull();
  });

  it('lets a crowd on one shared Wi-Fi address sign up, then limits guest creation per IP with Retry-After', async () => {
    const run = (ip: string) => guest(new Request('https://example.test/api/session/guest', { method: 'POST', headers: headers(ip) }));
    // A classroom of 60 people behind one address all get in; the 61st in the same window waits.
    const responses = await Promise.all(Array.from({ length: 61 }, () => run('192.0.2.10')));
    const blocked = responses.filter((response) => response.status === 429);
    expect(blocked).toHaveLength(1);
    const retry = Number(blocked[0].headers.get('Retry-After'));
    expect(retry).toBeGreaterThan(0);
    await expect(blocked[0].json()).resolves.toMatchObject({ retryAfterSeconds: retry });
    expect((await run('192.0.2.11')).status).toBe(200);
  });

  it('isolates users, resets windows, and caps total reservations across users and IPs', async () => {
    const store = memoryStore();
    const check = (user: string, now = 1) => limitRequest(headers('192.0.2.20'), 'ai', user, { store, now, aiBudget: 1000 });
    for (let i = 0; i < 20; i++) expect(await check('one')).toBeNull();
    expect((await check('one'))?.status).toBe(429);
    expect(await check('two')).toBeNull();
    expect(await check('one', minute)).toBeNull();
    const shared = memoryStore();
    const checkGlobal = (ip: string, user: string) => limitRequest(headers(ip), 'ai', user, {
      store: shared, now: 1, budgetCost: 2, aiBudget: 3,
    });
    expect(await checkGlobal('192.0.2.30', 'one')).toBeNull();
    const rejected = await checkGlobal('192.0.2.31', 'two');
    expect(rejected?.status).toBe(429);
    expect(await rejected?.json()).toMatchObject({ error: expect.stringContaining('search') });
  });

  it('keeps one address from spending everyone\'s daily AI budget on oversized requests', async () => {
    const store = memoryStore();
    let spent = 0;
    for (let i = 0; i < 1_000; i++) {
      const limited = await limitRequest(headers('192.0.2.36'), 'ai', `user-${i}`, { store, now: i * minute, budgetCost: 40 });
      if (!limited) spent += 40;
    }
    expect(spent).toBe(4_480);
    // A chat message still counts once, so a normal day is unchanged.
    const chat = memoryStore();
    let sent = 0;
    for (let i = 0; i < 400; i++) if (!await limitRequest(headers('192.0.2.37'), 'ai', 'one', { store: chat, now: i * minute, budgetCost: 4 })) sent++;
    expect(sent).toBe(300);
  });

  it('counts one IPv6 network as one address', () => {
    const ip = (value: string) => clientIp(headers(value));
    expect(ip('2001:db8:1:2::1')).toBe(ip('2001:db8:1:2:ffff:abcd:0:9'));
    expect(ip('2001:db8::1')).toBe(ip('2001:0db8:0:0:5::'));
    expect(ip('2001:db8:1:2::1')).not.toBe(ip('2001:db8:1:3::1'));
    expect(ip('::ffff:192.0.2.1')).toBe('192.0.2.1');
    expect(ip('192.0.2.1')).toBe('192.0.2.1');
  });

  it('tells Sentry when the app-wide daily AI budget runs out', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = memoryStore();
    const check = (user: string) => limitRequest(headers('192.0.2.35'), 'ai', user, { store, now: 3 * 60 * minute, aiBudget: 1 });
    expect(await check('first')).toBeNull();
    expect((await check('second'))?.status).toBe(429);
    expect((await check('third'))?.status).toBe(429);
    const logged = error.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('ai.daily_budget_exhausted'));
    expect(logged).toHaveLength(1);
    error.mockRestore();
  });

  it('fails open for writes and closed for AI when counters are unavailable', async () => {
    const store = { consume: () => { throw new Error('unavailable'); } };
    expect(await limitRequest(headers('192.0.2.40'), 'write', 'one', { store })).toBeNull();
    const blocked = await limitRequest(headers('192.0.2.41'), 'ai', 'one', { store });
    expect(blocked?.status).toBe(429);
    expect(blocked?.headers.get('Retry-After')).toBe('60');
  });

  it('rejects oversized AI input before it can reach the model', async () => {
    const state = { currentMealItems: [], pendingMeal: null, pendingClarification: null, lastAssistantQuestion: null,
      userCorrections: [], saved: false, mealType: 'lunch', userName: null, currentMealText: null, confidenceScore: 0.8 };
    const response = await mealAssistant(new Request('https://example.test/api/meal-assistant', {
      method: 'POST', body: JSON.stringify({ message: 'x'.repeat(1001), state, context: {} }),
    }));
    expect(response.status).toBe(413);
    expect(await response.json()).toHaveProperty('error');
  });

  it('rejects unexpected diagnostics fields and removes user content from error reports', async () => {
    const response = await diagnostics(new Request('https://example.test/api/diagnostics', {
      method: 'POST', body: JSON.stringify({ appVersion: '1.0', build: '10', osVersion: '17.0',
        events: [{ kind: 'backend', route: 'meals', status: 500, notes: 'a private meal' }] }),
    }));
    expect(response.status).toBe(400);
    const report = scrubErrorEvent({
      type: undefined,
      request: { data: 'a private meal', cookies: { session: 'session value' } },
      user: { email: 'private@example.test' },
      exception: { values: [{ type: 'Error', value: 'a private meal' }] },
      breadcrumbs: [{ message: 'a private meal' }],
    });
    expect(JSON.stringify(report)).not.toMatch(/private|session value/);
  });
});
