import { afterEach, describe, expect, it, vi } from 'vitest';

import { withCachedRanker, withCachedResolver } from '@/lib/ai/cachedFoodSearchAi';
import type { FoodSearchResolverOutput } from '@/lib/food-search';
import { normalizeFoodQuery } from '@/lib/nutrition/normalizeFoodQuery';
import { isPersistentLookupCacheEnabled, setPersistentLookupStoreForTests, type PersistentLookupStore } from '@/lib/nutrition/providers/persistentLookupStore';
import { resetProviderCaches, withProviderCache } from '@/lib/nutrition/providers/providerCache';
import { usdaProvider } from '@/lib/nutrition/providers/usda';
import { slimUsdaFoods } from '@/lib/nutrition/providers/usdaSlim';

function memoryStore() {
  const rows = new Map<string, { value: unknown; expiresAt: number }>();
  const store: PersistentLookupStore & { rows: typeof rows } = {
    rows,
    get: vi.fn(async (key: string) => {
      const row = rows.get(key);
      return row && row.expiresAt > Date.now() ? row.value : null;
    }) as PersistentLookupStore['get'],
    set: vi.fn(async (key: string, value: unknown, ttlMs: number) => {
      rows.set(key, { value: JSON.parse(JSON.stringify(value)), expiresAt: Date.now() + ttlMs });
    }),
  };
  return store;
}

// A real FDC search hit: nutrientId is the modern id, nutrientNumber the legacy one.
function fdcFood(overrides: Record<string, unknown> = {}) {
  return {
    fdcId: 2_346_404,
    description: 'Banana, raw',
    dataType: 'Foundation',
    publishedDate: '2024-04-18',
    foodCategory: 'Fruits and Fruit Juices',
    allHighlightFields: '',
    score: 812.3,
    foodMeasures: [{ disseminationText: '1 medium', gramWeight: 118, measureUnitName: 'undetermined', modifier: 'medium', rank: 1, id: 99 }],
    foodNutrients: [
      { nutrientId: 1008, nutrientName: 'Energy', nutrientNumber: '208', unitName: 'KCAL', value: 89, derivationCode: 'NC', derivationDescription: 'Calculated' },
      { nutrientId: 1003, nutrientName: 'Protein', nutrientNumber: '203', unitName: 'G', value: 1.09 },
      { nutrientId: 1004, nutrientName: 'Total lipid (fat)', nutrientNumber: '204', unitName: 'G', value: 0.33 },
      { nutrientId: 1005, nutrientName: 'Carbohydrate, by difference', nutrientNumber: '205', unitName: 'G', value: 22.8 },
      { nutrientId: 1079, nutrientName: 'Fiber, total dietary', nutrientNumber: '291', unitName: 'G', value: 2.6 },
      { nutrientId: 2000, nutrientName: 'Sugars, total including NLEA', nutrientNumber: '269', unitName: 'G', value: 12.2 },
      { nutrientId: 1093, nutrientName: 'Sodium, Na', nutrientNumber: '307', unitName: 'MG', value: 1 },
      { nutrientId: 1092, nutrientName: 'Potassium, K', nutrientNumber: '306', unitName: 'MG', value: 358 },
      { nutrientId: 1162, nutrientName: 'Vitamin C, total ascorbic acid', nutrientNumber: '401', unitName: 'MG', value: 8.7 },
    ],
    ...overrides,
  };
}

