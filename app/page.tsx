import Link from 'next/link';
import { redirect } from 'next/navigation';

import { DefaultStartScreenRedirect } from '@/components/default-start-screen-redirect';
import { AnimatedNumber } from '@/components/animated-number';
import { ArrivalToast } from '@/components/arrival-toast';
import { MacroProgress } from '@/components/macro-progress';
import { MealRow } from '@/components/meal-row';
import { PantryShelf } from '@/components/pantry-shelf';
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
  // A meal saved in the chat arrives without its id. It is the newest one.
  const arrivedMeal = saved ? (dashboard.recentMeals.find((meal) => meal.id === saved) ?? dashboard.recentMeals[0]) : undefined;
  const changedMealId = arrivedMeal?.id ?? updated;
  const percentOf = (amount: number, goal: number) => (goal > 0 ? Math.max(0, Math.min(100, Math.round((amount / goal) * 100))) : 0);
  const macros = [
    { label: 'Protein', key: 'protein', color: 'var(--mm-protein)', added: arrivedMeal?.totalProtein },
    { label: 'Carbs', key: 'carbs', color: 'var(--mm-carbs)', added: arrivedMeal?.totalCarbs },
    { label: 'Fat', key: 'fat', color: 'var(--mm-fat)', added: arrivedMeal?.totalFat },
  ] as const;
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
        <section className="day-band" aria-labelledby="today-heading">
          <h1 id="today-heading" className="text-lg font-semibold">
            <span className="sr-only">Today, </span>
            {todayLabel}
          </h1>
          <p className="mt-2 flex flex-wrap items-baseline gap-x-2.5">
            <AnimatedNumber
              className="day-total"
              value={Math.abs(dashboard.remainingCalories)}
              from={arrivedMeal ? Math.abs(dashboard.remainingCalories + arrivedMeal.totalCalories) : undefined}
            />
            <span className="day-caption mm-numeric text-[1.0625rem]">
              {isOver ? `calories over your ${calorieGoal.toLocaleString('en-US')} goal` : `of ${calorieGoal.toLocaleString('en-US')} calories left`}
            </span>
          </p>
          <PantryShelf
            foods={dashboard.recentMeals.flatMap((meal) => meal.foods)}
            newFoods={arrivedMeal?.foods}
            percent={percentOf(caloriesEaten, calorieGoal)}
            percentBefore={arrivedMeal ? percentOf(caloriesEaten - arrivedMeal.totalCalories, calorieGoal) : 0}
          />
        </section>

        <OfflineStatus />

        <section className="grid gap-3" aria-label="Macros">
          {macros.map(({ label, key, color, added }) => (
            <MacroProgress
              key={key}
              label={label}
              current={dashboard.totals[key]}
              goal={dashboard.macroGoals[key]}
              percent={dashboard.macroProgress[key]}
              percentBefore={added === undefined ? 0 : percentOf(dashboard.totals[key] - added, dashboard.macroGoals[key])}
              color={color}
            />
          ))}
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
                    isNew={meal.id === changedMealId}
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

        {saved || updated ? <ArrivalToast>{saved ? 'Meal saved' : 'Changes saved'}</ArrivalToast> : null}

        <div className="log-field">
          <Link href="/logger">Add food or describe a meal</Link>
        </div>
      </div>
    </>
  );
}
