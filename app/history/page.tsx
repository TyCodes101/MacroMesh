import type { Metadata } from 'next';

import { HistoryClient } from '@/components/history-client';
import { getMealHistory } from '@/lib/history';
import { getCurrentUserWithProfile } from '@/lib/current-user';
import { isValidLogDateInput } from '@/lib/date';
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
  const dayParam = pickFirst(params?.day);
  const day = dayParam && /^\d{4}-\d{2}-\d{2}$/.test(dayParam) && isValidLogDateInput(dayParam) ? dayParam : null;
  const timing = startTiming('/history');
  const [history, favorites, timeZone, user] = await timing.data(() => Promise.all([getMealHistory(day), getFavoriteMeals(), getRequestTimeZone(), getCurrentUserWithProfile()]))
    .finally(() => timing.finish());
  const today = calendarDayInTimeZone(new Date(), timeZone);
  return (
    <HistoryClient
      // A new day, or older days loaded from the server, starts the screen over with them.
      key={`${today} ${history.start}`}
      initialHistory={history.days}
      olderDay={history.olderDay}
      initialFavorites={favorites}
      timeZone={timeZone}
      today={today}
      calorieGoal={user?.profile?.dailyCalorieGoal ?? null}
      updatedMealId={updated}
      initialDay={day}
    />
  );
}
