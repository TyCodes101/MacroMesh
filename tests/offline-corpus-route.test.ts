import { afterAll, expect, it, vi } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import type { MealAssistantTranscriptMessage } from '@/lib/ai/mealAssistantSchema';
import { buildQaState, resolveQaNutrition } from './utils/assistantQaHarness';
import { resolveCorpusNutrition } from './utils/corpusNutrition';
import globalUsers from './fixtures/global-users.json';
import { stressConversations } from './fixtures/stress-conversations.mjs';
import { chatConversations, gradeTurn, worstOutcome } from './fixtures/chat-conversations-1000.mjs';

/**
 * The 1,000 simulated conversations through the real meal-assistant POST handler, offline:
 * no AI key, no network, storage mocked, nutrition from a fixed resolver. This is what a
 * person gets when the AI parse fails, with the route's whole exit pipeline applied.
 * Ratchet: no conversation outside tests/fixtures/corpus-route-baseline.json may become
 * confidently wrong, and the count may not rise. Shrink the baseline when you fix a case.
 *
 * MM_CORPUS_RESOLVER=qa uses the loose QA substring mock instead of the strict corpus resolver.
 * MM_CORPUS_OUT=<file> writes one graded line per conversation.
 */
const ids = new Set(process.env.MM_CORPUS_IDS?.split(',').map(id => id.trim()).filter(Boolean));
const pending = new Set(ids);
afterAll(() => expect([...pending], 'Unknown IDs in selected panels').toEqual([]));

const resolver = process.env.MM_CORPUS_RESOLVER === 'qa' ? resolveQaNutrition : resolveCorpusNutrition;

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

type Item = { food_name: string; quantity: number; unit: string; calories: number; confidence_label?: string; source_type?: string; source_name?: string; review_status?: string };

it.skipIf(ids.size > 0)('logs a sausage egg and cheese McGriddle from McDonald\'s own row', async () => {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', async () => { throw new Error('Offline evaluation'); });
  try {
    const { POST } = await import('@/app/api/meal-assistant/route');
    const response = await POST(new Request('http://localhost/api/meal-assistant', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'a sausage egg and cheese McGriddle from McDonalds', state: buildQaState(), context: {}, conversationHistory: [] }),
    }));
    const body = await response.json();
    expect(body.meal.items).toEqual([expect.objectContaining({
      catalog_food_id: 'mcdonalds_sausage_egg_cheese_mcgriddles', calories: 550, quantity: 1, confidence_label: 'Verified',
    })]);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

it.skipIf(ids.size > 0).each([
  ['dinner: 2 navel oranges with 20 oz gatorade', /gatorade/i, 140],
  ['one cup of mango chunks and 2 oz roasted cashews', /mango/i, 99],
  ['had \u{1F34A}\u{1F34A} for breakfast', /orange/i, 123],
  ['pigs in a blanket, 5', /blanket/i, 415],
  ['2 pork egg rolls', /egg roll/i, 386],
  ['Swedish Fish', /swedish fish/i, 150],
  ['grabbed chickfila sandwich, plus a piece of whole wheat toast', /sandwich/i, 420],
  ['3 tablespoons peanut butter + half a cup of plain nonfat greek yogurt', /peanut butter/i, 287],
  ['chipotle burrito bowl with carnitas, white rice and lettuce + 200g of skinless chicken breast', /chipotle/i, 425],
])('keeps independent portions separate in %s', async (message, name, calories) => {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', async () => { throw new Error('Offline evaluation'); });
  try {
    const { POST } = await import('@/app/api/meal-assistant/route');
    const response = await POST(new Request('http://localhost/api/meal-assistant', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message, state: buildQaState(), context: {}, conversationHistory: [] }),
    }));
    const body = await response.json();
    const matches = (body.meal.items as Item[]).filter(item => name.test(item.food_name));
    expect(matches).toHaveLength(1);
    expect(matches[0]?.calories).toBe(calories);
    if (name.test('peanut butter')) {
      // SR Legacy 174266, 598 kcal per 100 g. Three tablespoons weigh 48 g.
      expect(matches[0]).toMatchObject({ normalizedGrams: 48, sourceId: '174266', confidence_label: 'Estimated' });
    }
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

// Synthetic locations describe the scenarios. They are never hints to the parser.
// Keep the independent serving targets fixed across runs, including follow-up turns.
function globalConversations() {
  expect(new Set(globalUsers.map(user => user.place)).size).toBe(100);
  expect(new Set(globalUsers.map(user => user.id)).size).toBe(100);
  const target = (food: (string | number)[]) => {
    const ref = Number(food[2]);
    expect(ref).toBeGreaterThan(0);
    return { re: String(food[1]), min: Math.floor(ref * .8), max: Math.ceil(ref * 1.2) };
  };
  return globalUsers.map(({ id, place, pattern, main, side }, index) => {
    const first = target(main);
    const second = target(side);
    const full = { kind: 'log', items: [first, second], minItems: 2 };
    const separator = [' and ', ' + ', ', plus ', ', '][index % 4];
    const turns = index % 5 === 0
      ? [{ text: String(main[0]), expect: { kind: 'log', items: [first] } },
          { text: 'also add ' + side[0], expect: full }]
      : [{ text: main[0] + separator + side[0], expect: full }];
    return { id, category: place + ' / ' + pattern, turns };
  });
}

