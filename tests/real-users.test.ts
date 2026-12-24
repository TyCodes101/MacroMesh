import { writeFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import type { MealAssistantTranscriptMessage } from '@/lib/ai/mealAssistantSchema';
import { buildQaState } from './utils/assistantQaHarness';
import { resolveCorpusNutrition } from './utils/corpusNutrition';
import { gradeRealUser, loadFreshUsers, loadRealUsers, loadSealedThreeUsers, loadSealedTwoUsers, loadSealedUsers, onePerConversation } from './fixtures/real-users.mjs';
import { ReplayStore, withReplay } from '@/lib/testing/replay-fetch';

// REAL_USERS_STORE runs the same messages with the AI model, answered from recorded replies. A miss costs money,
// so nothing goes out unless REAL_USERS_LIVE_USD allows it.
const storeDir = process.env.REAL_USERS_STORE;
const liveUsd = Number(process.env.REAL_USERS_LIVE_USD) || 0;

vi.mock('@/lib/ai/runMealAssistant', async (orig) => {
  const real = await orig<typeof import('@/lib/ai/runMealAssistant')>();
  return {
    ...real,
    runMealAssistant: (input: Parameters<typeof real.runMealAssistant>[0], deps: Parameters<typeof real.runMealAssistant>[1] = {}) =>
      real.runMealAssistant(input, { ...deps, saveMeal: async () => undefined,
        ...(process.env.REAL_USERS_STORE ? {} : { resolveItemNutrition: resolveCorpusNutrition }) }),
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

type RealUser = ReturnType<typeof loadRealUsers>[number];
type Row = { food_name: string; quantity: number; unit: string; calories: number; confidence_label?: string; source_name?: string };

async function talk(POST: (request: Request) => Promise<Response>, c: ReturnType<typeof loadRealUsers>[number]) {
  let state = { ...buildQaState(), userName: null };
  const conversationHistory: MealAssistantTranscriptMessage[] = [];
  const turns = [];
  for (const { text } of c.turns) {
    const response = await POST(new Request('http://localhost/api/meal-assistant', {
      method: 'POST', headers: { 'content-type': 'application/json', ...(storeDir ? { 'x-macromesh-ai-consent': 'granted' } : {}) },
      body: JSON.stringify({ message: text, state, context: {}, conversationHistory }),
    }));
    const body = await response.json();
    if (response.status !== 200) { turns.push({ text, reply: '', asked: false, rows: [], status: response.status }); continue; }
    state = body.next_state ?? state;
    conversationHistory.push({ role: 'user', text }, { role: 'assistant', text: body.assistant_reply ?? '' });
    turns.push({
      text, reply: body.assistant_reply, asked: Boolean(body.should_ask_clarification || body.clarification_question),
      path: body.pipeline_debug?.decisionPath ?? null,
      rows: ((body.meal?.items ?? state.currentMealItems ?? []) as Row[]).map((row) => ({
        name: row.food_name, qty: row.quantity, unit: row.unit, kcal: row.calories, label: row.confidence_label, source: row.source_name,
      })),
    });
  }
  return { id: c.id, group: c.group, issues: gradeRealUser(c, turns), turns };
}

it('answers messages typed the way people type them', async () => {
  const store = storeDir ? new ReplayStore(storeDir, 'replay', { maxLiveCalls: liveUsd ? 3000 : 0, maxLiveUsd: liveUsd }) : null;
  if (!liveUsd) vi.stubEnv('OPENAI_API_KEY', store ? 'offline-placeholder' : '');
  vi.stubEnv('FOOD_PIPELINE_DEBUG', '1');
  const network = globalThis.fetch;
  // Only OpenAI may be reached. The food databases stay off, so every run sees the same data.
  const outside = async (input: RequestInfo | URL, init?: RequestInit) => {
    const host = new URL(input instanceof Request ? input.url : String(input)).hostname;
    if (liveUsd && host === 'api.openai.com') return network(input, init);
    throw new Error('Offline evaluation');
  };
  vi.stubGlobal('fetch', store ? withReplay(outside, store, 'replay') : outside);
  const { POST } = await import('@/app/api/meal-assistant/route');
  const fresh = process.env.REAL_USERS_SET === 'fresh';
  const sealed = { sealed: loadSealedUsers, 'sealed-2': loadSealedTwoUsers, 'sealed-3': loadSealedThreeUsers }[process.env.REAL_USERS_SET ?? ''];
  const all = sealed ? sealed() : fresh ? loadFreshUsers() : loadRealUsers();
  if (!sealed) expect(all).toHaveLength(1000);
  const only = process.env.REAL_USERS_ONLY?.split(',');
  const cases = (store && !fresh && !sealed ? onePerConversation(all) : all).filter((c: RealUser) => !only || only.includes(c.id));
  const results: Awaited<ReturnType<typeof talk>>[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: liveUsd ? 8 : 1 }, async () => {
    // A spent budget stops the run: an answer without the model is not what a person would have seen.
    while (next < cases.length && !(liveUsd && store?.stats.openaiBlocked)) {
      const at = next++;
      results[at] = await talk(POST, cases[at]);
    }
  }));
  if (process.env.REAL_USERS_OUT) writeFileSync(process.env.REAL_USERS_OUT, results.filter(Boolean).map((r) => JSON.stringify(r)).join('\n') + '\n');
}, 2_400_000);
