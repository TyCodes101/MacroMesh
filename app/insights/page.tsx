import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Plus } from 'lucide-react';

import { TrendChartPanel } from '@/components/trend-chart-panel';
import { getInsightsData } from '@/lib/insights';

export const dynamic = 'force-dynamic';

function FactList({ title, facts }: { title: string; facts: ReadonlyArray<readonly [string, string]> }) {
  return (
    <section className="app-card min-w-0 self-start rounded-[24px] p-5 md:p-6">
      <h2 className="mm-headline">{title}</h2>
      <dl className="mm-list mt-2">
        {facts.map(([label, value]) => (
          <div key={label} className="flex min-w-0 items-baseline justify-between gap-4 py-2.5">
            <dt className="shrink-0 text-sm mm-secondary">{label}</dt>
            <dd className="mm-numeric min-w-0 break-words text-right text-sm font-semibold text-slate-950">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/** The label already says what is counted: "4 of 7 days". */
const short = (value: string) => value.replace(/^(\d+ of \d+ days).*$/, '$1');

export default async function InsightsPage() {
  const insights = await getInsightsData();

  if (!insights) {
    redirect('/onboarding');
  }

  const { dailyOverview, weeklyTrends } = insights;
  const hasMeals = weeklyTrends.chart.some((day) => day.calories > 0);

  const today = [
    ['Calories', `${dailyOverview.caloriesEaten}`],
    ['Protein', `${dailyOverview.proteinProgress.current} of ${dailyOverview.proteinProgress.goal}g`],
    ['Meals', `${dailyOverview.mealsLogged}`],
    ['Food sources', dailyOverview.trustCoverage.summary],
    ['Macro balance', dailyOverview.macroBalance],
  ] as const;

  const week = [
    ['Days logged', short(weeklyTrends.loggingDays)],
    ['Near calorie target', short(weeklyTrends.calorieConsistency)],
    ['Near protein target', short(weeklyTrends.proteinConsistency)],
    ['Consistency score', weeklyTrends.consistencyScore],
    ['Average calories', weeklyTrends.averageCalories.replace(' avg calories', '')],
    ['Average protein', weeklyTrends.averageProtein.replace(' avg protein', '')],
    ['Calorie trend', weeklyTrends.calorieTrend],
    ['Protein trend', weeklyTrends.proteinTrend],
    ['Pace', weeklyTrends.averageMealsPerDay],
    ['Most logged', weeklyTrends.topMealType.replace(' is your most-logged meal', '')],
    ['Food sources', weeklyTrends.sources],
  ] as const;

  return (
    <div className="app-page app-screen-wide flex min-w-0 flex-col gap-5 py-6 md:gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="mm-title md:text-[2rem]">Insights</h1>
          <p className="mt-1 max-w-xl text-sm mm-secondary">Patterns from the meals you’ve saved.</p>
        </div>
        {hasMeals ? (
          <Link href="/history" className="mm-link text-sm">
            Review history
          </Link>
        ) : null}
      </header>

      {hasMeals ? (
        <>
          <section className="app-card min-w-0 rounded-[24px] p-5 md:p-6" aria-labelledby="insights-chart-heading">
            <h2 id="insights-chart-heading" className="mm-headline mb-4">Calories vs goal</h2>
            <TrendChartPanel data={weeklyTrends.chart} />
          </section>
          <div className="grid min-w-0 gap-5 md:gap-6 lg:grid-cols-2">
            <FactList title="This week" facts={week} />
            <FactList title="Today" facts={today} />
          </div>
        </>
      ) : (
        <section className="app-card min-w-0 rounded-[24px] p-5 md:p-6">
          <p className="text-[0.9375rem] font-semibold text-slate-950">No meals in the last 7 days</p>
          <p className="mt-1 max-w-xl text-sm leading-6 mm-secondary">
            Averages and your calorie chart start with the first meal. A consistency score needs 3 logged days.
          </p>
          <Link href="/logger" className="app-button-primary mt-4 inline-flex items-center gap-2 px-5 text-[0.9375rem] font-semibold">
            <Plus className="h-4 w-4" aria-hidden="true" />
            Log a meal
          </Link>
        </section>
      )}
    </div>
  );
}
