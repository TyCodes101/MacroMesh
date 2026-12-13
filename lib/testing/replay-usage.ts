import { AsyncLocalStorage } from 'node:async_hooks';
import { estimateCostUsd, readUsage } from '@/lib/observability/openai-usage';

type Usage = { inputTokens: number; outputTokens: number; usd: number; complete: boolean };
// Instrumentation and the route can be bundled separately in Next.
const shared = globalThis as typeof globalThis & { mmReplayUsage?: AsyncLocalStorage<Usage> };
export const replayUsage = shared.mmReplayUsage ??= new AsyncLocalStorage<Usage>();

export function countReplayUsage(body: string) {
  const totals = replayUsage.getStore();
  if (!totals) return;
  try {
    const usage = readUsage(JSON.parse(body));
    if (!usage) { totals.complete = false; return; }
    totals.inputTokens += usage.inputTokens;
    totals.outputTokens += usage.outputTokens;
    totals.usd += estimateCostUsd(usage);
  } catch {
    totals.complete = false;
  }
}
