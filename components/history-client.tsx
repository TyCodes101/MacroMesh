'use client';

import { ReportFood } from './report-food';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { Clock3, Star, Trash2, WifiOff } from 'lucide-react';

import { TrustBadge } from '@/components/trust-badge';
import type { MealHistoryGroup } from '@/lib/history';
import type { FavoriteMealSummary } from '@/lib/reusable-meals';
import { useOnlineStatus } from '@/lib/use-online-status';

type Notice = {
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

export function formatHistoryCounts(favoriteCount: number, mealCount: number) {
  const favoriteLabel = favoriteCount === 1 ? 'favorite' : 'favorites';
  const mealLabel = mealCount === 1 ? 'logged meal' : 'logged meals';

  return `${favoriteCount} ${favoriteLabel}, ${mealCount} ${mealLabel}`;
}

export function formatMealSourceSummary(trustedCount: number, estimatedCount: number) {
  const structuredLabel = trustedCount === 1 ? 'structured match' : 'structured matches';
  const estimatedLabel = estimatedCount === 1 ? 'estimate' : 'estimates';

  return `${trustedCount} ${structuredLabel}, ${estimatedCount} ${estimatedLabel}`;
}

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

function NoticeBanner({ notice }: { notice: Notice }) {
  return (
    <section
      className={`rounded-2xl border px-4 py-3 text-sm ${notice.tone === 'success' ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-rose-200 bg-rose-50 text-rose-800'}`}
      role="status"
    >
      {notice.text}
    </section>
  );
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
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-950/35 p-4 backdrop-blur-[2px] sm:items-center" role="dialog" aria-modal="true">
      <div className="w-full max-w-md rounded-[24px] bg-white p-5 shadow-[0_24px_48px_rgba(15,23,42,0.18)]">
        <h2 className="text-lg font-semibold text-slate-950">{isMeal ? 'Delete this meal?' : 'Remove this favorite?'}</h2>
        <p className="mt-2 text-sm leading-6 mm-secondary">
          {isMeal
            ? `“${state.title}” will be removed from your history. This updates your saved totals for that day.`
            : `“${state.title}” will be removed from your favorites, but any past logged meals will stay in history.`}
        </p>
        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <button type="button" onClick={onCancel} disabled={loading} className="app-button-secondary min-h-11 px-4 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60">
            Cancel
          </button>
          <button type="button" onClick={onConfirm} disabled={loading} className="inline-flex min-h-11 items-center justify-center rounded-[16px] bg-rose-600 px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-60">
            {loading ? 'Working...' : isMeal ? 'Delete meal' : 'Remove favorite'}
          </button>
        </div>
      </div>
    </div>
  );
}

