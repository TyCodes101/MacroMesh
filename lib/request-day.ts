import { cookies, headers } from 'next/headers';

import { calendarDayInTimeZone } from '@/lib/calendar-day';
import { timeZoneCookieName } from '@/lib/time-zone-cookie-name';

export const timeZoneHeaderName = 'x-calorie-compass-timezone';
export { calendarDayInTimeZone, timeZoneCookieName };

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
