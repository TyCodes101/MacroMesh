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

/**
 * Returns a `fetch` that behaves exactly like the original, and for successful non-streaming OpenAI completion
 * responses logs token counts and estimated cost in the background. It never reads request bodies (prompts),
 * never logs response content, and never delays or fails the caller.
 */
/**
 * On Vercel an instance can suspend once the route has answered, which would drop counter writes the spend cap
 * depends on. `keepAlive` registers the accounting with the request (Next's `after`). Outside a request it is a
 * no-op and the work runs detached as before.
 */
export type KeepAlive = (work: Promise<unknown>) => void;

export function withOpenAIUsageTracking(original: FetchLike, getStore: () => CounterStore | null, keepAlive: KeepAlive = () => {}): FetchLike {
  const tracked: FetchLike = async (input, init) => {
    const response = await original(input, init);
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
