// Fires N concurrent meal messages from N distinct guests on distinct IPs at a LOCAL server started with
// scripts/load/openai-overloaded-mock.mjs, so no OpenAI money is spent. See docs/backend/LOAD_TEST.md.
const base = (process.env.LOAD_BASE_URL ?? 'http://127.0.0.1:3457').replace(/\/$/, '');
if (!['127.0.0.1', 'localhost', '::1'].includes(new URL(base).hostname)) {
  console.error('Refusing to send AI load anywhere but a local build.');
  process.exit(1);
}
const n = Number(process.env.N ?? 200);
const meals = ['2 eggs and toast', 'chipotle chicken bowl with rice and beans', 'a banana', 'large coffee with oat milk', 'turkey sandwich and chips', '3 slices pepperoni pizza'];
const state = { currentMealItems: [], pendingMeal: null, pendingClarification: null, lastAssistantQuestion: null, userCorrections: [], saved: false, mealType: 'lunch', userName: null, currentMealText: null, confidenceScore: 0.8 };
const uuid = (i) => `${String(i).padStart(8, '0')}-aaaa-4aaa-aaaa-${String(i).padStart(12, '0')}`;
const t0 = Date.now();
const results = await Promise.all(Array.from({ length: n }, async (_, i) => {
  const start = Date.now();
  try {
    const r = await fetch(base + '/api/meal-assistant', { method: 'POST', headers: { 'content-type': 'application/json', cookie: `cc_guest_session=${uuid(i + 1)}`, 'x-forwarded-for': `10.9.${(i >> 8) & 255}.${i & 255}` }, body: JSON.stringify({ message: meals[i % meals.length], state, context: {} }) });
    const body = await r.json().catch(() => ({}));
    return { status: r.status, ms: Date.now() - start, items: body?.next_state?.currentMealItems?.length ?? body?.items?.length ?? 0, trusted: JSON.stringify(body).match(/"(?:confidence_label|trustLabel)":"(Verified|Matched)"/g)?.length ?? 0, code: body.code ?? null, reply: (body.assistant_reply ?? body.error ?? '').slice(0, 90) };
  } catch (e) { return { status: 'ERR', ms: Date.now() - start, reply: String(e).slice(0, 80) }; }
}));
const ms = results.map((r) => r.ms).sort((a, b) => a - b);
const pick = (p) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))];
const by = {}; for (const r of results) by[r.status] = (by[r.status] ?? 0) + 1;
const replies = {}; for (const r of results) replies[r.reply] = (replies[r.reply] ?? 0) + 1;
console.log(JSON.stringify({ n, wallMs: Date.now() - t0, status: by, p50: pick(0.5), p95: pick(0.95), max: ms.at(-1), trustedItems: results.reduce((s, r) => s + (r.trusted || 0), 0) }));
console.log(Object.entries(replies).sort((a, b) => b[1] - a[1]).slice(0, 6));
