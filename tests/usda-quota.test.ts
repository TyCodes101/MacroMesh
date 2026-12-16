import { afterEach, describe, expect, it, vi } from 'vitest';
import { usdaProvider } from '@/lib/nutrition/providers/usda';
import { noteUsdaResponse, resetUsdaQuotaForTests, usdaPaused } from '@/lib/nutrition/providers/usdaQuota';
import { normalizeFoodQuery } from '@/lib/nutrition/normalizeFoodQuery';

function usdaResponse(status: number, remaining?: number) {
  return { status, headers: new Headers(remaining === undefined ? {} : { 'x-ratelimit-remaining': String(remaining) }) };
}

describe('USDA hourly quota', () => {
  afterEach(() => {
    resetUsdaQuotaForTests();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('pauses after a 429 or an exhausted quota, logs once, and resumes after five minutes', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(usdaPaused(0)).toBe(false);
    noteUsdaResponse(usdaResponse(429), 0);
    noteUsdaResponse(usdaResponse(429), 1_000);
    expect(usdaPaused(60_000)).toBe(true);
    expect(usdaPaused(1_000 + 5 * 60_000)).toBe(false);
    expect(error.mock.calls.filter(([line]) => String(line).includes('usda.rate_limited'))).toHaveLength(1);
    resetUsdaQuotaForTests();
    noteUsdaResponse(usdaResponse(200, 0), 0);
    expect(usdaPaused(1)).toBe(true);
  });

  it('warns when the hourly quota runs low, at most every ten minutes', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    noteUsdaResponse(usdaResponse(200, 900), 20 * 60_000);
    noteUsdaResponse(usdaResponse(200, 99), 20 * 60_000);
    noteUsdaResponse(usdaResponse(200, 50), 21 * 60_000);
    noteUsdaResponse(usdaResponse(200, 40), 31 * 60_000);
    expect(warn.mock.calls.filter(([line]) => String(line).includes('usda.quota_low'))).toHaveLength(2);
  });

  it('stops calling USDA while paused and returns no match instead of a guess', async () => {
    vi.stubEnv('USDA_FDC_API_KEY', 'test-key');
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fetchMock = vi.fn(async () => new Response('{"error":{"code":"OVER_RATE_LIMIT"}}', {
      status: 429, headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock as unknown as typeof fetch);
    const lookup = (text: string) => usdaProvider.lookup!({ mealType: 'lunch', normalizedQuery: normalizeFoodQuery(text), trace: undefined } as never);
    await expect(lookup('quota test banana')).resolves.toBeNull();
    const callsAfterFirst = fetchMock.mock.calls.length;
    expect(callsAfterFirst).toBe(1);
    await expect(lookup('quota test apple')).resolves.toBeNull();
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
  });
});
