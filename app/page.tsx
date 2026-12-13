import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowRight, Plus } from 'lucide-react';

import { DefaultStartScreenRedirect } from '@/components/default-start-screen-redirect';
import { MacroProgress } from '@/components/macro-progress';
import { TrustBadge } from '@/components/trust-badge';
import { TrendChartPanel } from '@/components/trend-chart-panel';
import { getDashboardData } from '@/lib/dashboard';
import { getRequestTimeZone } from '@/lib/request-day';
import { CopyYesterdayButton } from '@/components/copy-yesterday-button';
import { OfflineStatus } from '@/components/offline-status';

export const dynamic = 'force-dynamic';

type DashboardPageProps = {
  searchParams?: Promise<{
    saved?: string | string[];
    updated?: string | string[];
  }>;
};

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
  const [dashboard, requestTimeZone] = await Promise.all([getDashboardData(), getRequestTimeZone()]);
  // Format in the person's zone, not the server's (UTC), so the date line and meal times match their clock.
  const timeZone = requestTimeZone ?? undefined;

  if (!dashboard) {
    redirect('/onboarding');
  }

  const calorieGoal = dashboard.macroGoals.calories;
  const caloriesEaten = Math.round(dashboard.totals.calories);
  const isOver = dashboard.remainingCalories < 0;
  const caloriePercent = calorieGoal > 0 ? Math.max(0, Math.min(100, Math.round((caloriesEaten / calorieGoal) * 100))) : 0;
  const todayLabel = new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', timeZone });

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
            <p className="mt-1 text-sm mm-secondary">Welcome back, {dashboard.user.name}</p>
          </div>
          <Link
            href="/logger"
            className="app-button-primary inline-flex min-h-11 w-full items-center justify-center gap-2 px-5 text-[0.9375rem] font-semibold sm:w-auto"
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
              {isOver ? `+${Math.abs(dashboard.remainingCalories)}` : dashboard.remainingCalories}
            </p>
            <p className="mm-numeric mt-2 text-sm mm-secondary">
              {caloriesEaten} of {calorieGoal} kcal logged{isOver ? '. Useful data, not a reset.' : ''}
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

            <div className="mt-6 border-t pt-4" style={{ borderColor: 'var(--separator)' }}>
              <p className="text-sm text-slate-700">
                <span className="font-semibold text-slate-950">{dashboard.dailySummary.title}.</span> {dashboard.dailySummary.description}
              </p>
              <p className="mt-2 text-[0.8125rem] mm-secondary">
                <span className="font-semibold text-slate-700">{dashboard.trustSummary.headline}.</span>{' '}
                {dashboard.trustSummary.totalCount ? dashboard.trustSummary.estimatedSummary : 'Sources appear after your first meal.'}
              </p>
              <div className="mt-4">
                <CopyYesterdayButton disabled={dashboard.mealCount > 0} />
              </div>
            </div>
          </section>

          <section className="app-card min-w-0 rounded-[24px] p-5 md:p-6" aria-labelledby="today-meals-heading">
            <div className="flex items-baseline justify-between gap-3">
              <h2 id="today-meals-heading" className="mm-headline">
                Meals <span className="mm-numeric font-medium mm-tertiary">· {dashboard.mealCount}</span>
              </h2>
              <Link href="/history" className="mm-link text-sm">
                View all
              </Link>
            </div>

            {dashboard.recentMeals.length ? (
              <ul className="mm-list mt-3">
                {dashboard.recentMeals.map((meal) => (
                  <li key={meal.id} className="py-3.5">
                    <div className="flex min-w-0 items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="text-[0.9375rem] font-semibold capitalize text-slate-950">{meal.mealType}</p>
                          <TrustBadge trusted={meal.estimatedCount === 0} compact />
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-sm mm-secondary">{meal.rawText || `${meal.itemCount} item meal`}</p>
                      </div>
                      <div className="shrink-0 text-right">
                        <p className="mm-numeric text-[0.9375rem] font-bold text-slate-950">{Math.round(meal.totalCalories)} cal</p>
                        <p className="mm-numeric mt-0.5 text-xs mm-tertiary">
                          {new Date(meal.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone })}
                        </p>
                      </div>
                    </div>
                    <p className="mm-numeric mt-1.5 text-xs mm-secondary">
                      <span style={{ color: 'var(--mm-protein)' }}>P {Math.round(meal.totalProtein)}g</span>
                      <span aria-hidden="true"> · </span>
                      <span style={{ color: 'var(--mm-carbs)' }}>C {meal.totalCarbs}g</span>
                      <span aria-hidden="true"> · </span>
                      <span style={{ color: 'var(--mm-fat)' }}>F {meal.totalFat}g</span>
                      <span aria-hidden="true"> · </span>
                      <span>{meal.coverageSummary}</span>
                    </p>
                    <div className="mt-2 flex flex-wrap gap-2">
                      <Link
                        href={`/logger?mealId=${meal.id}`}
                        className="app-button-secondary inline-flex min-h-9 items-center justify-center px-3.5 text-sm font-medium"
                      >
                        Log again
                      </Link>
                      <Link
                        href={`/logger?editMealId=${meal.id}`}
                        className="app-button-secondary inline-flex min-h-9 items-center justify-center px-3.5 text-sm font-medium"
                      >
                        Edit
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="mt-4 rounded-2xl p-5 text-sm" style={{ background: 'var(--surface-muted)' }}>
                <p className="font-semibold text-slate-950">Nothing logged yet today</p>
                <p className="mt-1.5 leading-6 mm-secondary">
                  Describe a meal the way you’d say it, like “half a Chipotle bowl” or “Fairlife shake.” You review calories, macros and sources before anything saves.
                </p>
                <Link href="/logger" className="mm-link mt-3 inline-flex min-h-11 items-center gap-1.5">
                  Log your first meal
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            )}
          </section>
        </div>

        <section className="app-card min-w-0 rounded-[24px] p-5 md:p-6" aria-labelledby="today-week-heading">
          <h2 id="today-week-heading" className="mm-headline">This week</h2>
          <dl className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
            <div className="app-stat-card">
              <dt className="text-[0.8125rem] font-medium mm-secondary">Streak</dt>
              <dd className="mm-numeric mt-1 text-xl font-bold text-slate-950">{dashboard.streaks.currentStreakDays} days</dd>
              <dd className="mt-0.5 text-xs mm-secondary">Longest {dashboard.streaks.longestStreakDays}</dd>
            </div>
            <div className="app-stat-card">
              <dt className="text-[0.8125rem] font-medium mm-secondary">Days logged</dt>
              <dd className="mm-numeric mt-1 text-xl font-bold text-slate-950">{dashboard.weeklyInsights.daysLogged} / 7</dd>
              <dd className="mm-numeric mt-0.5 text-xs mm-secondary">{dashboard.weeklyInsights.consistencyScore}/100 consistency</dd>
            </div>
            <div className="app-stat-card">
              <dt className="text-[0.8125rem] font-medium mm-secondary">Avg calories</dt>
              <dd className="mm-numeric mt-1 text-xl font-bold text-slate-950">{dashboard.weeklyInsights.averageCalories}</dd>
              <dd className="mt-0.5 text-xs mm-secondary first-letter:uppercase">
                {dashboard.weeklyInsights.calorieTrend.direction === 'none' ? 'No comparison yet' : dashboard.weeklyInsights.calorieTrend.direction}
              </dd>
            </div>
            <div className="app-stat-card">
              <dt className="text-[0.8125rem] font-medium mm-secondary">Avg protein</dt>
              <dd className="mm-numeric mt-1 text-xl font-bold text-slate-950">{dashboard.weeklyInsights.averageProtein}g</dd>
              <dd className="mt-0.5 text-xs mm-secondary first-letter:uppercase">
                {dashboard.weeklyInsights.proteinTrend.direction === 'none' ? 'No comparison yet' : dashboard.weeklyInsights.proteinTrend.direction}
              </dd>
            </div>
          </dl>
          <p className="mt-3 text-[0.8125rem] mm-secondary">{dashboard.streaks.milestone.message}</p>
          <div
            className="mm-track mt-2 h-1.5"
            role="progressbar"
            aria-label="Streak milestone progress"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={dashboard.streaks.milestone.progressPercent}
          >
            <div className="mm-fill" style={{ width: `${dashboard.streaks.milestone.progressPercent}%`, background: 'var(--mm-accent)' }} />
          </div>
        </section>

        <section className="app-card min-w-0 rounded-[24px] p-5 md:p-6" aria-labelledby="today-trend-heading">
          <div className="mb-4 flex items-baseline justify-between gap-3">
            <h2 id="today-trend-heading" className="mm-headline">Calories vs goal</h2>
            <Link href="/history" className="mm-link text-sm">
              View history
            </Link>
          </div>
          <TrendChartPanel data={dashboard.weeklyTrend} />
        </section>
      </div>
    </>
  );
}
