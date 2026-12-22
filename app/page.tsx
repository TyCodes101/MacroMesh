import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Plus } from 'lucide-react';

import { DefaultStartScreenRedirect } from '@/components/default-start-screen-redirect';
import { MacroProgress } from '@/components/macro-progress';
import { TrustBadge } from '@/components/trust-badge';
import { TrendChartPanel } from '@/components/trend-chart-panel';
import { getPreferredUserName } from '@/lib/auth-session';
import { formatMealTime } from '@/lib/calendar-day';
import { getCurrentUserWithProfile } from '@/lib/current-user';
import { getDashboardData } from '@/lib/dashboard';
import { countLabel } from '@/lib/food-amount';
import { getRequestTimeZone } from '@/lib/request-day';
import { minimumConsistencyDays } from '@/lib/weekly-insights';
import { CopyYesterdayButton } from '@/components/copy-yesterday-button';
import { OfflineStatus } from '@/components/offline-status';

export const dynamic = 'force-dynamic';

type DashboardPageProps = {
  searchParams?: Promise<{
    saved?: string | string[];
    updated?: string | string[];
  }>;
};

const trendLabels = { none: 'No comparison yet', flat: 'Same as last week', up: 'Up from last week', down: 'Down from last week' } as const;

function pickFirst(value?: string | string[]) {
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }

  return value ?? null;
}

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const params = searchParams ? await searchParams : undefined;
  const saved = pickFirst(params?.saved);
  const updated = pickFirst(params?.updated);
  const [dashboard, timeZone, user] = await Promise.all([getDashboardData(), getRequestTimeZone(), getCurrentUserWithProfile()]);

  if (!dashboard) {
    redirect('/onboarding');
  }

  const calorieGoal = dashboard.macroGoals.calories;
  const caloriesEaten = Math.round(dashboard.totals.calories);
  const isOver = dashboard.remainingCalories < 0;
  const caloriePercent = calorieGoal > 0 ? Math.max(0, Math.min(100, Math.round((caloriesEaten / calorieGoal) * 100))) : 0;
  // In the person's zone, not the server's (UTC), so the date matches their clock.
  const todayLabel = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: timeZone ?? undefined });
  const userName = getPreferredUserName(user);
  const { weeklyInsights, streaks } = dashboard;

  return (
    <>
      <DefaultStartScreenRedirect disabled={Boolean(saved || updated)} />
      <div className="app-page app-screen-wide flex min-w-0 flex-col gap-5 py-6 md:gap-6">
        <OfflineStatus />
        {saved || updated ? (
          <section
            role="status"
            className={`rounded-2xl border px-4 py-3 text-sm ${saved ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-sky-200 bg-sky-50 text-sky-900'}`}
          >
            {saved ? 'Saved, and today’s totals are already updated.' : 'Updated, and the latest totals are already reflected here.'}
          </section>
        ) : null}

        <header className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-medium mm-secondary">{todayLabel}</p>
            <h1 className="mm-title mt-0.5 md:text-[2rem]">Today</h1>
            {!dashboard.hasRecentHistory ? (
              <p className="mt-1 text-sm mm-secondary">Tell MacroMesh what you ate, check each food, and it adds up here.</p>
            ) : userName ? (
              <p className="mt-1 text-sm mm-secondary">Welcome back, {userName}</p>
            ) : null}
          </div>
          <Link
            href="/logger"
            className="app-button-primary inline-flex w-full items-center justify-center gap-2 px-5 text-[0.9375rem] font-semibold sm:w-auto md:hidden"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Log a meal
          </Link>
        </header>

        <div className="grid min-w-0 gap-5 lg:grid-cols-[1.1fr_0.9fr] md:gap-6">
          <section className="app-card min-w-0 rounded-[24px] p-5 md:p-6" aria-labelledby="today-calories-heading">
            <h2 id="today-calories-heading" className="mm-headline">
              {isOver ? 'Over target' : 'Calories remaining'}
            </h2>
            <p className="mm-numeric mt-2 text-[3.25rem] font-extrabold leading-none text-slate-950 md:text-[3.75rem]">
              {isOver ? `+${Math.abs(dashboard.remainingCalories).toLocaleString('en-US')}` : dashboard.remainingCalories.toLocaleString('en-US')}
            </p>
            <p className="mm-numeric mt-2 text-sm mm-secondary">
              {caloriesEaten.toLocaleString('en-US')} of {calorieGoal.toLocaleString('en-US')} cal logged{isOver ? '. Useful data, not a reset.' : ''}
            </p>
            <div
              className="mm-track mt-4 h-2.5"
              role="progressbar"
              aria-label="Calories logged"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={caloriePercent}
              aria-valuetext={`${caloriesEaten} of ${calorieGoal} kilocalories`}
            >
              <div className="mm-fill" style={{ width: `${caloriePercent}%`, background: 'var(--mm-accent)' }} />
            </div>

            <div className="mt-6 grid grid-cols-3 gap-4">
              <MacroProgress
                label="Protein"
                current={dashboard.totals.protein}
                goal={dashboard.macroGoals.protein}
                percent={dashboard.macroProgress.protein}
                color="var(--mm-protein)"
              />
              <MacroProgress
                label="Carbs"
                current={dashboard.totals.carbs}
                goal={dashboard.macroGoals.carbs}
                percent={dashboard.macroProgress.carbs}
                color="var(--mm-carbs)"
              />
              <MacroProgress
                label="Fat"
                current={dashboard.totals.fat}
                goal={dashboard.macroGoals.fat}
                percent={dashboard.macroProgress.fat}
                color="var(--mm-fat)"
              />
            </div>

            {dashboard.mealCount ? (
              <div className="mt-6 border-t pt-4" style={{ borderColor: 'var(--separator)' }}>
                <p className="text-sm text-slate-700">{dashboard.dailySummary.description}</p>
                <p className="mt-1.5 text-[0.8125rem] mm-secondary">Food sources: {dashboard.trustSummary.coverageSummary}</p>
              </div>
            ) : null}
          </section>

          <section className="app-card min-w-0 rounded-[24px] p-5 md:p-6" aria-labelledby="today-meals-heading">
            <div className="-mt-2.5 flex items-center justify-between gap-3">
              <h2 id="today-meals-heading" className="mm-headline">Meals</h2>
              {dashboard.hasRecentHistory ? (
                <Link href="/history" className="mm-link text-sm">
                  View all
                </Link>
              ) : null}
            </div>

            {dashboard.recentMeals.length ? (
              <ul className="mm-list -mt-1">
                {dashboard.recentMeals.map((meal) => (
                  <li key={meal.id} className="py-3.5">
                    <div className="flex min-w-0 items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-[0.9375rem] font-semibold capitalize text-slate-950">{meal.mealType}</p>
                          <TrustBadge trusted={meal.estimatedCount === 0} label={meal.coverageSummary} />
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-sm mm-secondary">{meal.rawText || countLabel(meal.itemCount, 'food')}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="mm-numeric text-[0.9375rem] font-bold text-slate-950">{Math.round(meal.totalCalories)} cal</p>
                        <p className="mm-numeric mt-0.5 text-xs mm-tertiary">
                          {formatMealTime(meal.createdAt, timeZone)}
                        </p>
                      </div>
                    </div>
                    <p className="mm-numeric mt-1.5 flex flex-wrap gap-x-3 text-[0.8125rem] font-medium">
                      <span style={{ color: 'var(--mm-protein)' }}>Protein {meal.totalProtein}g</span>
                      <span style={{ color: 'var(--mm-carbs)' }}>Carbs {meal.totalCarbs}g</span>
                      <span style={{ color: 'var(--mm-fat)' }}>Fat {meal.totalFat}g</span>
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Link
                        href={`/logger?mealId=${meal.id}`}
                        className="app-button-secondary inline-flex min-h-11 items-center justify-center px-3.5 text-sm font-medium"
                      >
                        Log again
                      </Link>
                      <Link
                        href={`/logger?editMealId=${meal.id}`}
                        className="app-button-secondary inline-flex min-h-11 items-center justify-center px-3.5 text-sm font-medium"
                      >
                        Edit
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="mt-3">
                <p className="text-sm leading-6 mm-secondary">Nothing logged yet today.</p>
                {dashboard.canCopyYesterday ? (
                  <div className="mt-3">
                    <CopyYesterdayButton />
                  </div>
                ) : null}
              </div>
            )}
          </section>
        </div>

        {dashboard.hasRecentHistory ? (
          <>
            <section className="app-card min-w-0 rounded-[24px] p-5 md:p-6" aria-labelledby="today-week-heading">
              <h2 id="today-week-heading" className="mm-headline">This week</h2>
              <dl className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
                <div className="app-stat-card">
                  <dt className="text-[0.8125rem] font-medium mm-secondary">Streak</dt>
                  <dd className="mm-numeric mt-1 text-xl font-bold text-slate-950">{countLabel(streaks.currentStreakDays, 'day')}</dd>
                  <dd className="mt-0.5 text-xs mm-secondary">Longest in two weeks: {streaks.longestStreakDays}</dd>
                </div>
                <div className="app-stat-card">
                  <dt className="text-[0.8125rem] font-medium mm-secondary">Days logged</dt>
                  <dd className="mm-numeric mt-1 text-xl font-bold text-slate-950">{weeklyInsights.daysLogged} of 7</dd>
                  <dd className="mm-numeric mt-0.5 text-xs mm-secondary">
                    {weeklyInsights.daysLogged >= minimumConsistencyDays ? `Consistency ${weeklyInsights.consistencyScore} of 100` : `Consistency score after ${minimumConsistencyDays} days`}
                  </dd>
                </div>
                <div className="app-stat-card">
                  <dt className="text-[0.8125rem] font-medium mm-secondary">Avg calories</dt>
                  <dd className="mm-numeric mt-1 text-xl font-bold text-slate-950">{weeklyInsights.averageCalories.toLocaleString('en-US')}</dd>
                  <dd className="mt-0.5 text-xs mm-secondary">
                    {trendLabels[weeklyInsights.calorieTrend.direction]}
                  </dd>
                </div>
                <div className="app-stat-card">
                  <dt className="text-[0.8125rem] font-medium mm-secondary">Avg protein</dt>
                  <dd className="mm-numeric mt-1 text-xl font-bold text-slate-950">{weeklyInsights.averageProtein}g</dd>
                  <dd className="mt-0.5 text-xs mm-secondary">
                    {trendLabels[weeklyInsights.proteinTrend.direction]}
                  </dd>
                </div>
              </dl>
              <p className="mt-3 text-[0.8125rem] mm-secondary">{streaks.milestone.message}</p>
              <div
                className="mm-track mt-2 h-1.5"
                role="progressbar"
                aria-label="Streak milestone progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={streaks.milestone.progressPercent}
              >
                <div className="mm-fill" style={{ width: `${streaks.milestone.progressPercent}%`, background: 'var(--mm-accent)' }} />
              </div>
            </section>

            <section className="app-card min-w-0 rounded-[24px] p-5 md:p-6" aria-labelledby="today-trend-heading">
              <div className="-mt-2.5 mb-2 flex items-center justify-between gap-3">
                <h2 id="today-trend-heading" className="mm-headline">Calories vs goal</h2>
                <Link href="/history" className="mm-link text-sm">
                  View history
                </Link>
              </div>
              <TrendChartPanel data={dashboard.weeklyTrend} />
            </section>
          </>
        ) : null}
      </div>
    </>
  );
}
