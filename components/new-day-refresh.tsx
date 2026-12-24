'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

import { calendarDayInTimeZone } from '@/lib/calendar-day';

/** Redraws a tab left open past midnight, so Today and History don't keep showing yesterday. */
export function NewDayRefresh() {
  const router = useRouter();

  useEffect(() => {
    const today = () => calendarDayInTimeZone(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone);
    let shownDay = today();
    const refreshOnNewDay = () => {
      if (document.visibilityState !== 'visible' || today() === shownDay) return;
      shownDay = today();
      router.refresh();
    };
    document.addEventListener('visibilitychange', refreshOnNewDay);
    window.addEventListener('focus', refreshOnNewDay);
    const timer = window.setInterval(refreshOnNewDay, 60_000);
    return () => {
      document.removeEventListener('visibilitychange', refreshOnNewDay);
      window.removeEventListener('focus', refreshOnNewDay);
      window.clearInterval(timer);
    };
  }, [router]);

  return null;
}
