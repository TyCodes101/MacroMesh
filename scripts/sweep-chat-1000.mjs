// Sends the 1,000 simulated chat conversations through a live deployment's meal assistant and
// grades every turn. One request at a time, paced, so it stays inside the per-user AI limit
// (20/min) and the shared USDA key (1,000 requests/hour). Guest sessions only: the meal assistant
// parses and returns a draft, it does not save meals.
//
// Usage: SIM_BASE_URL=https://<deployment> node scripts/sweep-chat-1000.mjs
//   CHAT1K_SHARD / CHAT1K_SHARDS  run one slice (for example 1 of 4)
//   CHAT1K_ONLY                   comma-separated conversation ids or categories
//   CHAT1K_INTERVAL_MS            minimum gap between requests (default 6000)
//   CHAT1K_OUT                    JSONL file for full results (default chat-1000-results.jsonl)
import { chatMetrics, conversationMetrics } from './chat-metrics.mjs';
import { appendFileSync, writeFileSync } from 'node:fs';
import { chatConversations, gradeTurn, worstOutcome } from '../tests/fixtures/chat-conversations-1000.mjs';

const baseUrl = (process.env.SIM_BASE_URL ?? '').trim().replace(/\/$/, '');
if (!baseUrl) {
  process.stdout.write('SIM_BASE_URL is not configured; sweep skipped.\n');
  process.exit(0);
}
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();
const shard = Number(process.env.CHAT1K_SHARD ?? 1);
const shards = Number(process.env.CHAT1K_SHARDS ?? 1);
const only = (process.env.CHAT1K_ONLY ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const intervalMs = Number(process.env.CHAT1K_INTERVAL_MS ?? 6000);
const requestsPerGuest = Number(process.env.CHAT1K_REQUESTS_PER_GUEST ?? 60);
const outFile = process.env.CHAT1K_OUT ?? 'chat-1000-results.jsonl';
writeFileSync(outFile, '');

let cookie = '';
let requestsOnCookie = 0;
let lastRequestAt = 0;

async function post(body) {
  const wait = lastRequestAt + intervalMs - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  let waited = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    lastRequestAt = Date.now();
    try {
      const response = await fetch(`${baseUrl}/api/meal-assistant`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Calorie-Compass-Client': 'user-simulation',
          ...(bypass ? { 'x-vercel-protection-bypass': bypass } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(45_000),
      });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie && !cookie) cookie = setCookie.split(';')[0];
      if (response.status === 429 && waited < 240_000) {
        const waitMs = Math.min(65_000, Math.max(1, Number(response.headers.get('retry-after')) || 10) * 1000 + 250);
        waited += waitMs;
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        attempt -= 1;
        continue;
      }
      if (response.status >= 500 || response.status === 429) throw new Error(`status ${response.status}`);
      const header = response.headers.get('x-mm-replay-usage');
      return { status: response.status, body: await response.json(), usage: header ? JSON.parse(header) : null };
    } catch (error) {
      if (attempt === 2) return { status: 0, body: null, error: error instanceof Error ? error.message : 'failed' };
      await new Promise((resolve) => setTimeout(resolve, 2000 * (attempt + 1)));
    }
  }
  return { status: 0, body: null };
}

const selected = chatConversations.filter((c, index) => {
  if (only.length) return only.includes(c.id) || only.includes(c.category);
  return index % shards === shard - 1;
});

const summarizeItem = (it) => ({
  name: it.food_name, qty: it.quantity, unit: it.unit, kcal: Math.round(Number(it.calories)),
  p: it.protein, c: it.carbs, f: it.fat, label: it.confidence_label, review: it.review_status ?? null,
  source: it.source_type, provider: it.provider_used ?? null,
});

const results = [];
const started = Date.now();
for (const convo of selected) {
  // A fresh guest every N requests (whole conversations stay on one guest).
  if (requestsOnCookie + convo.turns.length > requestsPerGuest) {
    cookie = '';
    requestsOnCookie = 0;
  }
  let state = { mealType: 'lunch', supportsDrafts: true };
  const history = [];
  const turns = [];
  for (const turn of convo.turns) {
    history.push({ role: 'user', text: turn.text });
    requestsOnCookie += 1;
    const res = await post({ message: turn.text, state, conversationHistory: history.slice(-12) });
    if (!res.body) {
      turns.push({ text: turn.text, outcome: 'error', issues: [{ code: 'HTTP', detail: res.error ?? `status ${res.status}` }], items: [] });
      break;
    }
    const grade = gradeTurn(turn.expect, res.body);
    turns.push({
      text: turn.text,
      outcome: grade.outcome,
      issues: grade.issues,
      asked: grade.asked || Boolean(res.body.food_choice),
      gradedAsk: grade.asked, kind: turn.expect.kind,
      saved: Boolean(res.body.next_state?.saved), usage: res.usage,
      question: res.body.food_choice?.askedFor ?? res.body.clarification_question ?? null,
      reply: res.body.assistant_reply?.slice(0, 200) ?? null,
      items: grade.items.map(summarizeItem),
    });
    state = res.body.next_state ?? state;
    if (res.body.assistant_reply) history.push({ role: 'assistant', text: res.body.assistant_reply });
  }
  const record = { ...conversationMetrics(turns), id: convo.id, category: convo.category, outcome: worstOutcome(turns.map((t) => t.outcome)), turns };
  results.push(record);
  appendFileSync(outFile, `${JSON.stringify(record)}\n`);
  process.stdout.write(`CHAT1K ${JSON.stringify(record)}\n`);
}

const outcomes = {};
const byCategory = {};
const codes = {};
for (const r of results) {
  outcomes[r.outcome] = (outcomes[r.outcome] ?? 0) + 1;
  byCategory[r.category] ??= {};
  byCategory[r.category][r.outcome] = (byCategory[r.category][r.outcome] ?? 0) + 1;
  for (const t of r.turns) for (const i of t.issues) codes[i.code] = (codes[i.code] ?? 0) + 1;
}
const summary = {
  ...chatMetrics(results),
  base_url: baseUrl, shard: `${shard}/${shards}`, conversations: results.length,
  messages: results.reduce((s, r) => s + r.turns.length, 0), minutes: Math.round((Date.now() - started) / 60000),
  outcomes, issue_codes: codes, by_category: byCategory,
};
process.stdout.write(`CHAT1KSUMMARY ${JSON.stringify(summary)}\n`);

if (process.env.GITHUB_STEP_SUMMARY) {
  const lines = [`## 1,000 chat conversations (shard ${shard}/${shards})`, '', '```json', JSON.stringify({ ...summary, by_category: undefined }, null, 2), '```', '', '| id | conversation | outcome | issues |', '| --- | --- | --- | --- |'];
  for (const r of results.filter((x) => !['right_trusted', 'right_estimated', 'asked_ok'].includes(x.outcome))) {
    const text = r.turns.map((t) => t.text).join(' → ').replace(/\|/g, '/');
    const issues = r.turns.flatMap((t) => t.issues).map((i) => `${i.code}: ${i.detail}`).join('; ').replace(/\|/g, '/');
    lines.push(`| ${r.id} | ${text} | ${r.outcome} | ${issues} |`);
  }
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
}

const confidentlyWrong = outcomes.confidently_wrong ?? 0;
if (confidentlyWrong > Number(process.env.CHAT1K_MAX_CONFIDENTLY_WRONG ?? 0)) {
  process.stdout.write(`CHAT1KFAILED ${confidentlyWrong} conversations showed a wrong food or number as trusted\n`);
  process.exitCode = 1;
}
