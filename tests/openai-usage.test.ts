import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { memoryStore } from '@/lib/rate-limit/core';
import {
  dailySpendAlertUsd,
  estimateCostUsd,
  priceForModel,
  openAIPausedForMs,
  readUsage,
  recordSpend,
  resetOpenAIPauseForTests,
  withOpenAIUsageTracking,
} from '@/lib/observability/openai-usage';

const chatBody = {
  model: 'gpt-4.1-mini-2025-04-14',
  choices: [{ message: { content: 'Two eggs, toast. Secret meal text.' } }],
  usage: { prompt_tokens: 2_000, completion_tokens: 300, prompt_tokens_details: { cached_tokens: 1_000 } },
};

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' }, ...init });
}

async function flush() {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
}

afterEach(() => vi.restoreAllMocks());

describe('OpenAI usage pricing', () => {
  it('prices dated snapshots at their family rate and costs cached input at the cached rate', () => {
    expect(priceForModel('gpt-4.1-mini-2025-04-14')).toMatchObject({ known: true, price: { input: 0.4 } });
    expect(priceForModel('gpt-4.1-2025-04-14').price.input).toBe(2);
    const usage = readUsage(chatBody);
    expect(usage).toEqual({ model: 'gpt-4.1-mini-2025-04-14', inputTokens: 2_000, cachedInputTokens: 1_000, outputTokens: 300 });
    // 1,000 x $0.40 + 1,000 x $0.10 + 300 x $1.60, per million
    expect(estimateCostUsd(usage!)).toBeCloseTo(0.00098, 8);
  });

  it('costs an unknown model at the highest known rate', () => {
    expect(priceForModel('gpt-9-ultra')).toMatchObject({ known: false, price: { output: 10 } });
  });

  it('reads Responses API usage and ignores bodies without usage', () => {
    expect(readUsage({ model: 'gpt-4o-mini', usage: { input_tokens: 10, output_tokens: 5 } })).toMatchObject({ inputTokens: 10, outputTokens: 5 });
    expect(readUsage({ model: 'gpt-4o-mini' })).toBeNull();
    expect(readUsage('nope')).toBeNull();
    expect(readUsage({ model: 'x'.repeat(200), usage: { prompt_tokens: 1 } })?.model).toBe('unknown');
  });

  it('bounds the alert threshold', () => {
    expect(dailySpendAlertUsd({})).toBe(20);
    expect(dailySpendAlertUsd({ OPENAI_DAILY_SPEND_ALERT_USD: '5' })).toBe(5);
    expect(dailySpendAlertUsd({ OPENAI_DAILY_SPEND_ALERT_USD: '-1' })).toBe(20);
    expect(dailySpendAlertUsd({ OPENAI_DAILY_SPEND_ALERT_USD: '1e9' })).toBe(2_000);
  });
});

describe('daily spend alert', () => {
  it('alerts exactly once per UTC day when spend crosses the threshold', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const store = memoryStore();
    const now = Date.UTC(2026, 11, 4, 12);

    expect(await recordSpend(store, 0.6, now, 1)).toBe(false);
    expect(await recordSpend(store, 0.6, now, 1)).toBe(true);
    expect(await recordSpend(store, 0.6, now, 1)).toBe(false);
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][0]).toContain('openai.daily_spend_threshold');

    expect(await recordSpend(store, 0.6, now + 24 * 3_600_000, 1)).toBe(false);
  });
});

describe('fetch wrapper', () => {
  it('passes the response through untouched and logs usage without content', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const original = vi.fn(async () => jsonResponse(chatBody));
    const store = memoryStore();
    const tracked = withOpenAIUsageTracking(original, () => store);

    const response = await tracked('https://api.openai.com/v1/chat/completions', { method: 'POST', body: '{"messages":"prompt text"}' });
    expect(await response.json()).toEqual(chatBody);
    await flush();

    expect(info).toHaveBeenCalledTimes(1);
    const line = String(info.mock.calls[0][0]);
    expect(JSON.parse(line)).toMatchObject({ event: 'openai.usage', model: 'gpt-4.1-mini-2025-04-14', inputTokens: 2_000, costUsd: 0.00098 });
    expect(line).not.toMatch(/Secret meal text|prompt text|eggs/);
  });

  it('hands the spend accounting to keepAlive and records the cap before it resolves', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const writes: string[] = [];
    const inner = memoryStore();
    const store = { consume: (window: Parameters<typeof inner.consume>[0]) => { writes.push(window.key); return inner.consume(window); } };
    const kept: Promise<unknown>[] = [];
    const tracked = withOpenAIUsageTracking(async () => jsonResponse(chatBody), () => store, (work) => kept.push(work));

    await tracked('https://api.openai.com/v1/chat/completions', { method: 'POST' });
    expect(kept).toHaveLength(1);
    await kept[0];
    expect(writes.some((key) => key.startsWith('openai:spend-cap:'))).toBe(true);
    expect(writes.some((key) => key.startsWith('openai:spend:'))).toBe(true);
  });

  it('ignores other hosts, failed calls, and streaming responses', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const responses = [
      jsonResponse(chatBody),
      jsonResponse(chatBody, { status: 429 }),
      new Response('data: {}\n\n', { headers: { 'content-type': 'text/event-stream' } }),
      jsonResponse(chatBody),
    ];
    const tracked = withOpenAIUsageTracking(vi.fn(async () => responses.shift()!), () => null);

    await tracked('https://api.example.com/v1/chat/completions');
    await tracked('https://api.openai.com/v1/chat/completions');
    await tracked('https://api.openai.com/v1/chat/completions');
    await tracked('https://api.openai.com/v1/embeddings');
    await flush();

    expect(info).not.toHaveBeenCalled();
  });

  it('never fails the caller when the body is not JSON or the counter store throws', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const broken = withOpenAIUsageTracking(
      vi.fn(async () => new Response('not json', { headers: { 'content-type': 'application/json' } })),
      () => null,
    );
    await expect(broken('https://api.openai.com/v1/chat/completions')).resolves.toBeInstanceOf(Response);

    const throwingStore = { consume: () => { throw new Error('db down'); } };
    const tracked = withOpenAIUsageTracking(vi.fn(async () => jsonResponse(chatBody)), () => throwingStore);
    await expect(tracked('https://api.openai.com/v1/chat/completions')).resolves.toBeInstanceOf(Response);
    await flush();
  });
});

