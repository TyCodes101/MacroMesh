import { cookies, headers } from 'next/headers';

import { timeZoneCookieName } from '@/lib/time-zone-cookie-name';

export const timeZoneHeaderName = 'x-calorie-compass-timezone';
export { timeZoneCookieName };

/** Returns the IANA time zone if the runtime recognizes it, otherwise null. */
export function normalizeTimeZone(value: string | null | undefined) {
  const timeZone = value?.trim();
  if (!timeZone || timeZone.length > 64) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return timeZone;
  } catch {
    return null;
  }
}

/** The calendar day (`YYYY-MM-DD`) that `now` falls on in `timeZone`, or the UTC day without one. */
export function calendarDayInTimeZone(now: Date, timeZone: string | null) {
  if (!timeZone) return now.toISOString().slice(0, 10);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** The caller's IANA time zone: the iOS header first, then the web cookie, otherwise null (UTC). */
export async function getRequestTimeZone() {
  try {
    const fromHeader = normalizeTimeZone((await headers()).get(timeZoneHeaderName));
    if (fromHeader) return fromHeader;
    return normalizeTimeZone((await cookies()).get(timeZoneCookieName)?.value);
  } catch {
    return null;
  }
}

/**
 * Today's calendar day for the caller. Meals are filed by day at midnight UTC, so the day has to come from the
 * user's clock: with the UTC day, an evening meal in the Americas lands on tomorrow and "today" resets at 7 or 8 PM.
 */
export async function getRequestToday(now: Date = new Date()) {
  return calendarDayInTimeZone(now, await getRequestTimeZone());
}
