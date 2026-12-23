import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';

import { TrendChart } from '@/components/trend-chart';
import { getDashboardData } from '@/lib/dashboard';
import { countLabel } from '@/lib/food-amount';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Insights, MacroMesh' };

export default async function InsightsPage() {
  const dashboard = await getDashboardData();

  if (!dashboard) {
    redirect('/onboarding');
  }

  const { streaks, weeklyInsights, weeklyTrend } = dashboard;
  const facts = [
    ['Average protein', `${weeklyInsights.averageProtein} g`],
    ['Days near your protein goal', `${streaks.proteinGoalHitDaysThisWeek} of 7`],
    ['Days logged', `${weeklyInsights.daysLogged} of 7`],
    ['Current streak', countLabel(streaks.currentStreakDays, 'day')],
  ] as const;

  return (
    <div className="app-page app-screen flex min-w-0 flex-col gap-6 py-4 md:py-8">
      <h1 className="mm-title">Last 7 days</h1>

      {weeklyInsights.daysLogged ? (
        <>
          <section aria-label="Calories by day">
            <p className="flex flex-wrap items-baseline gap-x-2.5">
              <span className="mm-numeric text-[2.875rem] font-bold leading-none">{weeklyInsights.averageCalories.toLocaleString('en-US')}</span>
              <span className="text-[1.0625rem] mm-secondary">calories a day</span>
            </p>
            <TrendChart data={weeklyTrend} />
          </section>
          <dl className="app-section mm-list">
            {facts.map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-4 py-3.5">
                <dt>{label}</dt>
                <dd className="mm-numeric shrink-0 font-medium">{value}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <section>
          <p className="leading-6 mm-secondary">No meals in the last 7 days.</p>
          <Link href="/logger" className="app-button-primary mt-4 inline-flex items-center px-5 font-semibold">
            Log a meal
          </Link>
        </section>
      )}
    </div>
  );
}
