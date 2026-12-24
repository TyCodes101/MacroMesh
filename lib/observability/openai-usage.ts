import { day, fixedWindow, type CounterStore } from '@/lib/rate-limit/core';
import { log } from '@/lib/observability/log';

/**
 * Token usage and estimated spend for every OpenAI call the server makes.
 *
 * Only one of the app's OpenAI call sites measured itself; the main chat pipeline did not. Instead of editing
 * each caller, `withOpenAIUsageTracking` wraps `fetch` once at startup (see instrumentation.ts). The OpenAI SDK
 * picks up the global `fetch` when a client is constructed, so every call is observed without touching the
 * food pipeline.
 */

/** USD per 1M tokens. Keep in step with https://openai.com/api/pricing when the models change. */
export const OPENAI_PRICES_PER_MILLION: Record<string, { input: number; cachedInput: number; output: number }> = {
  'gpt-4.1-mini': { input: 0.4, cachedInput: 0.1, output: 1.6 },
  'gpt-4.1-nano': { input: 0.1, cachedInput: 0.025, output: 0.4 },
  'gpt-4.1': { input: 2, cachedInput: 0.5, output: 8 },
  'gpt-4o-mini': { input: 0.15, cachedInput: 0.075, output: 0.6 },
  'gpt-4o': { input: 2.5, cachedInput: 1.25, output: 10 },
};

/** Unknown models are costed at the most expensive known rate, so a new model can't hide spend. */
const FALLBACK_PRICE = { input: 2.5, cachedInput: 1.25, output: 10 };

export const DEFAULT_DAILY_SPEND_ALERT_USD = 20;
/** Hard stop: past this estimated spend in a UTC day, AI routes refuse until midnight UTC. */
export const DEFAULT_DAILY_SPEND_CAP_USD = 60;
const SPEND_CAPPED_KEY = 'openai:spend-capped';

export type OpenAIUsage = {
  model: string;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
};

export function priceForModel(model: string) {
  // Dated snapshots ("gpt-4.1-mini-2025-04-14") share their family's price. Longest match wins.
  const family = Object.keys(OPENAI_PRICES_PER_MILLION)
    .filter((name) => model === name || model.startsWith(name + '-'))
    .sort((a, b) => b.length - a.length)[0];
  return family ? { price: OPENAI_PRICES_PER_MILLION[family], known: true } : { price: FALLBACK_PRICE, known: false };
}

export function estimateCostUsd(usage: OpenAIUsage) {
  const { price } = priceForModel(usage.model);
  const cached = Math.min(usage.cachedInputTokens, usage.inputTokens);
  const uncached = usage.inputTokens - cached;
  return (uncached * price.input + cached * price.cachedInput + usage.outputTokens * price.output) / 1_000_000;
}

function finiteCount(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.round(value) : 0;
}

/** Reads usage from a Chat Completions or Responses API body. Returns null when there is none. */
export function readUsage(body: unknown): OpenAIUsage | null {
  if (typeof body !== 'object' || body === null) return null;
  const record = body as Record<string, unknown>;
  const usage = record.usage as Record<string, unknown> | undefined;
  if (!usage || typeof usage !== 'object') return null;

  const inputTokens = finiteCount(usage.prompt_tokens ?? usage.input_tokens);
  const outputTokens = finiteCount(usage.completion_tokens ?? usage.output_tokens);
  const details = (usage.prompt_tokens_details ?? usage.input_tokens_details) as Record<string, unknown> | undefined;
  const cachedInputTokens = finiteCount(details?.cached_tokens);
  const model = typeof record.model === 'string' && /^[a-zA-Z0-9:_.-]{1,80}$/.test(record.model) ? record.model : 'unknown';
  if (!inputTokens && !outputTokens) return null;
  return { model, inputTokens, cachedInputTokens, outputTokens };
}

export function dailySpendAlertUsd(env: Record<string, string | undefined> = process.env) {
  const value = Number(env.OPENAI_DAILY_SPEND_ALERT_USD);
  return Number.isFinite(value) && value > 0 ? Math.min(value, 2_000) : DEFAULT_DAILY_SPEND_ALERT_USD;
}

export function dailySpendCapUsd(env: Record<string, string | undefined> = process.env) {
  const value = Number(env.OPENAI_DAILY_SPEND_CAP_USD);
  return Number.isFinite(value) && value > 0 ? Math.min(value, 2_000) : DEFAULT_DAILY_SPEND_CAP_USD;
}

/**
 * Adds a call's cost to today's capped total. The first call that would cross the cap sets today's
 * capped flag, logs one error-level event, and returns true. Calls already in flight still finish.
 */
