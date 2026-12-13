import { createHash } from 'node:crypto';

import {
  defaultRankCandidates,
  defaultResolveQuery,
  type FoodSearchAiClient,
  type FoodSearchRankingOutput,
  type FoodSearchResolverOutput,
} from '@/lib/food-search';
import { buildProviderCacheKey, withProviderCache } from '@/lib/nutrition/providers/providerCache';
import { getFoodSearchModel } from '@/lib/ai/runtimeConfig';

/**
 * The food search resolver and ranker run at temperature 0 with a fixed seed, so the same input
 * gives the same answer. Production logs showed them called for the same text over and over: once
 * per search keystroke pause and once per item in every chat message, from whichever server
 * instance happened to serve the request. This wraps both with the shared lookup cache.
 *
 * The cache key includes the model and a hash of the calling code, so changing the prompt or the
 * model starts a fresh cache instead of serving answers the new prompt would not give.
 * Only real answers are kept: a timeout, rate limit or disabled AI returns null and is retried.
 */
const RESOLVER_MEMORY_TTL_MS = 6 * 60 * 60 * 1_000;
const RESOLVER_STORED_TTL_MS = 30 * 24 * 60 * 60 * 1_000;
const RANKING_MEMORY_TTL_MS = 6 * 60 * 60 * 1_000;
const RANKING_STORED_TTL_MS = 7 * 24 * 60 * 60 * 1_000;

function codeVersion(fn: (...args: never[]) => unknown) {
  return createHash('sha256').update(fn.toString()).digest('hex').slice(0, 16);
}

type ResolveQuery = (input: { rawQuery: string }) => Promise<FoodSearchResolverOutput | null>;
type RankCandidates = (input: Parameters<typeof defaultRankCandidates>[0]) => Promise<FoodSearchRankingOutput | null>;

export function withCachedResolver(resolve: ResolveQuery = defaultResolveQuery): ResolveQuery {
  const version = codeVersion(resolve);
  return async (input) => {
    // Exact text: a different spelling or spacing can change the model's answer.
    const rawQuery = input.rawQuery;
    const cached = await withProviderCache<FoodSearchResolverOutput>({
      key: buildProviderCacheKey('ai:food-search-resolver:v1', { rawQuery, model: getFoodSearchModel(), version }),
      ttlMs: RESOLVER_MEMORY_TTL_MS,
      persistTtlMs: RESOLVER_STORED_TTL_MS,
      load: async () => (await resolve({ rawQuery: input.rawQuery })) ?? null,
    });
    return cached.value;
  };
}

export function withCachedRanker(rank: RankCandidates = defaultRankCandidates): RankCandidates {
  const version = codeVersion(rank);
  return async (input) => {
    const cached = await withProviderCache<FoodSearchRankingOutput>({
      key: buildProviderCacheKey('ai:food-search-ranker:v1', { input, model: getFoodSearchModel(), version }),
      ttlMs: RANKING_MEMORY_TTL_MS,
      persistTtlMs: RANKING_STORED_TTL_MS,
      load: async () => (await rank(input)) ?? null,
    });
    return cached.value;
  };
}

export const cachedResolveQuery = withCachedResolver();
export const cachedRankCandidates = withCachedRanker();

/** The resolver and ranker the chat logger uses for each item, both cached. */
export const cachedFoodSearchAi: FoodSearchAiClient = {
  resolveQuery: cachedResolveQuery,
  rankCandidates: cachedRankCandidates,
};
