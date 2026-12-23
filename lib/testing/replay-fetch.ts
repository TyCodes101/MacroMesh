import { countReplayUsage } from './replay-usage';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { estimateCostUsd, readUsage } from '@/lib/observability/openai-usage';
import { replayModeFromEnv, type ReplayMode } from './replay-env';

export { isReplayActive, replayModeFromEnv, type ReplayMode } from './replay-env';

/**
 * Record and replay for test sweeps, so accuracy runs don't spend OpenAI money.
 *
 * When MACROMESH_REPLAY is set on a server that is NOT running on Vercel (a local `next start` in GitHub
 * Actions), every outbound call to OpenAI and the nutrition providers is answered from a store on disk,
 * keyed by a hash of the request. A request seen before costs nothing and returns the exact same answer.
 *
 * Misses:
 * - Free providers (USDA, Open Food Facts, FatSecret, ...) go live and are recorded.
 * - OpenAI goes live only inside MACROMESH_REPLAY_MAX_LIVE_CALLS and MACROMESH_REPLAY_MAX_LIVE_USD
 *   (both default 0). Past either cap the call fails closed: it throws, the app takes its no-AI path,
 *   and the run's stats file reports it so the workflow fails instead of grading a degraded run.
 *
 * Modes: `replay` (default when set) uses the store first; `record` ignores stored answers and re-records
 * (still inside the same caps). Production can never turn this on: it refuses to install on Vercel.
 */


type StoredEntry = {
  k: string;
  host: string;
  method: string;
  path: string;
  status: number;
  contentType: string;
  body: string;
  recordedAt: string;
  costUsd?: number;
};

export type ReplayStats = {
  mode: ReplayMode;
  storeEntriesAtStart: number;
  hits: number;
  freeLiveCalls: number;
  openaiLiveCalls: number;
  openaiLiveUsd: number;
  openaiBlocked: number;
  blockedSamples: string[];
  /** First misses of the run (method, path, key prefix): shows which prompts changed. */
  missSamples: string[];
  failures: string[];
  maxLiveCalls: number;
  maxLiveUsd: number;
};

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const PAID_HOSTS = new Set(['api.openai.com']);
const FREE_HOSTS = new Set([
  'api.nal.usda.gov',
  'platform.fatsecret.com',
  'world.openfoodfacts.org',
  'calorieapiadmin.com',
  'api.upcdatabase.org',
  'trackapi.nutritionix.com',
]);
const FATSECRET_TOKEN_HOST = 'oauth.fatsecret.com';
/** Never part of a key and never written to disk. */
const SECRET_QUERY_PARAMS = new Set(['api_key', 'apikey', 'key', 'token', 'access_token', 'client_id', 'client_secret',
  'oauth_consumer_key', 'oauth_nonce', 'oauth_signature', 'oauth_signature_method', 'oauth_timestamp', 'oauth_version']);
/** Per-request identifiers that would make every run miss. */
const VOLATILE_BODY_FIELDS = new Set(['user', 'safety_identifier', 'prompt_cache_key', 'metadata', 'stream_options']);

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort().map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]));
  }
  return value;
}

export function canonicalBody(body: string) {
  if (!body) return '';
  try {
    const parsed = JSON.parse(body) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const field of VOLATILE_BODY_FIELDS) delete (parsed as Record<string, unknown>)[field];
    }
    return JSON.stringify(sortKeys(parsed));
  } catch {
    return body;
  }
}

/** Path plus sorted query with credentials removed. Safe to store. */
export function sanitizedPath(url: URL) {
  const params = [...url.searchParams.entries()]
    .filter(([name]) => !SECRET_QUERY_PARAMS.has(name.toLowerCase()))
    .sort(([a, av], [b, bv]) => (a === b ? av.localeCompare(bv) : a.localeCompare(b)));
  const query = new URLSearchParams(params).toString();
  return url.pathname + (query ? `?${query}` : '');
}

export function replayKey(method: string, url: URL, body: string) {
  return createHash('sha256')
    .update(JSON.stringify([method.toUpperCase(), url.hostname, sanitizedPath(url), canonicalBody(body)]))
    .digest('hex');
}