it.skipIf(ids.size > 0).each([
  ['a 6 inch Subway steak and cheese on white with american cheese lettuce and tomato', '170310', 368],
  ['junior Frosty from Wendys', '170326', 149],
  ['regular M&M McFlurry from McDonalds', '173303', 616],
] as const)('keeps the full menu item and serving for %s', async (message, sourceId, calories) => {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', async () => { throw new Error('Offline evaluation'); });
  try {
    const { POST } = await import('@/app/api/meal-assistant/route');
    const response = await POST(new Request('http://localhost/api/meal-assistant', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message, state: buildQaState(), context: {}, conversationHistory: [] }),
    }));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.meal.items).toEqual([expect.objectContaining({
      sourceId, calories, quantity: 1, confidence_label: 'Estimated', source_type: 'GENERIC_REFERENCE',
    })]);
    expect(body.meal.totals.calories).toBe(calories);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});

const requested = process.env.MM_CORPUS_PANEL;
const defaults = ['original', 'global', 'fresh', 'general', 'confirmation', 'independent', 'variants', 'menu-review'];
if (requested && ![...defaults, 'stress'].includes(requested)) throw new Error('Unknown corpus panel: ' + requested);
const panels = requested ? [requested] : process.env.MM_GENERAL === '1' ? ['general']
  : process.env.MM_FRESH === '1' ? ['fresh']
  : process.env.MM_GLOBAL === '1' ? ['global']
  : process.env.MM_STRESS === '1' ? ['stress']
  : process.env.MM_CORPUS_RESOLVER === 'qa' ? ['original'] : defaults;

