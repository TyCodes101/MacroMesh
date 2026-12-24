import { exactWeight, weightedResult } from '@/lib/nutrition/exactWeight';
import { NextResponse } from 'next/server';

import { getCustomFoods } from '@/lib/custom-foods';
import { searchFoodIntelligence } from '@/lib/food-intelligence/engine';
import { createFoodSearchDiagnostics } from '@/lib/food-search';
// Same resolver and ranker, answers shared across server instances.
import { cachedRankCandidates as defaultRankCandidates, cachedResolveQuery as defaultResolveQuery } from '@/lib/ai/cachedFoodSearchAi';
import { getReusableMealLibrary } from '@/lib/reusable-meals';
import { buildSearchList, guessedSpelling, respellBrand, withoutSentence } from '@/lib/nutrition/searchList';
import { finalizeSearchResults } from '@/lib/nutrition/trust/finalize';
import { applyHotfixesToSearch } from '@/lib/nutrition/trust/hotfixes';
import { loadFoodHotfixes } from '@/lib/nutrition/trust/hotfixStore';
import { guardRoute } from '@/lib/rate-limit/route';
import { limits } from '@/lib/rate-limit/config';
import { startTiming } from '@/lib/observability/timing';
import { apiFailure } from '@/lib/observability/log';
import { cleanMealFrame } from '@/lib/ai/mealFraming';

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams.get('q')?.trim() ?? '';
  if (query.length > limits.mealText) return NextResponse.json({ error: 'Keep the search under 1,000 characters.' }, { status: 413 });
  const limited = await guardRoute(request, 'lookup');
  if (limited) return limited;

  if (query.length < 2) {
    return NextResponse.json({
      query,
      normalizedQuery: query,
      results: [],
      clarificationQuestion: null,
      usedResolver: false,
      usedRanking: false,
      cache: {
        resolverHit: false,
        rankingHit: false,
        selectedResultHit: false,
      },
    });
  }

  const timing = startTiming('/api/food-search');
  try {
    // Search runs on every pause in typing, and most queries never need AI. Charge the AI budget only
    // when the resolver or ranker is actually about to run, once per request.
    const consentDenied = request.headers.get('x-macromesh-ai-consent') !== 'granted';
    let aiAllowed: Promise<boolean> | null = null;
    const allowAi = () => {
      aiAllowed ??= consentDenied ? Promise.resolve(false) : guardRoute(request, 'ai', 2).then((limited) => !limited);
      return aiAllowed;
    };
    const ai = {
      resolveQuery: async (input: { rawQuery: string }) => (await allowAi() ? defaultResolveQuery(input) : null),
      rankCandidates: async (input: Parameters<typeof defaultRankCandidates>[0]) => (await allowAi() ? defaultRankCandidates(input) : null),
    };
    const debugEnabled = process.env.NODE_ENV !== 'production' && process.env.FOOD_SEARCH_DEBUG === '1';
    const diagnostics = debugEnabled ? createFoodSearchDiagnostics(query) : undefined;
    const [customFoods, reusableMeals] = await timing.data(() => Promise.all([
      getCustomFoods(),
      getReusableMealLibrary(),
    ]));

    const search = async (lookup: string) => {
      const weighed = exactWeight(lookup);
      const response = weighed ? {
        query, normalizedQuery: query, results: [weightedResult(weighed)], clarificationQuestion: null,
        usedResolver: false, usedRanking: false, cache: { resolverHit: false, rankingHit: false, selectedResultHit: false },
      } : await searchFoodIntelligence({
        query: lookup,
        origin: 'search',
        customFoods,
        favoriteMeals: reusableMeals.favoriteMeals,
        recentMeals: reusableMeals.recentMeals,
      }, { search: { diagnostics, ai } });
      const checked = { ...response, ...(lookup === query ? {} : { query }), results: finalizeSearchResults(response.results, lookup) };
      const list = weighed ? checked : buildSearchList(checked, lookup);
      return { ...list, results: applyHotfixesToSearch(list.results, await loadFoodHotfixes(), query) };
    };
    const lookup = withoutSentence(cleanMealFrame(query, true));
    let finalized = await search(lookup);
    const respelled = finalized.results.length ? null : respellBrand(lookup);
    if (respelled) {
      const again = await search(respelled);
      if (again.results.length) finalized = { ...again, query, normalizedQuery: respelled, results: again.results.map(guessedSpelling) };
    }
    return NextResponse.json(diagnostics ? { ...finalized, pipeline_debug: diagnostics } : finalized);
  } catch {
    return apiFailure('/api/food-search');
  } finally {
    timing.finish();
  }
}
