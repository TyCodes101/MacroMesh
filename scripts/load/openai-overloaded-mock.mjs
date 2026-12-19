// Test-only preload: NODE_OPTIONS="--import ./scripts/load/openai-overloaded-mock.mjs" npx next start -p 3457
// Every api.openai.com call waits MOCK_OPENAI_MS (default 1.5 s), then answers 429 like a rate-limited account.
// Nutrition providers answer 503. Nothing leaves the machine and nothing is spent.
if (process.env.VERCEL || process.env.VERCEL_ENV) throw new Error('openai-overloaded-mock is for local load tests only');
const real = globalThis.fetch;
let calls = 0;
globalThis.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (url.includes('api.openai.com')) {
    calls++;
    if (calls % 200 === 0) console.log(JSON.stringify({ event: 'mock.openai.calls', calls }));
    await new Promise((r) => setTimeout(r, Number(process.env.MOCK_OPENAI_MS ?? 1500)));
    return new Response(JSON.stringify({ error: { message: 'Rate limit reached', type: 'requests', code: 'rate_limit_exceeded' } }), { status: 429, headers: { 'content-type': 'application/json', 'retry-after': '20' } });
  }
  if (url.includes('api.nal.usda.gov') || url.includes('openfoodfacts') || url.includes('fatsecret') || url.includes('upcdatabase') || url.includes('calorieapi')) {
    return new Response('{}', { status: 503, headers: { 'content-type': 'application/json' } });
  }
  return real(input, init);
};
