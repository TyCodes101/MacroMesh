'use client';

import { ReportFood } from './report-food';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';

import { ArrivalToast } from '@/components/arrival-toast';
import { FoodIcon } from '@/components/food-icon';
import { HistoryWeek, buildHistoryWeek, shiftDay } from '@/components/history-week';
import { MealRow } from '@/components/meal-row';
import { Notice } from '@/components/notice';
import type { MealHistoryGroup } from '@/lib/history';
import type { FavoriteMealSummary } from '@/lib/reusable-meals';
import { AppModal } from '@/components/app-modal';
import { countLabel } from '@/lib/food-amount';
import { useOnlineStatus } from '@/lib/use-online-status';

type NoticeState = {
  tone: 'success' | 'error';
  text: string;
};

type ConfirmState =
  | {
      kind: 'meal';
      id: string;
      title: string;
    }
  | {
      kind: 'favorite';
      id: string;
      title: string;
    }
  | null;

function flattenMealCount(history: MealHistoryGroup[]) {
  return history.reduce((count, group) => count + group.meals.length, 0);
}

function removeMealFromHistory(history: MealHistoryGroup[], mealId: string) {
  return history
    .map((group) => ({
      ...group,
      meals: group.meals.filter((meal) => meal.id !== mealId),
    }))
    .filter((group) => group.meals.length > 0);
}

