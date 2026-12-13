import { it, vi, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import { resolveQaNutrition, runQaScenario } from './utils/assistantQaHarness';
import { resolveCorpusNutrition } from './utils/corpusNutrition';
import { chatConversations, gradeTurn, worstOutcome } from './fixtures/chat-conversations-1000.mjs';

it.skipIf(!process.env.MM_GRADES)('grades all conversations with offline QA nutrition and no network', async () => {
  vi.stubEnv('OPENAI_API_KEY', '');
  vi.stubGlobal('fetch', async () => { throw new Error('Offline evaluation'); });
  try {
    const results = [];
    for (const convo of chatConversations) {
      const { turns } = await runQaScenario({ name: convo.id, messages: convo.turns.map((turn: {text: string}) => turn.text),
        resolveItemNutrition: process.env.MM_CORPUS_RESOLVER === 'qa' ? resolveQaNutrition : resolveCorpusNutrition });
      const grades = turns.map(({ response }, index) => gradeTurn(convo.turns[index].expect, response));
      results.push({ id: convo.id, category: convo.category,
        turns: grades.map((g, j) => ({ kind: convo.turns[j].expect.kind, asked: Boolean(g.asked), saved: Boolean(turns[j].response.next_state.saved) })), outcome: worstOutcome(grades.map(g => g.outcome)), issues: grades.flatMap(g => g.issues.map((issue: {code:string}) => issue.code)),
        items: turns.map(({ response }) => (response.meal?.items ?? []).map(i => [i.food_name, i.quantity, i.unit, Math.round(i.calories), i.confidence_label])) });
    }
    expect(results).toHaveLength(1000);
    writeFileSync(process.env.MM_GRADES!, results.map(r => JSON.stringify(r)).join('\n') + '\n');
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
}, 300000);
