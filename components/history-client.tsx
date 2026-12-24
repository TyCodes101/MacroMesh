'use client';

import { ReportFood } from './report-food';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, useTransition } from 'react';
import { Trash2 } from 'lucide-react';

import { ArrivalToast } from '@/components/arrival-toast';
import { FoodIcon } from '@/components/food-icon';
import { HistoryWeek, buildHistoryWeek, shiftDay } from '@/components/history-week';
import { MealRow } from '@/components/meal-row';
import { Notice } from '@/components/notice';
import type { MealHistoryGroup } from '@/lib/history';
import type { FavoriteMealSummary } from '@/lib/reusable-meals';
import { AppModal } from '@/components/app-modal';
import { appFetch, connectionCopy } from '@/lib/client-request';
import { useOnlineStatus } from '@/lib/use-online-status';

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

const favoritesShown = 5;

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
  error,
  onCancel,
  onConfirm,
}: {
  state: ConfirmState;
  loading: boolean;
  /** Shown in the dialog, because the page behind it can't be seen. */
  error: string | null;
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
          ? `“${state.title}” will be deleted for good.`
          : `Meals you logged from “${state.title}” stay in History.`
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
    >
      {error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : null}
    </AppModal>
  );
}

export function HistoryClient({
  initialHistory,
  olderDay = null,
  initialFavorites,
  timeZone = null,
  today,
  calorieGoal = null,
  updatedMealId = null,
  initialDay = null,
}: {
  initialHistory: MealHistoryGroup[];
  /** The newest logged day before the ones loaded. Going back past them opens it. */
  olderDay?: string | null;
  initialFavorites: FavoriteMealSummary[];
  timeZone?: string | null;
  /** The person's calendar day. Without it, History opens on the newest day with a meal. */
  today?: string;
  calorieGoal?: number | null;
  /** A meal that was just edited. History opens on its day. */
  updatedMealId?: string | null;
  /** The day in the address. */
  initialDay?: string | null;
}) {
  const router = useRouter();
  const [history, setHistory] = useState(initialHistory);
  const [favorites, setFavorites] = useState(initialFavorites);
  const [done, setDone] = useState<{ id: string; text: string } | null>(null);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmState>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [showAllFavorites, setShowAllFavorites] = useState(false);
  const isOnline = useOnlineStatus();
  const [loadingOlder, startLoadingOlder] = useTransition();
  const [newestDay] = useState(() => today ?? initialHistory[0]?.date ?? new Date().toISOString().slice(0, 10));
  const [firstDay] = useState(() => initialHistory.find((group) => group.meals.some((meal) => meal.id === updatedMealId))?.date ?? (initialDay && initialDay < newestDay ? initialDay : newestDay));
  const [lastDay, setLastDay] = useState(() => {
    let day = newestDay;
    while (shiftDay(day, -6) > firstDay) day = shiftDay(day, -7);
    return day;
  });
  const [selectedDay, setSelectedDay] = useState(firstDay);

  const totalMeals = useMemo(() => flattenMealCount(history), [history]);
  const hasHistory = totalMeals > 0 || olderDay !== null;
  const week = buildHistoryWeek(history, lastDay);
  const oldestDay = history.at(-1)?.date;
  const selectedMeals = history.find((group) => group.date === selectedDay)?.meals ?? [];
  const selectedCalories = Math.round(selectedMeals.reduce((sum, meal) => sum + meal.totalCalories, 0));

  const dayAddress = (day: string) => (day === newestDay ? '/history' : `/history?day=${day}`);

  /** The day stays in the address, so a refresh or a shared link opens the same one. */
  function showDay(day: string) {
    setSelectedDay(day);
    window.history.replaceState(null, '', dayAddress(day));
  }

  function showWeek(nextLastDay: string) {
    setLastDay(nextLastDay);
    const logged = buildHistoryWeek(history, nextLastDay).filter((day) => day.mealCount > 0);
    showDay(nextLastDay === newestDay ? nextLastDay : (logged.at(-1)?.date ?? nextLastDay));
  }

  function showEarlier() {
    if (oldestDay && oldestDay < week[0].date) showWeek(shiftDay(lastDay, -7));
    else startLoadingOlder(() => router.push(`/history?day=${olderDay}`, { scroll: false }));
  }

  function openConfirm(next: NonNullable<ConfirmState>) {
    setConfirmError(null);
    setConfirmState(next);
  }

  async function handleConfirm() {
    if (!confirmState || actionLoading) {
      return;
    }

    if (!isOnline) {
      setConfirmError('You’re offline. Reconnect to delete.');
      return;
    }

    setActionLoading(true);
    setConfirmError(null);

    try {
      if (confirmState.kind === 'meal') {
        const response = await appFetch(`/api/meals/${confirmState.id}`, { method: 'DELETE' });
        const data = await response.json().catch(() => null);

        if (!response.ok) {
          throw new Error(data?.error ?? 'We couldn’t delete that meal right now. Please try again.');
        }

        setHistory((current) => removeMealFromHistory(current, confirmState.id));
        setDone({ id: confirmState.id, text: 'Meal deleted' });
      } else {
        const response = await appFetch(`/api/reusable-meals/${confirmState.id}`, { method: 'DELETE' });
        const data = await response.json().catch(() => null);

        if (!response.ok) {
          throw new Error(data?.error ?? 'We couldn’t remove that favorite right now. Please try again.');
        }

        setFavorites((current) => current.filter((favorite) => favorite.id !== confirmState.id));
        setDone({ id: confirmState.id, text: 'Favorite removed' });
      }

      setConfirmState(null);
      router.refresh();
    } catch (error) {
      setConfirmError(connectionCopy(error, error instanceof Error ? error.message : 'Something went wrong. Please try again.'));
    } finally {
      setActionLoading(false);
    }
  }

  return (
    <>
      <div className="app-page app-screen flex min-w-0 flex-col gap-5 py-6">
        {!isOnline ? (
          <Notice tone="warning">You are offline right now. Reconnect to edit or delete.</Notice>
        ) : null}

        {updatedMealId ? <ArrivalToast address={dayAddress(firstDay)}>Changes saved</ArrivalToast> : null}
        {done ? <ArrivalToast key={done.id}>{done.text}</ArrivalToast> : null}

        <h1 className={hasHistory ? 'sr-only' : 'mm-title'}>History</h1>

        {hasHistory ? (
          <>
            <HistoryWeek
              days={week}
              goal={calorieGoal}
              selectedDay={selectedDay}
              onSelectDay={showDay}
              onEarlier={!loadingOlder && ((oldestDay && oldestDay < week[0].date) || olderDay) ? showEarlier : undefined}
              onLater={lastDay < newestDay ? () => showWeek(shiftDay(lastDay, 7)) : undefined}
            />

            <section aria-labelledby="history-day-heading">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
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
                            onClick={() => openConfirm({ kind: 'meal', id: meal.id, title: meal.title })}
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
            <p className="leading-6 mm-secondary">No meals yet.</p>
            <Link href="/logger" className="app-button-primary mt-4 inline-flex items-center px-5 font-semibold">
              Log a meal
            </Link>
          </section>
        )}

        {favorites.length ? (
          <section className="app-section" aria-labelledby="history-favorites-heading">
            <h2 id="history-favorites-heading" className="mm-headline">Favorites</h2>
            <ul className="mt-2">
              {favorites.slice(0, showAllFavorites ? undefined : favoritesShown).map((favorite) => (
                <li key={favorite.id} className="flex min-w-0 items-center gap-1">
                  <Link href={`/logger?favorite=${favorite.id}`} className="flex min-w-0 flex-1 items-center gap-3.5 py-2">
                    <FoodIcon name={favorite.title} />
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 font-medium text-slate-950">{favorite.title}</span>
                      <span className="mm-numeric block text-sm mm-secondary">{favorite.totalCalories} calories</span>
                    </span>
                    <span className="px-3 text-sm font-medium" style={{ color: 'var(--mm-accent)' }}>Log</span>
                  </Link>
                  <button
                    type="button"
                    disabled={!isOnline}
                    onClick={() => openConfirm({ kind: 'favorite', id: favorite.id, title: favorite.title })}
                    className="-mr-3 grid h-11 w-11 shrink-0 place-items-center rounded-full mm-secondary hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
                    aria-label={`Remove ${favorite.title}`}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
            {!showAllFavorites && favorites.length > favoritesShown ? (
              <button type="button" onClick={() => setShowAllFavorites(true)} className="mm-link mt-1 text-sm">Show more</button>
            ) : null}
          </section>
        ) : null}
      </div>

      <ConfirmDialog state={confirmState} loading={actionLoading} error={confirmError} onCancel={() => setConfirmState(null)} onConfirm={handleConfirm} />
    </>
  );
}