function stubUsda(response: () => Response) {
  vi.stubEnv('USDA_FDC_API_KEY', 'test-usda-key');
  const fetchMock = vi.fn<typeof fetch>(async () => response());
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const ok = (body: unknown) => () => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
  setPersistentLookupStoreForTests(undefined);
  resetProviderCaches();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('shared lookup cache', () => {
  it('is off in tests and without a database, on otherwise unless switched off', () => {
    expect(isPersistentLookupCacheEnabled({ NODE_ENV: 'test', DATABASE_URL: 'postgres://x' })).toBe(false);
    expect(isPersistentLookupCacheEnabled({ NODE_ENV: 'production' })).toBe(false);
    expect(isPersistentLookupCacheEnabled({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x' })).toBe(true);
    expect(isPersistentLookupCacheEnabled({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', EXTERNAL_LOOKUP_CACHE: 'off' })).toBe(false);
  });

  it('serves a stored answer to a fresh instance without calling the provider', async () => {
    const store = memoryStore();
    const load = vi.fn(async () => ({ name: 'banana' }));
    const first = await withProviderCache({ key: 'test:shared', ttlMs: 1_000, persistTtlMs: 60_000, store, load });
    resetProviderCaches(); // a new server instance: empty memory, same database
    const second = await withProviderCache({ key: 'test:shared', ttlMs: 1_000, persistTtlMs: 60_000, store, load });
    expect(first.outcome).toBe('miss');
    expect(second).toEqual({ value: { name: 'banana' }, outcome: 'stored' });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('never stores a failed lookup', async () => {
    const store = memoryStore();
    const load = vi.fn(async () => null);
    await withProviderCache({ key: 'test:failed', ttlMs: 1_000, persistTtlMs: 60_000, store, load });
    await withProviderCache({ key: 'test:failed', ttlMs: 1_000, persistTtlMs: 60_000, store, load });
    expect(store.set).not.toHaveBeenCalled();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('treats a broken database as a miss', async () => {
    const store: PersistentLookupStore = {
      get: async () => null,
      set: async () => undefined,
    };
    const load = vi.fn(async () => ({ name: 'rice' }));
    const result = await withProviderCache({ key: 'test:broken', ttlMs: 1_000, persistTtlMs: 60_000, store, load });
    expect(result).toEqual({ value: { name: 'rice' }, outcome: 'miss' });
  });
});

describe('USDA lookups are cached', () => {
  // Shaped like the repo's other USDA fixtures, plus fields and nutrients the app never reads.
  const banana = {
    fdcId: 173_944,
    description: 'Bananas, raw',
    dataType: 'SR Legacy',
    score: 512.4,
    foodCategory: 'Fruits and Fruit Juices',
    foodMeasures: [],
    foodNutrients: [
      { nutrientName: 'Energy', nutrientNumber: '1008', unitName: 'kcal', value: 89, derivationDescription: 'Calculated' },
      { nutrientName: 'Protein', nutrientNumber: '1003', unitName: 'g', value: 1.09 },
      { nutrientName: 'Carbohydrate, by difference', nutrientNumber: '1005', unitName: 'g', value: 22.8 },
      { nutrientName: 'Total lipid (fat)', nutrientNumber: '1004', unitName: 'g', value: 0.33 },
      { nutrientName: 'Potassium, K', nutrientNumber: '1092', unitName: 'mg', value: 358 },
      { nutrientName: 'Vitamin C, total ascorbic acid', nutrientNumber: '1162', unitName: 'mg', value: 8.7 },
    ],
  };
  const lookup = (text: string) => usdaProvider.lookup({ text, mealType: 'snack', normalizedQuery: normalizeFoodQuery(text) });

  it('asks USDA once for the same search, even from a new instance', async () => {
    setPersistentLookupStoreForTests(memoryStore());
    const fetchMock = stubUsda(ok({ foods: [banana] }));

    const first = await lookup('banana');
    const second = await lookup('banana');
    resetProviderCaches(); // new server instance, same database
    const third = await lookup('banana');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first?.items[0]?.calories).toBe(89);
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });

  it('retries after a USDA failure instead of caching it', async () => {
    let failing = true;
    const fetchMock = stubUsda(() => (failing
      ? new Response('unavailable', { status: 503 })
      : new Response(JSON.stringify({ foods: [banana] }), { status: 200 })));
    expect(await lookup('banana')).toBeNull();
    const failedCalls = fetchMock.mock.calls.length;
    failing = false;
    expect((await lookup('banana'))?.items[0]?.calories).toBe(89);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(failedCalls);
  });

  it('gives the same answer from a slimmed record as from the full one', async () => {
    stubUsda(ok({ foods: [banana] }));
    const fromFull = await lookup('banana');
    resetProviderCaches();
    stubUsda(ok({ foods: slimUsdaFoods([banana]) }));
    const fromSlim = await lookup('banana');
    expect(fromSlim).toEqual(fromFull);
  });

  it('keeps energy and label nutrients and drops the rest', () => {
    const [slim] = slimUsdaFoods([fdcFood()]);
    const names = (slim.foodNutrients as Array<{ nutrientName: string }>).map((entry) => entry.nutrientName);
    expect(names).toEqual([
      'Energy',
      'Protein',
      'Total lipid (fat)',
      'Carbohydrate, by difference',
      'Fiber, total dietary',
      'Sugars, total including NLEA',
      'Sodium, Na',
    ]);
    expect(slim).not.toHaveProperty('score');
    expect(slim).not.toHaveProperty('allHighlightFields');
    expect(slim.foodMeasures).toEqual([{ disseminationText: '1 medium', gramWeight: 118, measureUnitName: 'undetermined', modifier: 'medium' }]);
    expect(JSON.stringify(slim).length).toBeLessThan(JSON.stringify(fdcFood()).length);
  });

  it('keeps Atwater energy and kJ entries that some Foundation foods use instead of kcal', () => {
    const [slim] = slimUsdaFoods([fdcFood({
      foodNutrients: [
        { nutrientId: 2047, nutrientName: 'Energy (Atwater General Factors)', nutrientNumber: '957', unitName: 'KCAL', value: 90 },
        { nutrientId: 1062, nutrientName: 'Energy', nutrientNumber: '268', unitName: 'kJ', value: 372 },
      ],
    })]);
    expect((slim.foodNutrients as unknown[]).length).toBe(2);
  });
});

describe('AI search resolver and ranker are cached', () => {
  const answer: FoodSearchResolverOutput = {
    normalizedQuery: 'banana',
    aliases: [],
    brandIntent: null,
    restaurantIntent: null,
    servingHint: null,
    amountHint: null,
    modifiers: [],
    category: 'generic',
    confidence: 0.9,
    needsDatabaseLookup: true,
    shouldAskClarification: false,
    clarificationQuestion: null,
  } as FoodSearchResolverOutput;

  it('calls the model once per exact query', async () => {
    const resolve = vi.fn(async () => answer);
    const cached = withCachedResolver(resolve);
    await cached({ rawQuery: 'banana' });
    await cached({ rawQuery: 'banana' });
    await cached({ rawQuery: 'Banana' });
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('does not remember a timeout or a rate-limited call', async () => {
    const resolve = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(answer);
    const cached = withCachedResolver(resolve);
    expect(await cached({ rawQuery: 'banana' })).toBeNull();
    expect(await cached({ rawQuery: 'banana' })).toEqual(answer);
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('starts fresh when the model changes', async () => {
    const resolve = vi.fn(async () => answer);
    const cached = withCachedResolver(resolve);
    vi.stubEnv('OPENAI_FOOD_SEARCH_MODEL', 'model-a');
    await cached({ rawQuery: 'banana' });
    vi.stubEnv('OPENAI_FOOD_SEARCH_MODEL', 'model-b');
    await cached({ rawQuery: 'banana' });
    expect(resolve).toHaveBeenCalledTimes(2);
  });

  it('ranks the same candidates once', async () => {
    const ranking = { orderedCandidateIds: ['a', 'b'], bestCandidateId: 'a', confidence: 0.9, reason: null, shouldAskClarification: false, clarificationQuestion: null };
    const rank = vi.fn(async () => ranking);
    const cached = withCachedRanker(rank);
    const input = { originalQuery: 'banana', resolver: null, candidates: [] } as Parameters<typeof cached>[0];
    await cached(input);
    await cached(input);
    expect(rank).toHaveBeenCalledTimes(1);
  });
});
