import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCustomFoods: vi.fn(),
  getReusableMealLibrary: vi.fn(),
  searchFoodIntelligence: vi.fn(),
}));

vi.mock('@/lib/custom-foods', () => ({ getCustomFoods: mocks.getCustomFoods }));
vi.mock('@/lib/reusable-meals', () => ({ getReusableMealLibrary: mocks.getReusableMealLibrary }));
vi.mock('@/lib/food-intelligence/engine', () => ({ searchFoodIntelligence: mocks.searchFoodIntelligence }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: vi.fn().mockResolvedValue(null) }));

import { GET } from '@/app/api/food-search/route';
import { guardRoute } from '@/lib/rate-limit/route';

const responseBody = {
  query: 'Kit',
  normalizedQuery: 'Kit',
  results: [],
  clarificationQuestion: null,
  usedResolver: false,
  usedRanking: false,
  cache: { resolverHit: false, rankingHit: false, selectedResultHit: false },
};

describe('food search route diagnostics', () => {
  beforeEach(() => {
    mocks.getCustomFoods.mockResolvedValue([]);
    mocks.getReusableMealLibrary.mockResolvedValue({ favoriteMeals: [], recentMeals: [] });
    mocks.searchFoodIntelligence.mockImplementation(async (_input, dependencies) => {
      const diagnostics = dependencies?.search?.diagnostics;
      if (diagnostics) {
        diagnostics.winningCandidate = 'KitKat Milk Chocolate';
        diagnostics.finalCandidateCount = 1;
      }
      return responseBody;
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.clearAllMocks();
  });

  it('returns sanitized pipeline diagnostics only when explicitly enabled outside production', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('FOOD_SEARCH_DEBUG', '1');

    const response = await GET(new Request('http://localhost/api/food-search?q=Kit'));
    const body = await response.json();

    expect(body.pipeline_debug).toMatchObject({ winningCandidate: 'KitKat Milk Chocolate', finalCandidateCount: 1 });
  });

  it('never exposes pipeline diagnostics in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('FOOD_SEARCH_DEBUG', '1');

    const response = await GET(new Request('http://localhost/api/food-search?q=Kit'));
    const body = await response.json();

    expect(body).not.toHaveProperty('pipeline_debug');
    expect(mocks.searchFoodIntelligence).toHaveBeenCalledWith(expect.anything(), { search: expect.objectContaining({ diagnostics: undefined }) });
  });

  it('charges the AI budget only when search actually calls the resolver', async () => {
    const guard = vi.mocked(guardRoute);
    guard.mockClear();
    await GET(new Request('http://localhost/api/food-search?q=Kit', {
      headers: { 'x-macromesh-ai-consent': 'granted' },
    }));
    expect(guard.mock.calls.filter(([, policy]) => policy === 'ai')).toHaveLength(0);

    const options = mocks.searchFoodIntelligence.mock.calls.at(-1)?.[1] as { search: { ai: { resolveQuery: (input: { rawQuery: string }) => Promise<unknown> } } };
    await options.search.ai.resolveQuery({ rawQuery: 'Kit' });
    await options.search.ai.resolveQuery({ rawQuery: 'Kit' });
    expect(guard.mock.calls.filter(([, policy]) => policy === 'ai')).toHaveLength(1);
  });
});