async function readRequest(input: RequestInfo | URL, init?: RequestInit) {
  const request = typeof input === 'object' && 'url' in input && !(input instanceof URL) ? input : null;
  const url = new URL(request ? request.url : input instanceof URL ? input.href : String(input));
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase();
  let body = '';
  const raw = init?.body;
  if (typeof raw === 'string') body = raw;
  else if (raw instanceof URLSearchParams) body = raw.toString();
  else if (raw instanceof Uint8Array || raw instanceof ArrayBuffer) body = Buffer.from(raw as ArrayBuffer).toString('utf8');
  else if (raw == null && request && method !== 'GET' && method !== 'HEAD') body = await request.clone().text();
  else if (raw != null) body = await new Response(raw as BodyInit).text();
  return { url, method, body };
}

export class ReplayStore {
  private entries = new Map<string, StoredEntry>();
  private readonly file: string;
  private readonly statsFile: string;
  readonly stats: ReplayStats;

  constructor(readonly dir: string, mode: ReplayMode, caps: { maxLiveCalls: number; maxLiveUsd: number }) {
    mkdirSync(dir, { recursive: true });
    this.file = join(dir, 'store.jsonl');
    this.statsFile = join(dir, 'stats.json');
    if (existsSync(this.file)) {
      for (const line of readFileSync(this.file, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          const entry = JSON.parse(line) as StoredEntry;
          this.entries.set(entry.k, entry);
        } catch {
          // A torn last line from a killed run is skipped, not fatal.
        }
      }
    }
    this.stats = {
      mode, storeEntriesAtStart: this.entries.size, hits: 0, freeLiveCalls: 0, openaiLiveCalls: 0, openaiLiveUsd: 0,
      openaiBlocked: 0, blockedSamples: [], missSamples: [], failures: [], maxLiveCalls: caps.maxLiveCalls, maxLiveUsd: caps.maxLiveUsd,
    };
    this.flushStats();
  }

  get(key: string) {
    return this.entries.get(key) ?? null;
  }

  put(entry: StoredEntry) {
    this.entries.set(entry.k, entry);
    appendFileSync(this.file, `${JSON.stringify(entry)}\n`);
  }

  flushStats() {
    writeFileSync(this.statsFile, JSON.stringify({ ...this.stats, openaiLiveUsd: Number(this.stats.openaiLiveUsd.toFixed(4)) }, null, 2));
  }
}

function capFromEnv(value: string | undefined) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function replayResponse(entry: Pick<StoredEntry, 'status' | 'contentType' | 'body'>) {
  return new Response(entry.status === 204 ? null : entry.body, {
    status: entry.status,
    headers: { 'content-type': entry.contentType || 'application/json', 'x-macromesh-replay': 'hit' },
  });
}

export class ReplayBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReplayBudgetError';
  }
}

/** Only answers worth keeping: success, or a clean "not found" that a provider will keep giving. */
function shouldStore(status: number) {
  return (status >= 200 && status < 300) || status === 404;
}

