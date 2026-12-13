export const limits = {
  guestHour: 10,
  guestDay: 30,
  aiUserMinute: 20,
  aiUserDay: 300,
  aiIpMinute: 60,
  aiIpDay: 900,
  aiGlobalDay: 10_000,
  lookupUserMinute: 120,
  lookupIpMinute: 240,
  writeUserMinute: 60,
  writeIpMinute: 120,
  diagnosticsIpMinute: 6,
  // Menu photos cost several times a text meal, so they get their own, tighter caps.
  menuScanUserHour: 10,
  menuScanUserDay: 25,
  menuScanIpDay: 60,
  menuScanBudgetCost: 5,
  mealText: 1_000,
  assistantBody: 64 * 1024,
  historyMessages: 12,
  /** Saved meals, favorites, profile, weights and custom foods. A 100-item meal with full source metadata is ~60 KB. */
  writeBody: 128 * 1024,
  /** Apple identity token + authorization code + name fields. */
  authBody: 16 * 1024,
  /** Most items one saved meal or favorite can hold. */
  mealItems: 100,
} as const;

export function globalAiLimit() {
  const value = Number(process.env.AI_DAILY_REQUEST_BUDGET);
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, 1_000_000) : limits.aiGlobalDay;
}

export function redisSettings() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  try {
    const endpoint = new URL(url);
    return endpoint.protocol === 'https:' && !endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash
      ? { url: endpoint.origin, token }
      : null;
  } catch {
    return null;
  }
}