it.each(panels)('route-level offline corpus meets its %s baseline', async panel => {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', async () => { throw new Error('Offline evaluation'); });
  try {
    const { POST } = await import('@/app/api/meal-assistant/route');

    const stress = panel === 'stress';
    const globalPanel = panel === 'global';
    const fixtures = ['fresh-meal-holdout', 'meal-generalization', 'meal-confirmation', 'meal-independent', 'meal-variants', 'meal-menu-review'];
    const index = ['fresh', 'general', 'confirmation', 'independent', 'variants', 'menu-review'].indexOf(panel);
    const fresh = index >= 0;
    const loadPanel = (file: string) => JSON.parse(readFileSync(new URL('./fixtures/' + file + '.json', import.meta.url), 'utf8')) as typeof chatConversations;
    const conversations = fresh
      ? loadPanel(fixtures[index])
      : globalPanel ? globalConversations() : stress ? stressConversations(chatConversations) : chatConversations;
    const elapsed: number[] = [];
    const gradeConversation = async (convo: (typeof conversations)[number]) => {
      let state = buildQaState();
      const history: MealAssistantTranscriptMessage[] = [];
      const grades = [];
      const turns = [];
      for (const turn of convo.turns as Array<{ text: string; expect: unknown }>) {
        const start = performance.now();
        const response = await POST(new Request('http://localhost/api/meal-assistant', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ message: turn.text, state, context: {}, conversationHistory: history }),
        }));
        const body = await response.json();
        elapsed.push(performance.now() - start);
        expect(response.status).toBe(200);
        const grade = gradeTurn(turn.expect, body);
        grades.push(grade);
        turns.push({ said: turn.text, outcome: grade.outcome, items: ((body.meal?.items ?? []) as Item[]).map(i =>
          [i.food_name, i.quantity, i.unit, Math.round(i.calories), i.confidence_label, i.source_type, i.source_name, i.review_status]) });
        history.push({ role: 'user', text: turn.text }, { role: 'assistant', text: body.assistant_reply ?? '' });
        state = body.next_state ?? state;
      }
      return { id: convo.id, category: convo.category, outcome: worstOutcome(grades.map(g => g.outcome)),
        issues: grades.flatMap(g => g.issues.map((issue: { code: string }) => issue.code)), turns };
    }
    const select = (wanted: Set<string>) => conversations.filter(c => wanted.has(c.id));
    const selected = ids.size ? select(ids) : conversations;
    const results = [];
    for (const convo of selected) {
      pending.delete(convo.id);
      results.push(await gradeConversation(convo));
    }
    if (ids.size) {
      if (results.length) {
        console.log(panel, results.map(r => [r.id, r.outcome, r.issues]));
        if (process.env.MM_CORPUS_OUT && panels.length === 1) writeFileSync(process.env.MM_CORPUS_OUT, results.map(r => JSON.stringify(r)).join('\n') + '\n');
        expect(results.filter(r => !['right_trusted', 'right_estimated', 'asked_ok'].includes(r.outcome))).toEqual([]);
      }
      return;
    }
    // Regrade a small selection with fresh state to catch history or order dependence.
    if (panel === 'original') {
      const selectedIds = new Set([results[0].id, results.at(-1)!.id]);
      for (const convo of select(selectedIds)) {
        expect(await gradeConversation(convo)).toEqual(results.find(r => r.id === convo.id));
      }
    }
    expect(results).toHaveLength(globalPanel || fresh ? 100 : stress ? 5000 : chatConversations.length);
    const counts: Record<string, number> = {};
    for (const r of results) counts[r.outcome] = (counts[r.outcome] ?? 0) + 1;
    const wrong = results.filter(r => r.outcome === 'confidently_wrong').map(r => r.id).sort();
    if (process.env.MM_CORPUS_OUT && (panel === 'original' || panels.length === 1)) writeFileSync(process.env.MM_CORPUS_OUT, results.map(r => JSON.stringify(r)).join('\n') + '\n');
    if (fresh) {
      // Opening prompts must be unique across all frozen panels. USDA SR Legacy kcal/100 g, +/-20% rounded outward.
      const key = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, '');
      const known = new Set([...chatConversations, ...globalConversations(), ...stressConversations(chatConversations)]
        .map(c => key(c.turns[0].text)));
      for (const file of fixtures.slice(0, index)) {
        const previous = loadPanel(file);
        for (const c of previous) known.add(key(c.turns[0].text));
      }
      if (panel === 'menu-review') {
        for (const [id, dish, calories] of [
          ['F076', /classic single hamburger.*cheese/i, 522],
          ['F088', /homestyle chicken/i, 492],
          ['F098', /mcflurry.*oreo/i, 556],
        ] as const) {
          const items = results.find(r => r.id === id)?.turns[0]?.items;
          expect.soft(items, id).toEqual([[expect.stringMatching(dish), 1, expect.any(String), calories,
            'Estimated', 'GENERIC_REFERENCE', expect.stringContaining('USDA'), undefined]]);
        }
        for (const id of ['F026', 'F031', 'F036', 'F041', 'F046']) {
          const items = results.find(r => r.id === id)?.turns[0]?.items;
          expect.soft(items?.map(i => i[4]), id).toEqual(['Estimated', 'Estimated']);
          expect.soft(items?.some(i => i[7] === 'required'), id).toBe(false);
        }
      }
      if (panel === 'variants') {
        // The broad calorie grader accepts any pizza for E099. Check the
        // actual product, count and preparation on the outgoing card too.
        for (const [id, variant, qty] of [
          ['E092', /pepperoni.*thin/i, 2],
          ['E093', /double cheeseburger/i, 1],
          ['E099', /cheese pizza.*hand.tossed/i, 2],
        ] as const) {
          const items = results.find(r => r.id === id)?.turns[0]?.items;
          expect(items, id).toHaveLength(1);
          expect(items?.[0]?.[0], id).toMatch(variant);
          expect(items?.[0]?.[1], id).toBe(qty);
        }
      }
      const prompts = results.map(row => key(row.turns[0]!.said));
      expect(new Set(prompts).size).toBe(100);
      expect(prompts.filter(prompt => known.has(prompt))).toEqual([]);
      expect(results.filter(row => !['right_trusted', 'right_estimated'].includes(row.outcome))
        .map(row => [row.id, row.outcome, row.issues])).toEqual([]);
      return;
    }
    if (globalPanel) {
      console.log('GLOBAL', JSON.stringify({ counts, wrong, turns: elapsed.length }));
      expect(results.filter(row => !['right_trusted', 'right_estimated'].includes(row.outcome))).toEqual([]);
      return;
    }
    if (stress) {
      elapsed.sort((a, b) => a - b);
      const report = { counts, turns: elapsed.length,
        p50ms: elapsed[Math.floor(elapsed.length * .5)], p95ms: elapsed[Math.floor(elapsed.length * .95)] };
      if (process.env.MM_CORPUS_OUT) writeFileSync(process.env.MM_CORPUS_OUT + '.summary.json', JSON.stringify(report));
      console.log('STRESS', JSON.stringify(report));
      expect(wrong, 'Confident errors in the extended panel').toEqual([]);
      expect(results.filter(row => !['right_trusted', 'right_estimated'].includes(row.outcome))
        .map(row => [row.id, row.outcome, row.issues]), 'Missing or out-of-range stress meals').toEqual([]);
      return;
    }
    console.log(`CORPUS ${process.env.MM_CORPUS_RESOLVER === 'qa' ? 'qa' : 'corpus'} ${JSON.stringify(counts)} wrong=${wrong.join(',')}`);

    if (process.env.MM_CORPUS_RESOLVER === 'qa') return;
    const baseline: string[] = JSON.parse(readFileSync(new URL('./fixtures/corpus-route-baseline.json', import.meta.url), 'utf8')).confidentlyWrong;
    expect(wrong.filter(id => !baseline.includes(id)), 'newly confidently wrong').toEqual([]);
    expect(wrong.length).toBeLessThanOrEqual(baseline.length);
    expect(results.filter(row => ['incomplete', 'estimate_off'].includes(row.outcome))
      .map(row => [row.id, row.outcome, row.issues]), 'Missing foods or out-of-range estimates').toEqual([]);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
}, 600000);