export function withReplay(original: FetchLike, store: ReplayStore, mode: ReplayMode, options: { offlineOnly?: boolean } = {}): FetchLike {
  if (options.offlineOnly && mode !== 'replay') throw new Error('Offline-only mode requires replay.');
  return async (input, init) => {
    const { url, method, body } = await readRequest(input, init);
    const host = url.hostname;

    if (host === FATSECRET_TOKEN_HOST) {
      // The token response is a credential: never stored. Replayed searches ignore the Authorization header,
      // so a placeholder token is enough when every search is a hit.
      if (mode === 'replay') {
        return new Response(JSON.stringify({ access_token: 'replay-token', expires_in: 86_400, token_type: 'Bearer' }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      }
      return original(input, init);
    }

    const paid = PAID_HOSTS.has(host);
    if (!paid && !FREE_HOSTS.has(host)) {
      if (options.offlineOnly) {
        if (store.stats.missSamples.length < 50) store.stats.missSamples.push(`${method} ${host} (untracked host)`);
        store.flushStats();
        throw new ReplayBudgetError('Offline replay blocked an untracked host.');
      }
      return original(input, init);
    }

    const key = replayKey(method, url, body);
    const stored = mode === 'replay' ? store.get(key) : null;
    if (stored) {
      if (paid) countReplayUsage(stored.body);
      store.stats.hits += 1;
      store.flushStats();
      return replayResponse(stored);
    }

    const sample = `${method} ${host}${sanitizedPath(url).slice(0, 120)} ${key.slice(0, 12)}`;
    if (store.stats.missSamples.length < 50) store.stats.missSamples.push(sample);
    if (options.offlineOnly) {
      if (paid) { store.stats.openaiBlocked++; countReplayUsage(''); }
      store.flushStats();
      throw new ReplayBudgetError(`Offline replay miss: ${sample}`);
    }
    if (paid) {
      const { stats } = store;
      if (stats.openaiLiveCalls >= stats.maxLiveCalls || stats.openaiLiveUsd >= stats.maxLiveUsd) {
        countReplayUsage('');
        stats.openaiBlocked += 1;
        if (stats.blockedSamples.length < 20) stats.blockedSamples.push(sample);
        store.flushStats();
        throw new ReplayBudgetError('Replay miss: live OpenAI budget for this run is used up.');
      }
      stats.openaiLiveCalls += 1;
    } else {
      store.stats.freeLiveCalls += 1;
    }

    let response: Response;
    try {
      response = await original(input, init);
    } catch (error) {
      if (store.stats.failures.length < 20) store.stats.failures.push(`${sample} -> ${error instanceof Error ? error.name : 'error'}`);
      if (paid) {
        countReplayUsage('');
        store.stats.openaiLiveUsd += 0.01;
      }
      store.flushStats();
      throw error;
    }
    const text = await response.text();
    let costUsd: number | undefined;
    if (paid) {
      let parsed: unknown = null;
      try { parsed = JSON.parse(text); } catch { /* not JSON */ }
      countReplayUsage(text);
      const usage = readUsage(parsed);
      // No usage block (an error body): count a conservative cent so failures can't loop for free.
      costUsd = usage ? estimateCostUsd(usage) : 0.01;
      store.stats.openaiLiveUsd += costUsd;
    }
    const contentType = response.headers.get('content-type') ?? 'application/json';
    if (!shouldStore(response.status) && store.stats.failures.length < 20) {
      const code = text.match(/"(?:code|type)"\s*:\s*"([\w-]+)"/)?.[1] ?? '';
      store.stats.failures.push(`${sample} -> ${response.status} ${code}`.trim());
    }
    if (shouldStore(response.status)) {
      store.put({
        k: key, host, method, path: sanitizedPath(url), status: response.status, contentType, body: text,
        recordedAt: new Date().toISOString(), ...(costUsd !== undefined ? { costUsd: Number(costUsd.toFixed(6)) } : {}),
      });
    }
    store.flushStats();
    return new Response(response.status === 204 ? null : text, { status: response.status, headers: response.headers });
  };
}

let installed: ReplayStore | null = null;

/** Wraps the server's global fetch. No-op unless MACROMESH_REPLAY is set off Vercel. */
export function installReplayFetch(env: Record<string, string | undefined> = process.env) {
  const mode = replayModeFromEnv(env);
  if (!mode || installed || typeof globalThis.fetch !== 'function') return installed;
  const store = new ReplayStore(env.MACROMESH_REPLAY_STORE?.trim() || '.replay-store', mode, {
    maxLiveCalls: capFromEnv(env.MACROMESH_REPLAY_MAX_LIVE_CALLS),
    maxLiveUsd: capFromEnv(env.MACROMESH_REPLAY_MAX_LIVE_USD),
  });
  installed = store;
  globalThis.fetch = withReplay(globalThis.fetch.bind(globalThis), store, mode, {
    offlineOnly: env.MACROMESH_REPLAY_OFFLINE_ONLY === '1',
  }) as typeof fetch;
  console.info(JSON.stringify({ event: 'replay.installed', mode, entries: store.stats.storeEntriesAtStart,
    maxLiveCalls: store.stats.maxLiveCalls, maxLiveUsd: store.stats.maxLiveUsd }));
  return store;
}
