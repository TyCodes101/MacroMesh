// Re-grades saved 1,000-chat results (CHAT1K jsonl) with the current corpus and grader, without
// calling the app again. Usage: node scripts/regrade-chat-1000.mjs results.jsonl [--fails]
import { chatMetrics } from './chat-metrics.mjs';
import { readFileSync } from 'node:fs';
import { chatConversations, gradeTurn, worstOutcome } from '../tests/fixtures/chat-conversations-1000.mjs';

const byId = new Map(chatConversations.map((c) => [c.id, c]));
const rows = readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line.replace(/^CHAT1K /, '')));
const outcomes = {};
const fails = [];
for (const row of rows) {
  const convo = byId.get(row.id);
  const turns = row.turns.map((t, i) => {
    t.kind ??= convo.turns[i].expect.kind;
    if (t.outcome === 'error') return t;
    const items = t.items.map((x) => ({ food_name: x.name, quantity: x.qty, unit: x.unit, calories: x.kcal, protein: x.p, carbs: x.c, fat: x.f, confidence_label: x.label, review_status: x.review, source_type: x.source }));
    const body = { meal: { items }, should_ask_clarification: Boolean(t.gradedAsk ?? t.asked), next_state: {} };
    return { ...t, ...gradeTurn(convo.turns[i].expect, body), items: t.items };
  });
  const outcome = worstOutcome(turns.map((t) => t.outcome));
  row.outcome = outcome;
  outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
  if (!['right_trusted', 'right_estimated', 'asked_ok'].includes(outcome)) fails.push({ id: row.id, category: row.category, outcome, turns });
}
process.stdout.write(`${JSON.stringify(outcomes)}\n`);
console.log('CHAT1KSUMMARY ' + JSON.stringify(chatMetrics(rows)));
if (process.argv.includes('--fails')) for (const f of fails) process.stdout.write(`${JSON.stringify(f)}\n`);
