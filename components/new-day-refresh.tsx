'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

import { calendarDayInTimeZone } from '@/lib/calendar-day';
import { timeZoneCookieName } from '@/lib/time-zone-cookie-name';

/** Writes the browser's time zone for the server. True when the cookie was missing or held another zone. */
function saveTimeZone(timeZone: string) {
  const entry = `${timeZoneCookieName}=${encodeURIComponent(timeZone)}`;
  if (document.cookie.split('; ').includes(entry)) return false;
  document.cookie = `${entry}; path=/; max-age=31536000; samesite=lax`;
  return true;
}

/**
 * Keeps the server on the person's calendar day. A page load can't send a header the way the iPhone app does, so
 * the time zone travels in a cookie. It is checked again whenever the tab comes back and once a minute, because a
 * laptop can land in another country, pass midnight, or lose the cookie (Safari keeps it a week) with the tab open.
 */
export function NewDayRefresh() {
  const router = useRouter();

  useEffect(() => {
    const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
    const dayAndZone = () => `${calendarDayInTimeZone(new Date(), zone())} ${zone()}`;
    // The first page was drawn with the cookie it came with, so it is only wrong when that had to change.
    let shown = saveTimeZone(zone()) ? null : dayAndZone();
    const check = () => {
      saveTimeZone(zone());
      const now = dayAndZone();
      if (document.visibilityState !== 'visible' || now === shown) return;
      shown = now;
      router.refresh();
    };
    check();
    document.addEventListener('visibilitychange', check);
    window.addEventListener('focus', check);
    const timer = window.setInterval(check, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', check);
      window.removeEventListener('focus', check);
      window.clearInterval(timer);
    };
  }, [router]);

  return null;
}
