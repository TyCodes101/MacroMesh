import { expect, it, vi } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import type { MealAssistantTranscriptMessage } from '@/lib/ai/mealAssistantSchema';
import { buildQaState } from './utils/assistantQaHarness';
import { resolveCorpusNutrition } from './utils/corpusNutrition';
const resolver = resolveCorpusNutrition;

vi.mock('@/lib/ai/runMealAssistant', async (orig) => {
  const real = await orig<typeof import('@/lib/ai/runMealAssistant')>();
  return {
    ...real,
    runMealAssistant: (input: Parameters<typeof real.runMealAssistant>[0], deps: Parameters<typeof real.runMealAssistant>[1] = {}) =>
      real.runMealAssistant(input, { ...deps, resolveItemNutrition: resolver, saveMeal: async () => undefined }),
  };
});
vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: vi.fn(async () => null), hasDatabaseConnectionString: () => false }));
vi.mock('@/lib/prisma', () => ({ prisma: { reusableMeal: { findMany: async () => [] }, meal: { findMany: async () => [] } } }));
vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: vi.fn(async () => []), rememberFoodChoice: vi.fn(async () => false) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));
vi.mock('@/lib/observability/log', async (orig) => {
  const real = await orig<typeof import('@/lib/observability/log')>();
  return { ...real, log: { ...real.log, info: () => undefined, warn: () => undefined } };
});
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: vi.fn(async () => null), aiLogIdentity: () => 'anon' }));

type Item = { normalizedGrams?:number; sourceId?:string; catalog_food_id?:string; protein:number; carbs:number; fat:number; food_name: string; quantity: number; unit: string; calories: number; confidence_label?: string; source_type?: string; source_name?: string; review_status?: string };
type Target = { re:string; min:number; max:number; basis:string; source:string };
type Turn = { text:string; items:Target[]; accept:string[] };
type Panel = { id:string; turns:Turn[] }[];
it.skipIf(!process.env.MM_FROZEN_OUT)('captures each frozen conversation once', async () => {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', async () => { throw new Error('Offline evaluation'); });
  try {
    const { POST } = await import('@/app/api/meal-assistant/route');
    const panel: Panel = JSON.parse(readFileSync(process.env.MM_FROZEN_INPUT ?? 'tests/fixtures/unseen-panel-2026-12-14.json','utf8'));
    expect(new Set(panel.map(c => c.id)).size).toBe(panel.length);
    const results = [];
    for (const c of panel) {
      let state = buildQaState();
      const conversationHistory: MealAssistantTranscriptMessage[] = [];
      const turns = [];
      for (const t of c.turns) {
        const res = await POST(new Request('http://localhost/api/meal-assistant', {
          method:'POST', headers:{'content-type':'application/json'},
          body: JSON.stringify({ message:t.text, state, context:{}, conversationHistory }),
        }));
        expect(res.status).toBe(200);
        const b = await res.json();
        turns.push({ ...t, save:b.should_save_meal, stateItems:b.next_state.currentMealItems.map((i: Item) =>
          [i.food_name,i.quantity,i.unit,i.calories,i.protein,i.carbs,i.fat]),
          asked:Boolean(b.should_ask_clarification || b.clarification_question),
          reply:b.assistant_reply, actual: ((b.meal?.items ?? []) as Item[]).map(i => ({
            name:i.food_name, qty:i.quantity, unit:i.unit, kcal:i.calories, label:i.confidence_label, source:i.source_type,
            grams:i.normalizedGrams, record:i.catalog_food_id ?? i.sourceId,
            protein:i.protein, carbs:i.carbs, fat:i.fat, review:i.review_status,
          })) });
        state = b.next_state ?? state;
        conversationHistory.push({ role:'user',text:t.text }, { role:'assistant',text:b.assistant_reply ?? '' });
      }
      results.push({ id:c.id, turns });
    }
    writeFileSync(process.env.MM_FROZEN_OUT!, JSON.stringify(results), { flag:'wx' });
  } finally { vi.unstubAllGlobals(); vi.unstubAllEnvs(); }
}, 60000);