describe('pause after OpenAI refuses', () => {
  beforeEach(() => resetOpenAIPauseForTests());
  afterEach(() => {
    resetOpenAIPauseForTests();
    vi.restoreAllMocks();
  });

  const url = 'https://api.openai.com/v1/chat/completions';
  const refused = (code: string, retryAfter?: string) => new Response(
    JSON.stringify({ error: { code, type: code === 'insufficient_quota' ? 'insufficient_quota' : 'requests' } }),
    { status: 429, headers: { 'content-type': 'application/json', ...(retryAfter ? { 'retry-after': retryAfter } : {}) } },
  );

  it('answers OpenAI calls itself with 429 for the Retry-After window and logs once', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const original = vi.fn(async () => refused('rate_limit_exceeded', '2'));
    const fetcher = withOpenAIUsageTracking(original, () => null);
    expect((await fetcher(url, { method: 'POST' })).status).toBe(429);
    const paused = await fetcher(url, { method: 'POST' });
    expect(paused.status).toBe(429);
    expect(paused.headers.get('x-macromesh-openai-paused')).toBe('1');
    expect(await paused.json()).toMatchObject({ error: { code: 'rate_limit_exceeded' } });
    expect(original).toHaveBeenCalledTimes(1);
    expect(openAIPausedForMs()).toBeGreaterThan(0);
    expect(openAIPausedForMs()).toBeLessThanOrEqual(2_000);
    expect(error.mock.calls.filter(([line]) => String(line).includes('openai.rate_limited'))).toHaveLength(1);
  });

  it('caps a long Retry-After at 30 seconds and pauses five minutes when the account is out of credit', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await withOpenAIUsageTracking(async () => refused('rate_limit_exceeded', '600'), () => null)(url);
    expect(openAIPausedForMs()).toBeLessThanOrEqual(30_000);
    resetOpenAIPauseForTests();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await withOpenAIUsageTracking(async () => refused('insufficient_quota'), () => null)(url);
    expect(openAIPausedForMs()).toBeGreaterThan(4 * 60_000);
    expect(error.mock.calls.some(([line]) => String(line).includes('openai.quota_exhausted'))).toBe(true);
  });

  it('leaves other hosts and other OpenAI errors alone', async () => {
    const original = vi.fn(async () => new Response('{}', { status: 500, headers: { 'content-type': 'application/json' } }));
    const fetcher = withOpenAIUsageTracking(original, () => null);
    await fetcher(url);
    expect(openAIPausedForMs()).toBe(0);
    const usda = vi.fn(async () => refused('rate_limit_exceeded', '5'));
    await withOpenAIUsageTracking(usda, () => null)('https://api.nal.usda.gov/fdc/v1/foods/search');
    expect(openAIPausedForMs()).toBe(0);
  });

  describe('when OpenAI stops answering', () => {
    beforeEach(() => vi.useFakeTimers({ now: new Date('2026-12-24T12:00:00Z') }));
    afterEach(() => vi.useRealTimers());

    /** Each call is cut off after `waitMs`, unless `answers` is true by then. */
    const outage = (state: { answers: boolean; waitMs: number }) => vi.fn(async () => {
      if (state.answers) return jsonResponse(chatBody);
      await vi.advanceTimersByTimeAsync(state.waitMs);
      throw new Error('Request timed out.');
    });

    it('pauses after three long timeouts, checks with one call, and resumes on an answer', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const state = { answers: false, waitMs: 12_000 };
      const original = outage(state);
      const fetcher = withOpenAIUsageTracking(original, () => null);
      for (let i = 0; i < 3; i += 1) await expect(fetcher(url)).rejects.toThrow('timed out');
      expect((await fetcher(url)).status).toBe(429);
      expect(original).toHaveBeenCalledTimes(3);
      expect(error.mock.calls.filter(([line]) => String(line).includes('openai.not_answering'))).toHaveLength(1);

      // Still down when the pause ends: one call checks, the next is answered at once, and the pause starts again.
      vi.advanceTimersByTime(31_000);
      const check = fetcher(url);
      expect((await fetcher(url)).status).toBe(429);
      await expect(check).rejects.toThrow('timed out');
      expect(openAIPausedForMs()).toBeGreaterThan(20_000);

      vi.advanceTimersByTime(31_000);
      state.answers = true;
      expect((await fetcher(url)).status).toBe(200);
      expect((await fetcher(url)).status).toBe(200);
      expect(openAIPausedForMs()).toBe(0);
    });

    it('does not pause for short timeouts, or when answers come in between', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const state = { answers: false, waitMs: 2_500 };
      const fetcher = withOpenAIUsageTracking(outage(state), () => null);
      for (let i = 0; i < 6; i += 1) await expect(fetcher(url)).rejects.toThrow('timed out');
      expect(openAIPausedForMs()).toBe(0);

      state.waitMs = 12_000;
      for (let i = 0; i < 4; i += 1) {
        state.answers = false;
        await expect(fetcher(url)).rejects.toThrow('timed out');
        state.answers = true;
        await fetcher(url);
      }
      expect(openAIPausedForMs()).toBe(0);
    });
  });
});
