import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gradePanel } from '../scripts/grade-match.mjs';
import { buildQaState } from './utils/assistantQaHarness';

/**
 * Scores the food matching panels through the real meal-assistant route and the real food
 * lookup, with the AI model and every network provider off. It costs nothing and gives the
 * same answer each time. Set MM_MATCH_OUT to a directory to keep the full results.
 */
vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: vi.fn(async () => null), hasDatabaseConnectionString: () => false }));
vi.mock('@/lib/prisma', () => ({ prisma: { reusableMeal: { findMany: async () => [] }, meal: { findMany: async () => [] } } }));
vi.mock('@/lib/learned-foods', () => ({ getLearnedFoods: vi.fn(async () => []), rememberFoodChoice: vi.fn(async () => false) }));
vi.mock('@/lib/nutrition/trust/hotfixStore', () => ({ loadFoodHotfixes: vi.fn(async () => []) }));
vi.mock('@/lib/rate-limit/route', () => ({ guardRoute: vi.fn(async () => null), aiLogIdentity: () => 'anon' }));
vi.mock('@/lib/observability/log', async (orig) => {
  const real = await orig<typeof import('@/lib/observability/log')>();
  return { ...real, log: { ...real.log, info: () => undefined, warn: () => undefined } };
});

type Panel = { id: string; group: string; mode: string; askOk: boolean; turns: { text: string }[]; expect: { re: string; lo: number; hi: number }[] }[];
type Row = { food_name: string; quantity: number; unit: string; calories: number; confidence_label?: string; source_name?: string };

beforeAll(() => {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', async () => { throw new Error('Offline evaluation'); });
});
afterAll(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function score(name: string) {
  const panel: Panel = JSON.parse(readFileSync(`tests/fixtures/${name}.json`, 'utf8'));
  const { POST } = await import('@/app/api/meal-assistant/route');
  const results = [];
  const times: number[] = [];
  for (const c of panel) {
    const message = c.turns[0].text;
    const start = performance.now();
    const res = await POST(new Request('http://localhost/api/meal-assistant', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message, state: buildQaState(), context: {}, conversationHistory: [] }),
    }));
    expect(res.status, c.id).toBe(200);
    const body = await res.json();
    times.push(performance.now() - start);
    results.push({ id: c.id, turns: [{
      text: message, reply: body.assistant_reply,
      asked: Boolean(body.should_ask_clarification || body.clarification_question),
      actual: ((body.meal?.items ?? []) as Row[]).map((i) => ({
        name: i.food_name, qty: i.quantity, unit: i.unit, kcal: i.calories, label: i.confidence_label, source: i.source_name,
      })),
    }] });
  }
  const grades: { id: string; pass: boolean; falseTrust: boolean }[] = gradePanel(panel, results);
  if (process.env.MM_MATCH_OUT) {
    mkdirSync(process.env.MM_MATCH_OUT, { recursive: true });
    writeFileSync(`${process.env.MM_MATCH_OUT}/${name}.json`, JSON.stringify(results));
  }
  times.sort((a, b) => a - b);
  const at = (q: number) => Math.round(times[Math.floor(times.length * q)]);
  return { p50ms: at(0.5), p95ms: at(0.95), right: grades.filter((g) => g.pass).length, falseTrust: grades.filter((g) => g.falseTrust).map((g) => g.id) };
}

// Ratchet: raise the floor and shorten the known list as fixes land. Never the other way.
it.each<[string, number, string[]]>([
  ['match-benchmark', 125, []],
  ['match-holdout', 51, []],
  ['match-diets', 96, []],
])('%s keeps its offline score', async (name, floor, knownFalseTrust) => {
  const result = await score(name);
  process.stdout.write(`MATCHSCORE ${name} ${JSON.stringify(result)}\n`);
  expect(result.falseTrust.filter((id) => !knownFalseTrust.includes(id))).toEqual([]);
  expect(result.right).toBeGreaterThanOrEqual(floor);
}, 60000);
