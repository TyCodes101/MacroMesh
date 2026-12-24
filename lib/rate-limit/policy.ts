import { checkLimit, day, fixedWindow, hour, memoryStore, minute, type CounterStore } from './core';
import { globalAiLimit, limits } from './config';
import { clientIp, rateIdentity } from './identity';
import { isReplayActive } from '@/lib/testing/replay-env';
import { isDailySpendCapped } from '@/lib/observability/openai-usage';
import { log } from '@/lib/observability/log';

export const AI_BUSY = 'AI logging is busy right now. You can still search, scan, or enter a food manually.';
export type Policy = 'ai' | 'lookup' | 'write' | 'guest' | 'diagnostics' | 'events' | 'menu';
export const MENU_SCAN_LIMITED = "You've scanned a lot of menus today. Try again later, or log the dish with search.";
/** Counter key, window length, limit, whether a store error refuses the request, and what one request costs. */
type Rule = [key: string, duration: number, limit: number, failClosed?: boolean, cost?: number];
const burst = memoryStore();
const previews = memoryStore();
const development = memoryStore();

let budgetLoggedAt = Number.NEGATIVE_INFINITY;
/** Once the app-wide daily AI budget is spent, every user sees AI_BUSY until midnight UTC. Tell Sentry, once an hour per instance. */
function noteBudgetExhausted(now: number) {
  if (now - budgetLoggedAt < hour) return;
  budgetLoggedAt = now;
  log.error('ai.daily_budget_exhausted', { route: 'rate-limit', budget: globalAiLimit() });
}

export function limitedResponse(retryAfterSeconds: number, error = 'Too many requests. Try again in a moment.') {
  return Response.json({ error, retryAfterSeconds }, {
    status: 429,
    headers: { 'Retry-After': String(retryAfterSeconds), 'Cache-Control': 'no-store' },
  });
}

export async function limitRequest(
  headers: Headers,
  policy: Policy,
  userId?: string | null,
  options: { store?: CounterStore; now?: number; aiBudget?: number; budgetCost?: number } = {},
): Promise<Response | null> {
  // A local replay sweep (never on Vercel) sends thousands of requests from one IP with no real spend.
  if (!options.store && isReplayActive()) return null;
  const now = options.now ?? Date.now();
  const ip = rateIdentity(clientIp(headers));
  const user = userId ? rateIdentity(userId) : ip;
  // A request that takes far more than its share of the app-wide AI budget also counts more against the person's day,
  // or one address could use up everyone's budget in minutes. An ordinary request (cost 5 or less) counts once.
  const dayCost = Math.max(1, Math.ceil((options.budgetCost ?? 1) / 5));
  const rules: Array<Rule> = {
    ai: [
      ['ai:ip:' + ip, minute, limits.aiIpMinute],
      ['ai:user:' + user, minute, limits.aiUserMinute],
      ['ai:user:' + user, day, limits.aiUserDay, false, dayCost],
      ['ai:ip:' + ip, day, limits.aiIpDay, false, dayCost],
      ['ai:global', day, options.aiBudget ?? globalAiLimit(), true, options.budgetCost],
    ],
    guest: [['guest:' + ip, hour, limits.guestHour], ['guest:' + ip, day, limits.guestDay]],
    lookup: [['lookup:ip:' + ip, minute, limits.lookupIpMinute], ['lookup:user:' + user, minute, limits.lookupUserMinute]],
    write: [['write:ip:' + ip, minute, limits.writeIpMinute], ['write:user:' + user, minute, limits.writeUserMinute]],
    diagnostics: [['diagnostics:ip:' + ip, minute, limits.diagnosticsIpMinute]],
    menu: [
      ['menu:user:' + user, hour, limits.menuScanUserHour],
      ['menu:user:' + user, day, limits.menuScanUserDay],
      ['menu:ip:' + ip, day, limits.menuScanIpDay],
    ],
    events: [['events:ip:' + ip, minute, 120], ['events:install:' + user, minute, 12], ['events:install:' + user, day, 360]],
  }[policy] as Array<Rule>;
  const store = options.store ?? (process.env.VERCEL_ENV === 'preview' ? previews
    : process.env.NODE_ENV === 'test' || (!process.env.DATABASE_URL && process.env.VERCEL_ENV !== 'production') ? development
    : (await import('./store')).sharedCounterStore());
  if (policy === 'ai' || policy === 'menu') {
    // The hard spend cap. Fail open on a store error: the request budget below still fails closed.
    // Read the flag where instrumentation.ts records spend (database or Redis), even on previews whose
    // ordinary limits are kept in memory.
    const capStore = options.store
      ?? (process.env.NODE_ENV !== 'test' && (process.env.DATABASE_URL || process.env.UPSTASH_REDIS_REST_URL)
        ? (await import('./store')).sharedCounterStore()
        : store);
    const capped = await Promise.resolve(isDailySpendCapped(capStore, now)).catch(() => false);
    if (capped) {
      console.warn(JSON.stringify({ event: 'rate_limit.spend_capped', policy }));
      return limitedResponse(Math.max(1, Math.ceil((Math.floor(now / day) * day + day - now) / 1000)), policy === 'ai' ? AI_BUSY : MENU_SCAN_LIMITED);
    }
  }
  const burstWindow = fixedWindow('burst:' + policy + ':' + ip, minute, policy === 'guest' ? limits.guestHour : 2 * limits.lookupIpMinute, now);
  if (!options.store && !(await burst.consume(burstWindow))) {
    return limitedResponse(Math.ceil((burstWindow.start + minute - now) / 1000), policy === 'ai' ? AI_BUSY : policy === 'menu' ? MENU_SCAN_LIMITED : undefined);
  }
  async function decide([key, duration, count, failClosed, cost]: Rule) {
    const window = fixedWindow(key, duration, count, now, cost);
    const decision = await checkLimit(store, window, now, Boolean(failClosed));
    if (decision.unavailable) console.warn(JSON.stringify({ event: 'rate_limit.store_unavailable', policy, failClosed: Boolean(failClosed) }));
    return decision;
  }
  const [ordinary, budget] = policy === 'ai' ? [rules.slice(0, -1), rules.at(-1)] : [rules, undefined];
  const blocked = (await Promise.all(ordinary.map(decide))).find((decision) => !decision.allowed)
    ?? (budget ? await decide(budget).then((decision) => {
      if (!decision.allowed && !decision.unavailable) noteBudgetExhausted(now);
      return decision;
    }) : null);
  const message = policy === 'ai' ? AI_BUSY : policy === 'menu' ? MENU_SCAN_LIMITED : undefined;
  return blocked && !blocked.allowed ? limitedResponse(blocked.retryAfterSeconds, message) : null;
}
