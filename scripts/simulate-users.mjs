// Runs the 100 simulated users against a live deployment's chat logging endpoint
// (real AI parsing + real USDA/branded lookups) and grades every meal.
// Usage: SIM_BASE_URL=https://<deployment> node scripts/simulate-users.mjs
import { gradeMeal, simulatedUsers } from '../tests/fixtures/simulated-users.mjs';
import { dietUsers } from '../tests/fixtures/diet-users.mjs';

const baseUrl = (process.env.SIM_BASE_URL ?? process.env.PREVIEW_BASE_URL ?? '').trim().replace(/\/$/, '');
if (!baseUrl) {
  process.stdout.write('SIM_BASE_URL is not configured; simulation skipped.\n');
  process.exit(0);
}
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();
const concurrency = Number(process.env.SIM_CONCURRENCY ?? 4);
const only = process.env.SIM_ONLY?.split(',').map((id) => id.trim()).filter(Boolean);
let cookie = '';

async function postMeal(text) {
  // Every simulated meal shares one guest, so the per-user AI limit can answer 429. Wait it out
  // (Retry-After) instead of scoring the meal as an error; those waits are excluded from latency.
  let rateLimitedMs = 0;
  for (let attempt = 0; attempt < 3; attempt += 1) {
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
        body: JSON.stringify({ message: text, state: { mealType: 'lunch' }, conversationHistory: [] }),
        signal: AbortSignal.timeout(45_000),
      });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie && !cookie) cookie = setCookie.split(';')[0];
      if (response.status === 429 && rateLimitedMs < 180_000) {
        const waitMs = Math.min(65_000, Math.max(1, Number(response.headers.get('retry-after')) || 10) * 1000 + 250);
        rateLimitedMs += waitMs;
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        attempt -= 1;
        continue;
      }
      if (response.status >= 500 || response.status === 429) throw new Error(`status ${response.status}`);
      return { status: response.status, body: await response.json(), rateLimitedMs };
    } catch (error) {
      if (attempt === 2) return { status: 0, body: null, error: error instanceof Error ? error.message : 'failed' };
      await new Promise((resolve) => setTimeout(resolve, 1500 * (attempt + 1)));
    }
  }
  return { status: 0, body: null };
}

const jobs = [];
// SIM_ONLY takes ids or prefixes ending in * ("d*" runs the 100 diet users). The default run
// stays the original 100 users.
const picked = (id) => only.some((entry) => entry.endsWith('*') ? id.startsWith(entry.slice(0, -1)) : entry === id);
for (const user of only?.length ? [...simulatedUsers, ...dietUsers] : simulatedUsers) {
  if (only?.length && !picked(user.id)) continue;
  user.meals.forEach((meal, index) => jobs.push({ user, meal, index }));
}

// Warm the session so every request shares one guest user.
if (jobs.length) await postMeal('banana');

const results = [];
let cursor = 0;
async function worker() {
  while (cursor < jobs.length) {
    const job = jobs[cursor];
    cursor += 1;
    const started = Date.now();
    const { status, body, error, rateLimitedMs = 0 } = await postMeal(job.meal.text);
    const grade = body ? gradeMeal(job.meal, body) : { outcome: 'error', issues: [{ code: 'HTTP', detail: error ?? `status ${status}` }], items: [] };
    const record = {
      user: job.user.id,
      who: job.user.who,
      meal: job.index,
      text: job.meal.text,
      outcome: grade.outcome,
      issues: grade.issues,
      ms: Date.now() - started - rateLimitedMs,
      rateLimitedMs,
      reply: body?.assistant_reply?.slice(0, 160) ?? null,
      items: grade.items.map((item) => ({
        name: item.food_name,
        qty: item.quantity,
        unit: item.unit,
        kcal: Math.round(Number(item.calories)),
        label: item.confidence_label,
        review: item.review_status ?? null,
        source: item.source_type,
        provider: item.provider_used ?? null,
      })),
    };
    results.push(record);
    process.stdout.write(`SIMREPORT ${JSON.stringify(record)}\n`);
  }
}
await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));

const count = (outcome) => results.filter((result) => result.outcome === outcome).length;
const codes = {};
for (const result of results) for (const issue of result.issues) codes[issue.code] = (codes[issue.code] ?? 0) + 1;
const summary = {
  meals: results.length,
  users: new Set(results.map((result) => result.user)).size,
  right_confident: count('right_confident'),
  right_labeled_estimate: count('right_labeled_estimate'),
  right_with_review: count('right_with_review'),
  clarified_ok: count('clarified_ok'),
  asked: count('asked'),
  wrong: count('wrong'),
  // The worst outcome: a wrong food or portion shown as Verified or Matched. Target 0.
  wrong_while_trusted: results.filter((result) => result.issues.some((issue) => ['PORTION_CONFIDENT', 'EXTRA_CONFIDENT'].includes(issue.code))).length,
  error: count('error'),
  issue_codes: codes,
};
process.stdout.write(`SIMSUMMARY ${JSON.stringify(summary)}\n`);

if (process.env.GITHUB_STEP_SUMMARY) {
  const { appendFileSync } = await import('node:fs');
  const lines = ['## Simulated users', '', '```json', JSON.stringify(summary, null, 2), '```', '', '| user | meal | outcome | issues |', '| --- | --- | --- | --- |'];
  for (const result of results.filter((r) => r.outcome !== 'right_confident')) {
    lines.push(`| ${result.user} | ${result.text.replace(/\|/g, '/')} | ${result.outcome} | ${result.issues.map((i) => `${i.code}: ${i.detail}`).join('; ').replace(/\|/g, '/')} |`);
  }
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
}
const maxTrustedWrong = Number(process.env.SIM_MAX_TRUSTED_WRONG ?? 0);
if (summary.wrong_while_trusted > maxTrustedWrong) {
  process.stdout.write(`SIMFAILED ${summary.wrong_while_trusted} meals wrong while labeled Verified or Matched\n`);
  process.exitCode = 1;
}
