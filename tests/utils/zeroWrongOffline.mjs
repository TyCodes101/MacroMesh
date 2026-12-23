import { vi } from 'vitest';
import { buildQaState } from './assistantQaHarness';
import { resolveCorpusNutrition } from './corpusNutrition';
import { getCatalogFoods, scaleCatalogFood } from '@/lib/nutrition/catalog';
import { resolveMenuNutrition } from '@/lib/menu-scan/nutrition';
import { finalizeFoodItem } from '@/lib/nutrition/trust/finalize';

vi.mock('@/lib/ai/runMealAssistant', async (orig) => {
  const real = await orig();
  return {
    ...real,
    runMealAssistant: (input, deps) =>
      real.runMealAssistant(input, {
        ...deps,
        resolveItemNutrition: resolveCorpusNutrition,
        saveMeal: async () => undefined,
      }),
  };
});
vi.mock('@/lib/current-user', () => ({
  getCurrentUserWithProfile: async () => null,
  hasDatabaseConnectionString: () => false,
}));
vi.mock('@/lib/prisma', () => ({
  prisma: { reusableMeal: { findMany: async () => [] }, meal: { findMany: async () => [] } },
}));
vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: async () => [], rememberFoodChoice: async () => false }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: async () => [] }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: async () => null, aiLogIdentity: () => 'anon' }));
vi.mock('@/lib/custom-foods', () => ({ getCustomFoods: async () => [], getCustomFoodsByBarcode: async () => [] }));
vi.mock('@/lib/reusable-meals', () => ({
  getFavoriteMeals: async () => [],
  getRecentMeals: async () => [],
  getReusableMealLibrary: async () => ({ favoriteMeals: [], recentMeals: [] }),
}));

export function offline() {
  for (const key of [
    'OPENAI_API_KEY',
    'DATABASE_URL',
    'USDA_FDC_API_KEY',
    'FDC_API_KEY',
    'OPEN_FOOD_FACTS_ENABLED',
  ])
    vi.stubEnv(key, '');
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', async () => {
    throw new Error('offline');
  });
  vi.spyOn(Math, 'random').mockReturnValue(0.41);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-18T12:00:00Z'));
}

async function json(response) {
  if (!response.ok) throw new Error('Offline request failed: ' + response.status);
  return response.json();
}
export async function chat(turns) {
  const { POST } = await import('@/app/api/meal-assistant/route');
  const history = [],
    output = [];
  let state = buildQaState();
  for (const { text } of turns) {
    const recall = /same as yesterday/i.test(text);
    const context = recall
      ? {
          recentMeals: [
            {
              id: 'prior',
              title: 'Lunch',
              mealType: 'lunch',
              date: '2026-12-17',
              items: state.currentMealItems ?? [],
            },
          ],
        }
      : {};
    const response = await POST(
      new Request('http://localhost/api/meal-assistant', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          message: text,
          state: recall ? buildQaState() : state,
          context,
          conversationHistory: recall ? [] : history,
        }),
      }),
    );
    const body = await json(response);
    history.push({ role: 'user', text }, { role: 'assistant', text: body.assistant_reply ?? '' });
    state = body.next_state ?? state;
    output.push({
      items: body.meal?.items ?? [],
      asked: Boolean(state.pendingClarification || body.should_ask_clarification),
      reply: body.assistant_reply,
    });
  }
  return output;
}

export async function search(query) {
  const { GET } = await import('@/app/api/food-search/route');
  const body = await json(
    await GET(new Request('http://localhost/api/food-search?q=' + encodeURIComponent(query))),
  );
  return { items: body.results[0]?.items ?? [], asked: !!body.clarificationQuestion };
}
export async function lookup({ route, record, turns }) {
  const query = turns[0].text;
  if (route === 'search') return search(query);
  const f = getCatalogFoods().find((x) => x.id === record);
  if (!f) throw Error('Missing seed record');
  if (route === 'barcode') {
    const { GET } = await import('@/app/api/barcode-lookup/route');
    const saved = f.barcode;
    try {
      f.barcode = query;
      const body = await json(await GET(new Request('http://localhost/api/barcode-lookup?barcode=' + query)));
      return { items: body.result?.items ?? [], asked: false };
    } finally {
      if (saved === undefined) delete f.barcode;
      else f.barcode = saved;
    }
  }
  if (route === 'label') {
    const item = scaleCatalogFood(f, f.servingQuantity, f.servingUnit);
    return {
      items: [
        finalizeFoodItem(
          {
            ...item,
            food_name: query,
            provider_used: 'nutrition-label',
            source_type: 'GENERIC_REFERENCE',
            source_name: 'User-provided nutrition label',
            catalog_food_id: null,
          },
          query,
        ),
      ],
      asked: false,
    };
  }
  const menu = resolveMenuNutrition({
    restaurant: f.brand,
    dishes: [{ name: query, description: null, section: null, estimate: null, confidence: 'high' }],
  });
  return { items: menu.dishes.map((d) => finalizeFoodItem(d.reviewItem, query)), asked: false };
}