export async function recordSpendCap(store: CounterStore, costUsd: number, now = Date.now(), capUsd = dailySpendCapUsd()) {
  const micro = Math.max(1, Math.round(costUsd * 1_000_000));
  const underCap = await store.consume(fixedWindow('openai:spend-cap', day, Math.round(capUsd * 1_000_000), now, micro));
  if (underCap) return false;
  const firstToday = await store.consume(fixedWindow(SPEND_CAPPED_KEY, day, 1, now));
  if (firstToday) {
    log.error('openai.daily_spend_cap_reached', { route: 'openai', capUsd, day: new Date(now).toISOString().slice(0, 10) });
  }
  return true;
}

/**
 * Whether today's spend has crossed the cap. A zero-cost, zero-limit consume reads the flag without setting it
 * in every store (memory, Postgres, Redis): it passes while the flag is 0 and fails once the flag is 1.
 */
export async function isDailySpendCapped(store: CounterStore, now = Date.now()) {
  return !(await store.consume(fixedWindow(SPEND_CAPPED_KEY, day, 0, now, 0)));
}

/**
 * Adds a call's cost to today's UTC total and raises one error-level event (which Sentry turns into an alert
 * when SENTRY_DSN is set) the first time the day's estimated spend crosses the threshold.
 */
export async function recordSpend(store: CounterStore, costUsd: number, now = Date.now(), thresholdUsd = dailySpendAlertUsd()) {
  // Counters are integers; track micro-dollars. The threshold cap above keeps this inside a 32-bit column.
  const micro = Math.max(1, Math.round(costUsd * 1_000_000));
  const limit = Math.round(thresholdUsd * 1_000_000);
  const underThreshold = await store.consume(fixedWindow('openai:spend', day, limit, now, micro));
  if (underThreshold) return false;

  const firstToday = await store.consume(fixedWindow('openai:spend-alerted', day, 1, now));
  if (firstToday) {
    log.error('openai.daily_spend_threshold', { route: 'openai', thresholdUsd, day: new Date(now).toISOString().slice(0, 10) });
  }
  return firstToday;
}

function isOpenAICompletionUrl(input: RequestInfo | URL) {
  try {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    return url.hostname === 'api.openai.com' && /\/v1\/(chat\/completions|responses)$/.test(url.pathname);
  } catch {
    return false;
  }
}

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

function isOpenAIUrl(input: RequestInfo | URL) {
  try {
    return new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).hostname === 'api.openai.com';
  } catch {
    return false;
  }
}

/**
 * Pause after OpenAI says no. During a rush the account's per-minute limit (or its prepaid balance) runs out,
 * and then every call fails. Without a pause each meal message still waits on several failing calls one after
 * another before it falls back. With it, this instance answers those calls itself with the same 429 for a
 * short while, so callers take their existing no-AI path at once, and OpenAI isn't hammered while it recovers.
 */
const RATE_LIMIT_PAUSE_DEFAULT_MS = 10_000;
const RATE_LIMIT_PAUSE_MAX_MS = 30_000;
const QUOTA_PAUSE_MS = 5 * 60_000;
let pausedUntil = 0;

/**
 * The same pause when OpenAI stops answering at all. Each meal message then sat out every timeout, about 16
 * seconds, for as long as the outage lasted. Only calls cut off after a long wait count (food search gives up
 * after 2.5 seconds, which can be plain slowness), and any answer clears the count. When a pause ends, one call
 * goes through to check while the rest stay paused.
 */
const STALL_MIN_WAIT_MS = 8_000;
const STALL_LIMIT = 3;
const STALL_WINDOW_MS = 60_000;
const STALL_PAUSE_MS = 30_000;
const STALL_CHECK_MS = 15_000;
const STALL_FORGET_MS = 5 * 60_000;
let stalls = 0;
let lastStallAt = 0;

function noteStall(startedAt: number, now: number) {
  if (now - startedAt < STALL_MIN_WAIT_MS) return;
  if (stalls < STALL_LIMIT && now - lastStallAt > STALL_WINDOW_MS) stalls = 0;
  stalls += 1;
  lastStallAt = now;
  if (stalls < STALL_LIMIT) return;
  if (stalls === STALL_LIMIT) log.error('openai.not_answering', { route: 'openai', pauseSeconds: STALL_PAUSE_MS / 1000 });
  pauseReason = 'rate_limit_exceeded';
  pausedUntil = Math.max(pausedUntil, now + STALL_PAUSE_MS);
}

function noteAnswer() {
  if (stalls >= STALL_LIMIT) pausedUntil = 0;
  stalls = 0;
}
let pauseReason: 'rate_limit_exceeded' | 'insufficient_quota' = 'rate_limit_exceeded';

export function openAIPausedForMs(now = Date.now()) {
  return Math.max(0, pausedUntil - now);
}

export function resetOpenAIPauseForTests() {
  pausedUntil = 0;
  stalls = 0;
  lastStallAt = 0;
}

