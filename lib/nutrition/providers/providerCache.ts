import { createHash } from 'node:crypto';

import { after } from 'next/server';

import { getPersistentLookupStore, type PersistentLookupStore } from '@/lib/nutrition/providers/persistentLookupStore';

type CacheEntry<T> = {
  expiresAt: number;
  value: T;
};

/** `stored` means the answer came from the shared database cache, not from the provider. */
export type ProviderCacheOutcome = 'hit' | 'miss' | 'coalesced' | 'stored';

// Each server instance keeps a bounded in-memory copy. The cap stops a long-lived instance
// from growing without limit; the oldest entries go first.
const MAX_MEMORY_ENTRIES = 5_000;
const entries = new Map<string, CacheEntry<unknown>>();
const inFlight = new Map<string, Promise<{ value: unknown; stored: boolean }>>();

export function buildProviderCacheKey(namespace: string, input: unknown) {
  const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
  return `${namespace}:${digest}`;
}

function remember(key: string, value: unknown, ttlMs: number) {
  if (ttlMs <= 0) return;
  entries.delete(key);
  entries.set(key, { value, expiresAt: Date.now() + ttlMs });
  while (entries.size > MAX_MEMORY_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

/** Nobody needs to wait for the shared copy to be written. `after` keeps the server alive until it is. */
async function afterReply(write: Promise<unknown>) {
  try {
    after(() => write);
  } catch {
    // Outside a request (scripts, tests) nothing keeps the process alive, so wait here.
    await write;
  }
}

export async function withProviderCache<T>(args: {
  key: string;
  ttlMs: number;
  negativeTtlMs?: number;
  /**
   * Also keep real answers in the shared database cache for this long, so every server instance
   * reuses them. Only for data whose terms allow storage (USDA is public domain, Open Food Facts is
   * ODbL). Never set it for FatSecret or other licensed feeds. Null answers are never stored there.
   */
  persistTtlMs?: number;
  store?: PersistentLookupStore | null;
  load: () => Promise<T | null>;
}): Promise<{ value: T | null; outcome: ProviderCacheOutcome }> {
  const now = Date.now();
  const cached = entries.get(args.key) as CacheEntry<T | null> | undefined;
  if (cached && cached.expiresAt > now) {
    return { value: cached.value, outcome: 'hit' };
  }
  if (cached) entries.delete(args.key);

  const existing = inFlight.get(args.key) as Promise<{ value: T | null; stored: boolean }> | undefined;
  if (existing) {
    return { value: (await existing).value, outcome: 'coalesced' };
  }

  const store = args.persistTtlMs && args.persistTtlMs > 0
    ? args.store === undefined ? getPersistentLookupStore() : args.store
    : null;

  const request = (async () => {
    if (store) {
      const stored = await store.get<T>(args.key);
      if (stored !== null) return { value: stored as T | null, stored: true };
    }
    const value = await args.load();
    if (store && value !== null) await afterReply(store.set(args.key, value, args.persistTtlMs!));
    return { value, stored: false };
  })();
  inFlight.set(args.key, request);

  try {
    const { value, stored } = await request;
    const ttl = value === null ? args.negativeTtlMs ?? 0 : args.ttlMs;
    remember(args.key, value, ttl);
    return { value, outcome: stored ? 'stored' : 'miss' };
  } finally {
    inFlight.delete(args.key);
  }
}

export function resetProviderCaches() {
  entries.clear();
  inFlight.clear();
}
