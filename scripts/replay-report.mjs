// Prints a replay sweep's spend and fails when any OpenAI call was blocked by the live budget.
// A blocked call means the app answered without AI for that request, so the sweep's grades are not real.
// Usage: node scripts/replay-report.mjs .replay-store/stats.json
import { chatMetrics } from './chat-metrics.mjs';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';

const file = process.argv[2] ?? '.replay-store/stats.json';
if (!existsSync(file)) {
  console.log(`No replay stats at ${file}; the app never started.`);
  process.exit(1);
}
const s = JSON.parse(readFileSync(file, 'utf8'));
const artifact = process.argv[3] ?? process.env.CHAT1K_OUT ?? 'chat-1000-replay.jsonl';
const metrics = existsSync(artifact)
  ? chatMetrics(readFileSync(artifact, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)))
  : null;
const lines = [
  '### Replay',
  `- Mode: ${s.mode}, store had ${s.storeEntriesAtStart} answers at start`,
  `- Replayed (free): ${s.hits}`,
  `- Live free-provider calls (USDA, FatSecret, Open Food Facts...): ${s.freeLiveCalls}`,
  `- Live OpenAI calls: ${s.openaiLiveCalls}, about $${Number(s.openaiLiveUsd).toFixed(2)} of a $${s.maxLiveUsd} budget`,
  `- Blocked OpenAI calls: ${s.openaiBlocked}`,
];
if (s.openaiBlocked > 0) {
  lines.push(
    '',
    `**${s.openaiBlocked} OpenAI calls were not in the store and the budget was used up, so this run's grades are not valid.**`,
    'Rerun with a live budget (a full chat1000 recording is about $2-3) to record them. First blocked requests:',
    ...s.blockedSamples.map((x) => `  - ${x}`),
  );
}
console.log(lines.join('\n'));
console.log(`REPLAYSTATS ${JSON.stringify({ metrics, hits: s.hits, freeLive: s.freeLiveCalls, openaiLive: s.openaiLiveCalls, usd: s.openaiLiveUsd, blocked: s.openaiBlocked })}`);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`);
process.exit(s.openaiBlocked > 0 ? 1 : 0);
