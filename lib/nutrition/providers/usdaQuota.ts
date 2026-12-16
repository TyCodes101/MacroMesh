import { log } from '@/lib/observability/log';

/**
 * USDA FoodData Central allows 1,000 requests an hour per key and blocks the key for an hour once it
 * is over. During that hour every call fails, so keep asking only once in a while instead of paying a
 * round trip on every lookup, and say so in the logs (Sentry) so a busy day doesn't degrade quietly.
 */
const PAUSE_MS = 5 * 60_000;
const LOW_REMAINING = 100;
const LOW_LOG_EVERY_MS = 10 * 60_000;

let pausedUntil = 0;
let lastLowLog = Number.NEGATIVE_INFINITY;

export function usdaPaused(now = Date.now()) {
  return now < pausedUntil;
}

export function noteUsdaResponse(response: Pick<Response, 'status' | 'headers'>, now = Date.now()) {
  const remaining = Number(response.headers?.get?.('x-ratelimit-remaining') ?? NaN);
  // api.data.gov answers 429 OVER_RATE_LIMIT; a remaining count of 0 means the next call will be refused.
  if (response.status === 429 || remaining === 0) {
    if (!usdaPaused(now)) log.error('usda.rate_limited', { route: 'usda', status: response.status, pauseSeconds: PAUSE_MS / 1000 });
    pausedUntil = now + PAUSE_MS;
    return;
  }
  if (Number.isFinite(remaining) && remaining < LOW_REMAINING && now - lastLowLog > LOW_LOG_EVERY_MS) {
    lastLowLog = now;
    log.warn('usda.quota_low', { route: 'usda', remaining });
  }
}

export function resetUsdaQuotaForTests() {
  pausedUntil = 0;
  lastLowLog = Number.NEGATIVE_INFINITY;
}