function ConfirmDialog({
  state,
  loading,
  onCancel,
  onConfirm,
}: {
  state: ConfirmState;
  loading: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  if (!state) {
    return null;
  }

  const isMeal = state.kind === 'meal';

  return (
    <AppModal
      open
      title={isMeal ? 'Delete this meal?' : 'Remove this favorite?'}
      description={
        isMeal
          ? `“${state.title}” will be removed from your history, and that day’s totals will update.`
          : `“${state.title}” will be removed from your favorites. Meals you already logged stay in history.`
      }
      onClose={() => {
        if (!loading) onCancel();
      }}
      footer={
        <>
          <button type="button" onClick={onCancel} disabled={loading} className="app-button-secondary px-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60">
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={loading} className="min-h-11 rounded-2xl bg-rose-600 px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60">
            {loading ? (isMeal ? 'Deleting…' : 'Removing…') : isMeal ? 'Delete meal' : 'Remove favorite'}
          </button>
        </>
      }
    />
  );
}

export function HistoryClient({
  initialHistory,
  initialFavorites,
  timeZone = null,
  today,
  calorieGoal = null,
  updatedMealId = null,
}: {
  initialHistory: MealHistoryGroup[];
  initialFavorites: FavoriteMealSummary[];
  timeZone?: string | null;
  /** The person's calendar day. Without it, History opens on the newest day with a meal. */
  today?: string;
  calorieGoal?: number | null;
  /** A meal that was just edited. History opens on its day. */
  updatedMealId?: string | null;
}) {
  const router = useRouter();
  const [history, setHistory] = useState(initialHistory);
  const [favorites, setFavorites] = useState(initialFavorites);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const isOnline = useOnlineStatus();
  const [newestDay] = useState(() => today ?? initialHistory[0]?.date ?? new Date().toISOString().slice(0, 10));
  const [updatedDay] = useState(() => initialHistory.find((group) => group.meals.some((meal) => meal.id === updatedMealId))?.date ?? newestDay);
  const [lastDay, setLastDay] = useState(() => {
    let day = newestDay;
    while (shiftDay(day, -6) > updatedDay) day = shiftDay(day, -7);
    return day;
  });
  const [selectedDay, setSelectedDay] = useState(updatedDay);

  const totalMeals = useMemo(() => flattenMealCount(history), [history]);
  const hasHistory = totalMeals > 0;
  const week = buildHistoryWeek(history, lastDay);
  const oldestDay = history.at(-1)?.date;
  const selectedMeals = history.find((group) => group.date === selectedDay)?.meals ?? [];
  const selectedCalories = Math.round(selectedMeals.reduce((sum, meal) => sum + meal.totalCalories, 0));

  function showWeek(nextLastDay: string) {
    setLastDay(nextLastDay);
    const logged = buildHistoryWeek(history, nextLastDay).filter((day) => day.mealCount > 0);
    setSelectedDay(nextLastDay === newestDay ? nextLastDay : (logged.at(-1)?.date ?? nextLastDay));
  }

  async function handleConfirm() {
    if (!confirmState || actionLoading) {
      return;
    }

    if (!isOnline) {
      setNotice({ tone: 'error', text: 'You appear to be offline. Reconnect to delete or remove items.' });
      return;
    }

    setActionLoading(true);

    try {
      if (confirmState.kind === 'meal') {
        const response = await fetch(`/api/meals/${confirmState.id}`, { method: 'DELETE' });
        const data = await response.json().catch(() => null);

        if (!response.ok) {
          throw new Error(data?.error ?? 'We couldn’t delete that meal right now. Please try again.');
        }

        setHistory((current) => removeMealFromHistory(current, confirmState.id));
        setNotice({ tone: 'success', text: 'Meal deleted. Your saved history is up to date.' });
      } else {
        const response = await fetch(`/api/reusable-meals/${confirmState.id}`, { method: 'DELETE' });
        const data = await response.json().catch(() => null);

        if (!response.ok) {
          throw new Error(data?.error ?? 'We couldn’t remove that favorite right now. Please try again.');
        }

        setFavorites((current) => current.filter((favorite) => favorite.id !== confirmState.id));
        setNotice({ tone: 'success', text: 'Favorite removed.' });
      }

      setConfirmState(null);
      router.refresh();
    } catch (error) {
      setNotice({
        tone: 'error',
        text: error instanceof Error ? error.message : 'Something went wrong. Please try again.',
      });
    } finally {
      setActionLoading(false);
    }
  }

  return (
    <>
      <div className="app-page app-screen flex min-w-0 flex-col gap-5 py-6">
        {!isOnline ? (
          <Notice tone="warning">
            <span className="font-semibold">You are offline right now.</span> History is still visible, but edit, delete, and favorite changes need a connection.
          </Notice>
        ) : null}
        {notice ? <Notice tone={notice.tone === 'success' ? 'info' : 'error'}>{notice.text}</Notice> : null}

        {updatedMealId ? <ArrivalToast>Changes saved</ArrivalToast> : null}

        <h1 className={hasHistory ? 'sr-only' : 'mm-title'}>History</h1>

        {hasHistory ? (
          <>
            <HistoryWeek
              days={week}
              goal={calorieGoal}
              selectedDay={selectedDay}
              onSelectDay={setSelectedDay}
              onEarlier={oldestDay && oldestDay < week[0].date ? () => showWeek(shiftDay(lastDay, -7)) : undefined}
              onLater={lastDay < newestDay ? () => showWeek(shiftDay(lastDay, 7)) : undefined}
            />

            <section aria-labelledby="history-day-heading">
              <div className="flex items-baseline justify-between gap-3">
                <h2 id="history-day-heading" className="mm-headline">
                  {new Date(`${selectedDay}T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', weekday: 'long', timeZone: 'UTC' })}
                </h2>
                {selectedMeals.length ? <p className="mm-numeric shrink-0 text-[0.9375rem] mm-secondary">{selectedCalories.toLocaleString('en-US')} eaten</p> : null}
              </div>
              {selectedMeals.length ? (
                <ul className="mt-2">
                  {selectedMeals.map((meal) => (
                    <li key={meal.id}>
                      <MealRow
                        id={meal.id}
                        title={meal.title}
                        mealType={meal.mealType}
                        time={meal.time}
                        timeZone={timeZone}
                        calories={meal.totalCalories}
                        protein={meal.totalProtein}
                        carbs={meal.totalCarbs}
                        fat={meal.totalFat}
                        trustedCount={meal.trustedCount}
                        estimatedCount={meal.estimatedCount}
                        isNew={meal.id === updatedMealId}
                        action={
                          <button
                            type="button"
                            disabled={!isOnline}
                            onClick={() => setConfirmState({ kind: 'meal', id: meal.id, title: meal.title })}
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-2xl px-3 text-sm font-medium text-rose-700 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                            Delete
                          </button>
                        }
                      >
                        {meal.reportFoods?.length ? <ReportFood mealId={meal.id} foods={meal.reportFoods} /> : null}
                      </MealRow>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 mm-secondary">Nothing logged this day.</p>
              )}
            </section>
          </>
        ) : (
          <section>
            <p className="leading-6 mm-secondary">Meals you save show up here, day by day.</p>
            <Link href="/logger" className="app-button-primary mt-4 inline-flex items-center px-5 font-semibold">
              Log a meal
            </Link>
          </section>
        )}

        {favorites.length || hasHistory ? (
          <section className="app-section" aria-labelledby="history-favorites-heading">
            <h2 id="history-favorites-heading" className="mm-headline">Favorites</h2>
            {favorites.length ? (
              <ul className="mt-2">
                {favorites.map((favorite) => (
                  <li key={favorite.id} className="flex min-w-0 flex-wrap items-center gap-x-3.5 gap-y-1 py-2">
                    <FoodIcon name={favorite.title} />
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="truncate font-medium text-slate-950">{favorite.title}</p>
                      <p className="mm-numeric text-sm mm-secondary">
                        {favorite.totalCalories} calories, {countLabel(favorite.itemCount, 'food')}
                      </p>
                    </div>
                    <div className="flex shrink-0">
                      <Link href={`/logger?favorite=${favorite.id}`} className="mm-link px-3 text-sm" aria-label={`Log ${favorite.title}`}>
                        Log
                      </Link>
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => setConfirmState({ kind: 'favorite', id: favorite.id, title: favorite.title })}
                        className="-mr-3 grid h-11 w-11 place-items-center rounded-full mm-secondary hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
                        aria-label={`Remove ${favorite.title}`}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 leading-6 mm-secondary">While you check a meal, choose More, then Save as favorite. It shows up here to log again.</p>
            )}
          </section>
        ) : null}
      </div>

      <ConfirmDialog state={confirmState} loading={actionLoading} onCancel={() => setConfirmState(null)} onConfirm={handleConfirm} />
    </>
  );
}
