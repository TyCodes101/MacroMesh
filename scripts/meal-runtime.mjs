// Pipe Vercel runtime logs and function-invocations for the same window into this process.
// No messages, user hashes or request IDs are persisted or included in the output.
import { createInterface } from 'node:readline';

const turns = new Map();
const saves = new Set();
const durations = [];
let summaries = 0;
let partial = false;
for await (const line of createInterface({ input: process.stdin })) {
  if (!line.trim()) continue;
  const { type, data, pagination, excludedIntervals } = JSON.parse(line);
  if (type === 'summary') {
    summaries++;
    if (pagination?.hasMore || excludedIntervals?.length) partial = true;
    continue;
  }
  if (!data?.requestId || data.requestMethod !== 'POST') continue;
  const { requestId, requestPath, httpStatus } = data;
  if (requestPath === '/api/meals' && httpStatus >= 200 && httpStatus < 300) saves.add(requestId);
  if (requestPath !== '/api/meal-assistant') continue;
  const turn = turns.get(requestId) ?? { calls: 0, usd: 0 };
  turns.set(requestId, turn);
  if (Number.isFinite(data.functionDurationMs)) durations.push(data.functionDurationMs);
  if (typeof data.message !== 'string') continue;
  let event;
  try { event = JSON.parse(data.message); } catch { continue; }
  if (event.event === 'openai.intent' && event.userHash) turn.user = event.userHash;
  if (event.event === 'openai.usage' && Number.isFinite(event.costUsd)) {
    turn.calls++;
    turn.usd += event.costUsd;
    if (!event.knownPrice) partial = true;
  }
}
if (summaries !== 2) throw new Error('Expected both runtime and invocation summaries');
const all = [...turns.values()];
const identified = all.filter(t => t.user);
const cost = list => list.reduce((sum, t) => sum + t.usd, 0);
const users = new Set(identified.map(t => t.user)).size;
const ratio = (n, d) => d ? Number((n / d).toFixed(6)) : null;
durations.sort((a, b) => a - b);
const percentile = p => durations[Math.ceil(durations.length * p) - 1] ?? null;
const calls = all.reduce((sum, t) => sum + t.calls, 0);
console.log(JSON.stringify({
  partial, assistantRequests: all.length, durationSamples: durations.length,
  functionP50Ms: percentile(.5), functionP95Ms: percentile(.95),
  openAIUsageEvents: calls, estimatedUsd: calls ? ratio(cost(all), 1) : null,
  successfulMealPosts: saves.size, usageEventsPerMealPost: ratio(calls, saves.size),
  identifiedTurns: identified.length, identifiedUsers: users,
  estimatedUsdPerIdentifiedUser: identified.some(t => t.calls) ? ratio(cost(identified), users) : null,
}));
