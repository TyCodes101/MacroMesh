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

/** A calendar day as "Wed, Aug 20". */
export function formatShortDay(day: string) {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** A saved meal's clock time for the person. The locale and zone are fixed so the server and browser print the same text. */
export function formatMealTime(timestamp: string, timeZone: string | null) {
  return new Date(timestamp)
    .toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: timeZone ?? 'UTC' })
    .replace(/\u202f/g, ' ');
}