function pausedResponse(now: number) {
  const seconds = Math.max(1, Math.ceil(openAIPausedForMs(now) / 1000));
  return new Response(JSON.stringify({ error: { message: 'Paused locally after OpenAI refused a request.', type: 'requests', code: pauseReason } }), {
    status: 429,
    headers: { 'content-type': 'application/json', 'retry-after': String(seconds), 'x-macromesh-openai-paused': '1' },
  });
}

async function notePause(response: Response, now: number) {
  let code = '';
  try {
    const body = await response.clone().json() as { error?: { code?: unknown; type?: unknown } };
    code = String(body?.error?.code ?? body?.error?.type ?? '');
  } catch {
    // An unreadable 429 is still a 429.
  }
  const wasPaused = openAIPausedForMs(now) > 0;
  if (code === 'insufficient_quota') {
    pauseReason = 'insufficient_quota';
    pausedUntil = now + QUOTA_PAUSE_MS;
    if (!wasPaused) log.error('openai.quota_exhausted', { route: 'openai', pauseSeconds: QUOTA_PAUSE_MS / 1000 });
    return;
  }
  const retryAfter = Number(response.headers.get('retry-after'));
  const pauseMs = Number.isFinite(retryAfter) && retryAfter > 0
    ? Math.min(retryAfter * 1000, RATE_LIMIT_PAUSE_MAX_MS)
    : RATE_LIMIT_PAUSE_DEFAULT_MS;
  pauseReason = 'rate_limit_exceeded';
  pausedUntil = Math.max(pausedUntil, now + pauseMs);
  if (!wasPaused) log.error('openai.rate_limited', { route: 'openai', pauseSeconds: Math.round(pauseMs / 1000) });
}

/**
 * Returns a `fetch` that behaves like the original, except for the short pauses when OpenAI refuses or stalls (above).
 * For successful non-streaming OpenAI completion responses it logs token counts and estimated cost in the
 * background. It never reads request bodies (prompts), never logs response content, and never delays the caller.
 */
/**
 * On Vercel an instance can suspend once the route has answered, which would drop counter writes the spend cap
 * depends on. `keepAlive` registers the accounting with the request (Next's `after`). Outside a request it is a
 * no-op and the work runs detached as before.
 */
export type KeepAlive = (work: Promise<unknown>) => void;

export function withOpenAIUsageTracking(original: FetchLike, getStore: () => CounterStore | null, keepAlive: KeepAlive = () => {}): FetchLike {
  const tracked: FetchLike = async (input, init) => {
    const openai = isOpenAIUrl(input);
    if (openai && openAIPausedForMs() > 0) return pausedResponse(Date.now());
    const startedAt = Date.now();
    if (openai && stalls >= STALL_LIMIT) {
      if (startedAt - lastStallAt > STALL_FORGET_MS) stalls = 0;
      else pausedUntil = startedAt + STALL_CHECK_MS;
    }
    let response: Response;
    try {
      response = await original(input, init);
    } catch (error) {
      if (openai) noteStall(startedAt, Date.now());
      throw error;
    }
    if (openai) noteAnswer();
    if (openai && response.status === 429) await notePause(response, Date.now());
    if (!response.ok || !isOpenAICompletionUrl(input)) return response;
    if (!(response.headers.get('content-type') ?? '').includes('application/json')) return response;

    const path = /responses$/.test(typeof input === 'string' ? input : input instanceof URL ? input.pathname : input.url)
      ? 'responses'
      : 'chat.completions';
    const accounting = response.clone().json()
      .then(async (body: unknown) => {
        const usage = readUsage(body);
        if (!usage) return;
        const costUsd = estimateCostUsd(usage);
        log.info('openai.usage', {
          api: path,
          model: usage.model,
          knownPrice: priceForModel(usage.model).known,
          inputTokens: usage.inputTokens,
          cachedInputTokens: usage.cachedInputTokens,
          outputTokens: usage.outputTokens,
          costUsd: Number(costUsd.toFixed(6)),
        });
        const store = getStore();
        if (store) {
          // The cap enforces, so it must not wait behind the alert's writes.
          await Promise.allSettled([recordSpendCap(store, costUsd), recordSpend(store, costUsd)]);
        }
      })
      .catch(() => {
        // Usage tracking must never surface an error to the request that triggered it.
      });
    keepAlive(accounting);
    return response;
  };
  return tracked;
}

let installed = false;

/** Installs the tracker on the server's global fetch once. Safe to call repeatedly. */
export function installOpenAIUsageTracking(getStore: () => CounterStore | null, keepAlive?: KeepAlive) {
  if (installed || typeof globalThis.fetch !== 'function') return;
  installed = true;
  globalThis.fetch = withOpenAIUsageTracking(globalThis.fetch.bind(globalThis), getStore, keepAlive) as typeof fetch;
}
