import Link from 'next/link';
import { redirect } from 'next/navigation';

import { DefaultStartScreenRedirect } from '@/components/default-start-screen-redirect';
import { MacroProgress } from '@/components/macro-progress';
import { MealRow } from '@/components/meal-row';
import { Notice } from '@/components/notice';
import { TrendChartPanel } from '@/components/trend-chart-panel';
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
  const [dashboard, timeZone] = await Promise.all([getDashboardData(), getRequestTimeZone()]);

  if (!dashboard) {
    redirect('/onboarding');
  }

  const calorieGoal = dashboard.macroGoals.calories;
  const caloriesEaten = Math.round(dashboard.totals.calories);
  const isOver = dashboard.remainingCalories < 0;
  // In the person's zone, not the server's (UTC), so the date matches their clock.
  const todayLabel = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: timeZone ?? undefined });
  const { weeklyInsights, streaks } = dashboard;
  const week = [
    { label: 'Streak', value: countLabel(streaks.currentStreakDays, 'day'), detail: `Longest in two weeks: ${streaks.longestStreakDays}` },
    {
      label: 'Days logged',
      value: `${weeklyInsights.daysLogged} of 7`,
      detail: weeklyInsights.daysLogged >= minimumConsistencyDays ? `Consistency ${weeklyInsights.consistencyScore} of 100` : `Consistency score after ${minimumConsistencyDays} days`,
    },
    { label: 'Average calories', value: weeklyInsights.averageCalories.toLocaleString('en-US'), detail: trendLabels[weeklyInsights.calorieTrend.direction] },
    { label: 'Average protein', value: `${weeklyInsights.averageProtein} g`, detail: trendLabels[weeklyInsights.proteinTrend.direction] },
  ];

  return (
    <>
      <DefaultStartScreenRedirect disabled={Boolean(saved || updated)} />
      <div className="app-page app-screen flex min-w-0 flex-col gap-6 py-4 md:py-8">
        <OfflineStatus />
        {saved || updated ? (
          <Notice>{saved ? 'Saved, and today’s totals are already updated.' : 'Updated, and the latest totals are already reflected here.'}</Notice>
        ) : null}

        <section aria-labelledby="today-heading">
          <h1 id="today-heading" className="text-xl font-semibold">
            <span className="sr-only">Today, </span>
            {todayLabel}
          </h1>
          <p className="mt-3 flex flex-wrap items-baseline gap-x-2.5">
            <span className="day-total">{Math.abs(dashboard.remainingCalories).toLocaleString('en-US')}</span>
            <span className="mm-numeric text-[1.0625rem] mm-secondary">
              {isOver ? `calories over your ${calorieGoal.toLocaleString('en-US')} goal` : `of ${calorieGoal.toLocaleString('en-US')} calories left`}
            </span>
          </p>
          <div className="mt-6 grid gap-3">
            <MacroProgress label="Protein" current={dashboard.totals.protein} goal={dashboard.macroGoals.protein} percent={dashboard.macroProgress.protein} color="var(--mm-protein)" />
            <MacroProgress label="Carbs" current={dashboard.totals.carbs} goal={dashboard.macroGoals.carbs} percent={dashboard.macroProgress.carbs} color="var(--mm-carbs)" />
            <MacroProgress label="Fat" current={dashboard.totals.fat} goal={dashboard.macroGoals.fat} percent={dashboard.macroProgress.fat} color="var(--mm-fat)" />
          </div>
        </section>

        <section className="app-section" aria-labelledby="today-meals-heading">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="today-meals-heading" className="mm-headline">Meals</h2>
            {dashboard.mealCount ? <p className="mm-numeric text-[0.9375rem] mm-secondary">{caloriesEaten.toLocaleString('en-US')} eaten</p> : null}
          </div>

          {dashboard.recentMeals.length ? (
            <ul className="mt-2">
              {dashboard.recentMeals.map((meal) => (
                <li key={meal.id}>
                  <MealRow
                    id={meal.id}
                    title={meal.rawText || countLabel(meal.itemCount, 'food')}
                    mealType={meal.mealType}
                    time={meal.createdAt}
                    timeZone={timeZone}
                    calories={meal.totalCalories}
                    protein={meal.totalProtein}
                    carbs={meal.totalCarbs}
                    fat={meal.totalFat}
                    trustedCount={meal.trustedCount}
                    estimatedCount={meal.estimatedCount}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-2">
              <p className="leading-6 mm-secondary">
                {dashboard.hasRecentHistory ? 'Nothing logged yet today.' : 'Tell MacroMesh what you ate, check each food, and it adds up here.'}
              </p>
              {dashboard.canCopyYesterday ? (
                <div className="mt-3">
                  <CopyYesterdayButton />
                </div>
              ) : null}
            </div>
          )}
          {dashboard.mealCount > dashboard.recentMeals.length ? (
            <Link href="/history" className="mm-link text-sm">
              See all {dashboard.mealCount} meals
            </Link>
          ) : null}
        </section>

        {dashboard.hasRecentHistory ? (
          <>
            <section className="app-section" aria-labelledby="today-week-heading">
              <h2 id="today-week-heading" className="mm-headline">This week</h2>
              <dl className="mm-list mt-2">
                {week.map(({ label, value, detail }) => (
                  <div key={label} className="flex items-center justify-between gap-4 py-3">
                    <dt>
                      {label}
                      <span className="block text-sm mm-secondary">{detail}</span>
                    </dt>
                    <dd className="mm-numeric shrink-0 text-[1.0625rem] font-medium">{value}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-sm mm-secondary">{streaks.milestone.message}</p>
            </section>

            <section className="app-section" aria-labelledby="today-trend-heading">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2 id="today-trend-heading" className="mm-headline">Calories by day</h2>
                <Link href="/history" className="mm-link text-sm">
                  See history
                </Link>
              </div>
              <TrendChartPanel data={dashboard.weeklyTrend} />
            </section>
          </>
        ) : null}

        <div className="log-field">
          <Link href="/logger">Add food or describe a meal</Link>
        </div>
      </div>
    </>
  );
}