export function HistoryClient({
  initialHistory,
  initialFavorites,
  initialNotice,
}: {
  initialHistory: MealHistoryGroup[];
  initialFavorites: FavoriteMealSummary[];
  initialNotice: Notice | null;
}) {
  const router = useRouter();
  const [history, setHistory] = useState(initialHistory);
  const [favorites, setFavorites] = useState(initialFavorites);
  const [notice, setNotice] = useState<Notice | null>(initialNotice);
  const [confirmState, setConfirmState] = useState<ConfirmState>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const isOnline = useOnlineStatus();

  const totalMeals = useMemo(() => flattenMealCount(history), [history]);
  const hasHistory = totalMeals > 0;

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
          <section role="status" className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <div className="flex items-start gap-3">
              <WifiOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <div>
                <p className="font-semibold">You are offline right now.</p>
                <p className="mt-1 leading-6">History is still visible, but edit, delete, and favorite changes need a connection.</p>
              </div>
            </div>
          </section>
        ) : null}
        {notice ? <NoticeBanner notice={notice} /> : null}

        <header>
          <h1 className="mm-title md:text-[2rem]">History</h1>
          <p className="mm-numeric mt-1 text-sm mm-secondary">{formatHistoryCounts(favorites.length, totalMeals)}</p>
        </header>

        {favorites.length ? (
          <section className="app-card min-w-0 rounded-[24px] p-5" aria-labelledby="history-favorites-heading">
            <h2 id="history-favorites-heading" className="mm-headline flex items-center gap-2">
              <Star className="h-4 w-4 text-amber-500" aria-hidden="true" />
              Favorites
            </h2>
            <ul className="mm-list mt-2">
              {favorites.map((favorite) => (
                <li key={favorite.id} className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[0.9375rem] font-semibold text-slate-950">{favorite.title}</p>
                    <p className="mm-numeric mt-0.5 text-xs mm-secondary">
                      <span className="capitalize">{favorite.mealType}</span> · {favorite.totalCalories} cal · {favorite.itemCount} items · {favorite.trustedCount} verified
                    </p>
                    <p className="mt-0.5 text-xs mm-tertiary">
                      {favorite.lastUsedAt ? `Last used ${new Date(favorite.lastUsedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}` : 'Ready for quick repeat logging'}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    <Link href={`/logger?favorite=${favorite.id}`} className="app-button-secondary inline-flex min-h-9 items-center justify-center px-3.5 text-sm font-medium">
                      Use favorite
                    </Link>
                    <button
                      type="button"
                      disabled={!isOnline}
                      onClick={() => setConfirmState({ kind: 'favorite', id: favorite.id, title: favorite.title })}
                      className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-[16px] px-3 text-sm font-medium text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                      Remove
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : (
          <section className="min-w-0 rounded-[24px] p-5 text-sm" style={{ background: 'var(--surface-muted)' }}>
            <p className="font-semibold text-slate-950">No favorites yet</p>
            <p className="mt-1.5 leading-6 mm-secondary">After saving a meal, tap Save favorite to turn it into a one-tap repeat. Great for protein shakes, go-to breakfasts, and regular restaurant orders.</p>
            <Link href="/logger" className="mm-link mt-2 inline-flex min-h-11 items-center">
              Log something repeatable
            </Link>
          </section>
        )}

        {!hasHistory ? (
          <section className="app-card min-w-0 rounded-[24px] p-5 text-sm">
            <p className="font-semibold text-slate-950">No meals saved yet</p>
            <p className="mt-1.5 leading-6 mm-secondary">Your timeline will show calories, macros, and source quality for each saved meal. Start with one natural sentence; you can review before it saves.</p>
            <Link href="/logger" className="app-button-primary mt-4 inline-flex min-h-11 items-center px-5 text-sm font-semibold">
              Log a meal
            </Link>
          </section>
        ) : null}

        {history.map((group) => {
          const dayCalories = Math.round(group.meals.reduce((sum, meal) => sum + meal.totalCalories, 0));
          return (
            <section key={group.date} className="min-w-0" aria-label={new Date(group.date).toLocaleDateString(undefined, { month: 'long', day: 'numeric', weekday: 'long', timeZone: 'UTC' })}>
              <div className="sticky top-0 z-10 -mx-1 flex items-baseline justify-between gap-3 px-1 py-2" style={{ background: 'var(--background)' }}>
                <h2 className="text-[0.9375rem] font-semibold text-slate-950">
                  {new Date(group.date).toLocaleDateString(undefined, { month: 'long', day: 'numeric', weekday: 'long', timeZone: 'UTC' })}
                </h2>
                <p className="mm-numeric text-sm font-semibold mm-secondary">{dayCalories} cal</p>
              </div>
              <ul className="app-card mm-list rounded-[24px] px-5">
                {group.meals.map((meal) => (
                  <li key={meal.id} className="min-w-0 py-4">
                    <div className="flex min-w-0 items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-[0.9375rem] font-semibold capitalize text-slate-950">{meal.mealType}</p>
                          <TrustBadge trusted={meal.estimatedCount === 0} compact />
                        </div>
                        <p className="mt-0.5 truncate text-sm mm-secondary">{meal.title}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="mm-numeric text-[1.0625rem] font-bold text-slate-950">{Math.round(meal.totalCalories)} cal</p>
                        <p className="mm-numeric mt-0.5 text-xs mm-tertiary">{new Date(meal.time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</p>
                      </div>
                    </div>
                    <p className="mm-numeric mt-1.5 text-xs mm-secondary">
                      <span style={{ color: 'var(--mm-protein)' }}>Protein {Math.round(meal.totalProtein)}g</span>
                      <span aria-hidden="true"> · </span>
                      <span style={{ color: 'var(--mm-carbs)' }}>Carbs {meal.totalCarbs}g</span>
                      <span aria-hidden="true"> · </span>
                      <span style={{ color: 'var(--mm-fat)' }}>Fat {meal.totalFat}g</span>
                    </p>
                    <p className="mt-1 flex items-center gap-1.5 text-xs mm-tertiary">
                      <Clock3 className="h-3.5 w-3.5" aria-hidden="true" />
                      {formatMealSourceSummary(meal.trustedCount, meal.estimatedCount)}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Link href={`/logger?editMealId=${meal.id}`} className="app-button-secondary inline-flex min-h-9 items-center justify-center px-3.5 text-sm font-medium">
                        Edit meal
                      </Link>
                      <Link href={`/logger?mealId=${meal.id}`} className="app-button-secondary inline-flex min-h-9 items-center justify-center px-3.5 text-sm font-medium">
                        Log again
                      </Link>
                      <button
                        type="button"
                        disabled={!isOnline}
                        onClick={() => setConfirmState({ kind: 'meal', id: meal.id, title: meal.title })}
                        className="ml-auto inline-flex min-h-9 items-center justify-center gap-1.5 rounded-[16px] px-3 text-sm font-medium text-rose-700 transition hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                        Delete
                      </button>
                    </div>
                    {meal.reportFoods?.length ? <ReportFood mealId={meal.id} foods={meal.reportFoods} /> : null}
                  </li>
                ))}
              </ul>
            </section>
          );
        })}
      </div>

      <ConfirmDialog state={confirmState} loading={actionLoading} onCancel={() => setConfirmState(null)} onConfirm={handleConfirm} />
    </>
  );
}
