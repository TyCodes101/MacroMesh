import { limits } from '@/lib/rate-limit/config';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  ReplayBudgetError,
  ReplayStore,
  canonicalBody,
  replayKey,
  replayModeFromEnv,
  sanitizedPath,
  withReplay,
} from '@/lib/testing/replay-fetch';
import { limitRequest } from '@/lib/rate-limit/policy';

const dirs: string[] = [];
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'replay-'));
  dirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

const completion = {
  model: 'gpt-4.1-mini-2025-04-14',
  choices: [{ message: { content: '{"items":[]}' } }],
  usage: { prompt_tokens: 2_000, completion_tokens: 500 },
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const openaiCall = (content: string, user = 'guest-a') => [
  'https://api.openai.com/v1/chat/completions',
  { method: 'POST', body: JSON.stringify({ model: 'gpt-4.1-mini', user, messages: [{ role: 'user', content }] }) },
] as const;

describe('replay mode switch', () => {
  it('is off by default and can never turn on inside a Vercel deployment', () => {
    expect(replayModeFromEnv({})).toBeNull();
    expect(replayModeFromEnv({ MACROMESH_REPLAY: 'off' })).toBeNull();
    expect(replayModeFromEnv({ MACROMESH_REPLAY: '1' })).toBe('replay');
    expect(replayModeFromEnv({ MACROMESH_REPLAY: 'record' })).toBe('record');
    expect(replayModeFromEnv({ MACROMESH_REPLAY: '1', VERCEL: '1' })).toBeNull();
    expect(replayModeFromEnv({ MACROMESH_REPLAY: 'record', VERCEL_ENV: 'production' })).toBeNull();
  });
});

describe('replay keys', () => {
  it('ignore credentials, query order, key order, and per-guest ids', () => {
    const a = replayKey('GET', new URL('https://api.nal.usda.gov/fdc/v1/foods/search?api_key=SECRET1&query=egg&pageSize=5'), '');
    const b = replayKey('get', new URL('https://api.nal.usda.gov/fdc/v1/foods/search?pageSize=5&query=egg&api_key=OTHER'), '');
    expect(a).toBe(b);
    expect(sanitizedPath(new URL('https://x.test/p?api_key=SECRET&q=1'))).toBe('/p?q=1');
    expect(canonicalBody('{"b":1,"a":{"d":2,"c":3},"user":"guest-1"}')).toBe('{"a":{"c":3,"d":2},"b":1}');
  });

  it('change when the prompt changes', () => {
    const url = new URL('https://api.openai.com/v1/chat/completions');
    expect(replayKey('POST', url, '{"messages":["2 eggs"]}')).not.toBe(replayKey('POST', url, '{"messages":["3 eggs"]}'));
  });
});

describe('replaying fetch', () => {
  it('records an OpenAI answer once, then replays it with no live call', async () => {
    const dir = tempDir();
    const live = vi.fn(async () => json(completion));
    const first = withReplay(live, new ReplayStore(dir, 'replay', { maxLiveCalls: 5, maxLiveUsd: 1 }), 'replay');
    await (await first(...openaiCall('2 eggs', 'guest-a'))).json();
    expect(live).toHaveBeenCalledTimes(1);

    // A fresh server process (new store from disk) and a different guest id: still a hit, zero budget needed.
    const store = new ReplayStore(dir, 'replay', { maxLiveCalls: 0, maxLiveUsd: 0 });
    const second = withReplay(live, store, 'replay');
    const response = await second(...openaiCall('2 eggs', 'guest-b'));
    expect(await response.json()).toEqual(completion);
    expect(response.headers.get('x-macromesh-replay')).toBe('hit');
    expect(live).toHaveBeenCalledTimes(1);
    expect(store.stats).toMatchObject({ hits: 1, openaiLiveCalls: 0, openaiBlocked: 0 });
  });

  it('fails closed on an OpenAI miss past the call or dollar cap, and reports it', async () => {
    const dir = tempDir();
    const live = vi.fn(async () => json(completion));
    const store = new ReplayStore(dir, 'replay', { maxLiveCalls: 1, maxLiveUsd: 5 });
    const replaying = withReplay(live, store, 'replay');
    await replaying(...openaiCall('first'));
    await expect(replaying(...openaiCall('second'))).rejects.toBeInstanceOf(ReplayBudgetError);
    expect(live).toHaveBeenCalledTimes(1);
    const stats = JSON.parse(readFileSync(join(dir, 'stats.json'), 'utf8'));
    expect(stats).toMatchObject({ openaiLiveCalls: 1, openaiBlocked: 1 });
    expect(stats.openaiLiveUsd).toBeGreaterThan(0);

    const broke = new ReplayStore(tempDir(), 'replay', { maxLiveCalls: 100, maxLiveUsd: 0 });
    await expect(withReplay(live, broke, 'replay')(...openaiCall('third'))).rejects.toBeInstanceOf(ReplayBudgetError);
    expect(live).toHaveBeenCalledTimes(1);
  });

  it('lets free providers go live on a miss, never stores keys, and skips throttled answers', async () => {
    const dir = tempDir();
    const live = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('query=bad') ? json({ error: 'rate limited' }, 429) : json({ foods: [{ fdcId: 1 }] }));
    const store = new ReplayStore(dir, 'replay', { maxLiveCalls: 0, maxLiveUsd: 0 });
    const replaying = withReplay(live, store, 'replay');
    await replaying('https://api.nal.usda.gov/fdc/v1/foods/search?api_key=REALKEY123&query=egg');
    await replaying('https://api.nal.usda.gov/fdc/v1/foods/search?api_key=REALKEY123&query=bad');
    await replaying('https://api.nal.usda.gov/fdc/v1/foods/search?api_key=REALKEY123&query=egg');
    expect(live).toHaveBeenCalledTimes(2);
    const saved = readFileSync(join(dir, 'store.jsonl'), 'utf8');
    expect(saved).not.toContain('REALKEY123');
    expect(saved.trim().split('\n')).toHaveLength(1);
    expect(store.stats).toMatchObject({ hits: 1, freeLiveCalls: 2 });
  });

  it('never stores the FatSecret token and fakes it when replaying', async () => {
    const dir = tempDir();
    const live = vi.fn(async () => json({ access_token: 'REAL-TOKEN', expires_in: 100 }));
    const replaying = withReplay(live, new ReplayStore(dir, 'replay', { maxLiveCalls: 0, maxLiveUsd: 0 }), 'replay');
    const token = await (await replaying('https://oauth.fatsecret.com/connect/token', { method: 'POST', body: 'grant_type=client_credentials' })).json();
    expect(token.access_token).toBe('replay-token');
    expect(live).not.toHaveBeenCalled();

    const recording = withReplay(live, new ReplayStore(dir, 'record', { maxLiveCalls: 0, maxLiveUsd: 0 }), 'record');
    await recording('https://oauth.fatsecret.com/connect/token', { method: 'POST', body: 'grant_type=client_credentials' });
    expect(live).toHaveBeenCalledTimes(1);
    expect(() => readFileSync(join(dir, 'store.jsonl'), 'utf8')).toThrow();
  });

  it('passes unrelated hosts straight through', async () => {
    const live = vi.fn(async () => json({ ok: true }));
    const store = new ReplayStore(tempDir(), 'replay', { maxLiveCalls: 0, maxLiveUsd: 0 });
    await withReplay(live, store, 'replay')('https://appleid.apple.com/auth/keys');
    expect(live).toHaveBeenCalledTimes(1);
    expect(store.stats.hits + store.stats.freeLiveCalls).toBe(0);
  });
});

describe('rate limits during a local replay sweep', () => {
  it('are skipped only when replay is active off Vercel', async () => {
    const headers = new Headers({ 'x-forwarded-for': '203.0.113.9' });
    vi.stubEnv('MACROMESH_REPLAY', '1');
    vi.stubEnv('VERCEL', '');
    vi.stubEnv('VERCEL_ENV', '');
    for (let i = 0; i < 2 * limits.guestHour; i += 1) expect(await limitRequest(headers, 'guest')).toBeNull();
    vi.stubEnv('VERCEL', '1');
    let blocked: Response | null = null;
    for (let i = 0; i < 2 * limits.guestHour && !blocked; i += 1) blocked = await limitRequest(headers, 'guest');
    expect(blocked?.status).toBe(429);
  });
});
