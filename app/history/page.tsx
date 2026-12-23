import type { Metadata } from 'next';

import { HistoryClient } from '@/components/history-client';
import { getMealHistory } from '@/lib/history';
import { getCurrentUserWithProfile } from '@/lib/current-user';
import { calendarDayInTimeZone, getRequestTimeZone } from '@/lib/request-day';
import { getFavoriteMeals } from '@/lib/reusable-meals';
import { startTiming } from '@/lib/observability/timing';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'History, MacroMesh' };

type HistoryPageProps = {
  searchParams?: Promise<{
    updated?: string | string[];
    day?: string | string[];
  }>;
};

function pickFirst(value?: string | string[]) {
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }

  return value ?? null;
}

export default async function HistoryPage({ searchParams }: HistoryPageProps) {
  const params = searchParams ? await searchParams : undefined;
  const updated = pickFirst(params?.updated);
  const day = pickFirst(params?.day);
  const timing = startTiming('/history');
  const [history, favorites, timeZone, user] = await timing.data(() => Promise.all([getMealHistory(), getFavoriteMeals(), getRequestTimeZone(), getCurrentUserWithProfile()]))
    .finally(() => timing.finish());
  return (
    <HistoryClient
      initialHistory={history}
      initialFavorites={favorites}
      timeZone={timeZone}
      today={calendarDayInTimeZone(new Date(), timeZone)}
      calorieGoal={user?.profile?.dailyCalorieGoal ?? null}
      updatedMealId={updated}
      initialDay={day && /^\d{4}-\d{2}-\d{2}$/.test(day) && !Number.isNaN(Date.parse(day)) ? day : null}
    />
  );
}
