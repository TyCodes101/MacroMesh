import { it, expect } from 'vitest';
import { chatMetrics } from '../scripts/chat-metrics.mjs';
import { replayUsage, countReplayUsage } from '@/lib/testing/replay-usage';
import { estimateCostUsd } from '@/lib/observability/openai-usage';

it('separates straight logs, repeated questions and legitimate questions', () => {
  const q = { kind: 'vague', asked: true, question: 'Which size?' };
  const result = chatMetrics([
    { category: 'food', turns: [{ ...q, kind: 'log' }] },
    { category: 'answer', turns: [q, { ...q, answered: true }] },
    { category: 'legitimate', turns: [q] },
  ]);
  expect(result.needless_ask).toBe(2);
  expect(result.categories.legitimate.needless_ask).toBe(0);
  expect(result.cost_per_saved_meal).toBeNull();
});

it('uses recorded pricing only for conversations ending in a save', () => {
  const usage = { inputTokens: 0, outputTokens: 0, usd: 0, complete: true };
  const model = 'gpt-4o-mini';
  replayUsage.run(usage, () => countReplayUsage(JSON.stringify({ model, usage: { input_tokens: 60, output_tokens: 12 } })));
  const result = chatMetrics([
    { category: 'food', turns: [{ usage }, { saved: true, usage }] },
    { category: 'food', turns: [{ usage }] },
  ]);
  expect(result.cost_per_saved_meal).toEqual({
    inputTokens: 120, outputTokens: 24,
    usd: estimateCostUsd({ model, inputTokens: 120, outputTokens: 24, cachedInputTokens: 0 }),
  });
});
