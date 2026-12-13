import { describe, expect, it, vi } from 'vitest';

import { calendarDayInTimeZone, normalizeTimeZone } from '@/lib/request-day';

describe('request day', () => {
  // 8:30 PM Eastern on Dec 2 is already Dec 3 in UTC.
  const eveningInNewYork = new Date('2026-12-03T01:30:00.000Z');

  it('files an evening meal in the Americas under the local day, not the UTC day', () => {
    expect(calendarDayInTimeZone(eveningInNewYork, 'America/New_York')).toBe('2026-12-02');
    expect(calendarDayInTimeZone(eveningInNewYork, 'America/Los_Angeles')).toBe('2026-12-02');
  });

  it('moves ahead for zones east of UTC', () => {
    expect(calendarDayInTimeZone(new Date('2026-12-02T23:00:00.000Z'), 'Asia/Tokyo')).toBe('2026-12-03');
  });

  it('falls back to the UTC day without a usable time zone', () => {
    expect(calendarDayInTimeZone(eveningInNewYork, null)).toBe('2026-12-03');
    expect(normalizeTimeZone('Not/AZone')).toBeNull();
    expect(normalizeTimeZone('')).toBeNull();
    expect(normalizeTimeZone(' America/Chicago ')).toBe('America/Chicago');
  });
});

describe('request time zone', () => {
  it('uses the iOS header first, then the web cookie, then UTC', async () => {
    vi.resetModules();
    const state: { header: string | null; cookie: string | undefined } = { header: null, cookie: undefined };
    vi.doMock('next/headers', () => ({
      headers: async () => new Headers(state.header ? { 'x-calorie-compass-timezone': state.header } : {}),
      cookies: async () => ({ get: (name: string) => (name === 'mm_tz' && state.cookie ? { name, value: state.cookie } : undefined) }),
    }));
    const { getRequestTimeZone, getRequestToday } = await import('@/lib/request-day');
    const eveningInNewYork = new Date('2026-12-03T01:30:00.000Z');

    expect(await getRequestTimeZone()).toBeNull();
    expect(await getRequestToday(eveningInNewYork)).toBe('2026-12-03');

    state.cookie = 'America/New_York';
    expect(await getRequestTimeZone()).toBe('America/New_York');
    expect(await getRequestToday(eveningInNewYork)).toBe('2026-12-02');

    state.header = 'Asia/Tokyo';
    expect(await getRequestTimeZone()).toBe('Asia/Tokyo');

    state.header = null;
    state.cookie = 'Not/AZone';
    expect(await getRequestTimeZone()).toBeNull();
    vi.doUnmock('next/headers');
  });
});
