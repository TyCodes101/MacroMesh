'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

import { timeZoneCookieName } from '@/lib/time-zone-cookie-name';

/**
 * Tells the server the browser's time zone, so "today" and new meals use the person's calendar day instead of
 * the UTC day. iOS sends a header instead. On the first visit, or after the zone changes, refresh once so the
 * page that was rendered with the old zone is redrawn.
 */
export function TimeZoneCookie() {
  const router = useRouter();

  useEffect(() => {
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!timeZone) return;
    const current = document.cookie.split('; ').find((entry) => entry.startsWith(`${timeZoneCookieName}=`))?.slice(timeZoneCookieName.length + 1);
    if (current && decodeURIComponent(current) === timeZone) return;
    document.cookie = `${timeZoneCookieName}=${encodeURIComponent(timeZone)}; path=/; max-age=31536000; samesite=lax`;
    router.refresh();
  }, [router]);

  return null;
}
