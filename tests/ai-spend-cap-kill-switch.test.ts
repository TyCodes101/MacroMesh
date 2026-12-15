import { afterEach, describe, expect, it, vi } from 'vitest';

import { getServerOpenAIApiKey, isAiDisabled } from '@/lib/ai/runtimeConfig';
import { dailySpendCapUsd, isDailySpendCapped, recordSpendCap } from '@/lib/observability/openai-usage';
import { day, memoryStore } from '@/lib/rate-limit/core';
import { limitRequest } from '@/lib/rate-limit/policy';

const headers = () => new Headers({ 'x-vercel-forwarded-for': '192.0.2.80' });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('AI kill switch', () => {
  it('hides the OpenAI key from every call site when AI_DISABLED is on', () => {
    expect(getServerOpenAIApiKey({ OPENAI_API_KEY: 'sk-test' })).toBe('sk-test');
    for (const flag of ['1', 'true', 'on', 'YES']) {
      expect(isAiDisabled({ AI_DISABLED: flag })).toBe(true);
      expect(getServerOpenAIApiKey({ OPENAI_API_KEY: 'sk-test', AI_DISABLED: flag })).toBeNull();
    }
    expect(getServerOpenAIApiKey({ OPENAI_API_KEY: 'sk-test', AI_DISABLED: '0' })).toBe('sk-test');
  });
});

describe('daily spend cap', () => {
  it('bounds the configured cap', () => {
    expect(dailySpendCapUsd({})).toBe(60);
    expect(dailySpendCapUsd({ OPENAI_DAILY_SPEND_CAP_USD: '15' })).toBe(15);
    expect(dailySpendCapUsd({ OPENAI_DAILY_SPEND_CAP_USD: '-1' })).toBe(60);
    expect(dailySpendCapUsd({ OPENAI_DAILY_SPEND_CAP_USD: '99999' })).toBe(2_000);
  });

  it('flips once the cap is crossed, logs once, and clears the next UTC day', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = memoryStore();
    const now = Date.UTC(2026, 11, 15, 12);

    expect(await isDailySpendCapped(store, now)).toBe(false);
    expect(await recordSpendCap(store, 0.6, now, 1)).toBe(false);
    expect(await isDailySpendCapped(store, now)).toBe(false);
    expect(await recordSpendCap(store, 0.6, now, 1)).toBe(true);
    expect(await recordSpendCap(store, 0.6, now, 1)).toBe(true);
    expect(await isDailySpendCapped(store, now)).toBe(true);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toContain('openai.daily_spend_cap_reached');

    expect(await isDailySpendCapped(store, now + day)).toBe(false);
  });

  it('refuses AI and menu requests while capped and leaves other routes alone', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const store = memoryStore();
    const now = Date.UTC(2026, 11, 15, 23, 0);
    await recordSpendCap(store, 2, now, 1);

    const ai = await limitRequest(headers(), 'ai', 'user-1', { store, now, aiBudget: 1000 });
    expect(ai?.status).toBe(429);
    await expect(ai?.json()).resolves.toMatchObject({ error: expect.stringContaining('search'), retryAfterSeconds: 3600 });
    expect((await limitRequest(headers(), 'menu', 'user-1', { store, now }))?.status).toBe(429);
    expect(await limitRequest(headers(), 'lookup', 'user-1', { store, now })).toBeNull();
    expect(await limitRequest(headers(), 'ai', 'user-1', { store, now: now + 2 * 3_600_000, aiBudget: 1000 })).toBeNull();
  });

  it('fails open when only the cap flag cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const inner = memoryStore();
    const flaky = { consume: (window: Parameters<typeof inner.consume>[0]) => {
      if (window.key.startsWith('openai:spend-capped')) throw new Error('down');
      return inner.consume(window);
    } };
    expect(await limitRequest(headers(), 'ai', 'user-1', { store: flaky, now: 1, aiBudget: 1000 })).toBeNull();
  });
});
