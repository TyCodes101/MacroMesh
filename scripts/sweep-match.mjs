// Sends the food matching panels and a few multi-turn chats through a running app and grades the replies the
// same way tests/match-score.test.ts does offline. With a real key this spends OpenAI money on that app's key.
// Usage: SIM_BASE_URL=https://<deployment> MATCH_ONLY=chats,holdout MATCH_MAX_MESSAGES=200 node scripts/sweep-match.mjs
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { gradePanel } from './grade-match.mjs';

const baseUrl = (process.env.SIM_BASE_URL ?? '').trim().replace(/\/$/, '');
if (!baseUrl) throw new Error('SIM_BASE_URL is not set.');
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();
// A chat message costs up to about half a cent, so the message cap is also a spending cap.
const maxMessages = Number(process.env.MATCH_MAX_MESSAGES ?? 220);
// "diets/4" runs every fourth case of that panel.
const panels = (process.env.MATCH_ONLY || 'chats,holdout,diets').split(',').map((entry) => entry.trim()).filter(Boolean)
  .map((entry) => { const [name, every] = entry.split('/'); return { name, every: Math.max(1, Number(every) || 1) }; });
// The app allows a guest 20 AI units a minute and a message uses 4.
const intervalMs = Number(process.env.MATCH_INTERVAL_MS ?? 0);

const load = ({ name, every }) => JSON.parse(readFileSync(new URL(`../tests/fixtures/match-${name}.json`, import.meta.url), 'utf8'))
  .filter((_, index) => index % every === 0);

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let sent = 0;

async function send(session, message, state, conversationHistory) {
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (sent >= maxMessages) return { stopped: true };
    sent += 1;
    const started = Date.now();
    const response = await fetch(`${baseUrl}/api/meal-assistant`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-macromesh-ai-consent': 'granted',
        ...(bypass ? { 'x-vercel-protection-bypass': bypass } : {}),
        ...(session.cookie ? { Cookie: session.cookie } : {}),
      },
      body: JSON.stringify({ message, state, conversationHistory }),
      signal: AbortSignal.timeout(60_000),
    }).catch((error) => ({ status: 0, error }));
    session.cookie ||= response.headers?.get('set-cookie')?.split(';')[0] ?? '';
    if (response.status === 429) {
      sent -= 1;
      await wait(Math.min(65_000, (Number(response.headers.get('retry-after')) || 10) * 1000 + 250));
      continue;
    }
    if (response.status !== 200) return { error: response.status || String(response.error) };
    return { body: await response.json(), ms: Date.now() - started };
  }
  return { error: 'rate limited' };
}

// The app allows 60 new guests an hour from one address, so a guest covers several cases. Nothing is saved, and each case sends its own fresh state.
const casesPerGuest = 5;
let session = {};
let started = 0;

async function runCase(panelCase) {
  if (started % casesPerGuest === 0) session = {};
  started += 1;
  const history = [];
  const turns = [];
  let state = { mealType: 'lunch' };
  for (const { text } of panelCase.turns) {
    const { body, ms, error, stopped } = await send(session, text, state, history);
    if (stopped) return null;
    if (!body) { turns.push({ text, error, actual: [] }); break; }
    state = body.next_state ?? state;
    history.push({ role: 'user', text }, { role: 'assistant', text: body.assistant_reply });
    turns.push({
      text, ms, reply: body.assistant_reply, asked: Boolean(body.should_ask_clarification || body.clarification_question),
      actual: (body.meal?.items ?? []).map((item) => ({
        name: item.food_name, qty: item.quantity, unit: item.unit, kcal: item.calories, label: item.confidence_label, source: item.source_name,
      })),
    });
    if (intervalMs) await wait(intervalMs);
  }
  return { id: panelCase.id, turns };
}

const summary = {};
const all = [];
for (const picked of panels) {
  const { name } = picked;
  const panel = load(picked);
  const results = [];
  for (const panelCase of panel) {
    const result = await runCase(panelCase);
    if (!result) break;
    results.push(result);
  }
  const done = new Set(results.map((result) => result.id));
  const grades = gradePanel(panel.filter((panelCase) => done.has(panelCase.id)), results);
  const times = results.flatMap((result) => result.turns.map((turn) => turn.ms)).filter(Boolean).sort((a, b) => a - b);
  const at = (share) => times[Math.min(times.length - 1, Math.floor(times.length * share))] ?? null;
  summary[name] = {
    right: grades.filter((grade) => grade.pass).length, graded: grades.length, skipped: panel.length - grades.length,
    falseTrust: grades.filter((grade) => grade.falseTrust).map((grade) => grade.id),
    errors: results.filter((result) => result.turns.some((turn) => turn.error)).length,
    p50ms: at(0.5), p90ms: at(0.9), maxMs: at(1),
  };
  for (const [index, grade] of grades.entries()) {
    const row = { panel: name, ...grade, turns: results[index].turns };
    all.push(row);
    console.log(`MATCHROW ${JSON.stringify(row)}`);
  }
}
console.log(`MATCHSUMMARY ${JSON.stringify({ messages: sent, ...summary })}`);
writeFileSync('match-live.json', JSON.stringify({ summary, rows: all }, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Food matching\n\n\`\`\`json\n${JSON.stringify(summary, null, 2)}\n\`\`\`\n`);
const failedRequests = all.filter((row) => row.reason === 'request_failed').length;
if (failedRequests) {
  console.error(`${failedRequests} of ${all.length} cases had a failed request, so this score can't be used.`);
  process.exitCode = 1;
}
