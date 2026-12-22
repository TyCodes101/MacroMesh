'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';

import type { MealHistoryGroup } from '@/lib/history';

const oneDay = 86_400_000;
const barSpace = 144;

export function shiftDay(day: string, days: number) {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * oneDay).toISOString().slice(0, 10);
}

function dayLabel(day: string, options: Intl.DateTimeFormatOptions) {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-US', { ...options, timeZone: 'UTC' });
}

export type HistoryWeekDay = { date: string; calories: number; mealCount: number };

/** The seven days ending on `lastDay`, oldest first. */
export function buildHistoryWeek(history: MealHistoryGroup[], lastDay: string): HistoryWeekDay[] {
  const mealsByDay = new Map(history.map((group) => [group.date, group.meals]));
  return Array.from({ length: 7 }, (_, index) => {
    const date = shiftDay(lastDay, index - 6);
    const meals = mealsByDay.get(date) ?? [];
    return { date, calories: Math.round(meals.reduce((sum, meal) => sum + meal.totalCalories, 0)), mealCount: meals.length };
  });
}

/** Averaged over the days with meals, so a day nobody logged doesn't pull the number down. */
export function averageCalories(days: HistoryWeekDay[]) {
  const logged = days.filter((day) => day.calories > 0);
  return logged.length ? Math.round(logged.reduce((sum, day) => sum + day.calories, 0) / logged.length) : null;
}

export function formatWeekTitle(first: string, last: string) {
  const sameMonth = first.slice(0, 7) === last.slice(0, 7);
  return `${dayLabel(first, { month: 'short', day: 'numeric' })} to ${dayLabel(last, sameMonth ? { day: 'numeric' } : { month: 'short', day: 'numeric' })}`;
}

export function HistoryWeek({
  days,
  goal,
  selectedDay,
  onSelectDay,
  onEarlier,
  onLater,
}: {
  days: HistoryWeekDay[];
  goal: number | null;
  selectedDay: string;
  onSelectDay: (day: string) => void;
  /** Left out when there is no earlier or later week to show. */
  onEarlier?: () => void;
  onLater?: () => void;
}) {
  const average = averageCalories(days);
  const highest = Math.max(goal ?? 0, ...days.map((day) => day.calories), 1);
  const arrow = 'grid h-11 w-11 place-items-center rounded-full disabled:opacity-30';

  return (
    <section aria-labelledby="history-week-heading">
      <div className="-mr-2.5 flex items-center">
        <h2 id="history-week-heading" className="flex-1 text-xl font-semibold">{formatWeekTitle(days[0].date, days[6].date)}</h2>
        <button type="button" className={arrow} aria-label="Previous week" disabled={!onEarlier} onClick={onEarlier}>
          <ChevronLeft className="h-6 w-6" aria-hidden="true" />
        </button>
        <button type="button" className={arrow} aria-label="Next week" disabled={!onLater} onClick={onLater}>
          <ChevronRight className="h-6 w-6" aria-hidden="true" />
        </button>
      </div>

      <p className="mt-1 flex min-h-12 flex-wrap items-baseline gap-x-2.5">
        {average === null ? null : <span className="mm-numeric text-[2.875rem] font-bold leading-none">{average.toLocaleString('en-US')}</span>}
        <span className="text-[1.0625rem] mm-secondary">{average === null ? 'No meals this week' : 'calories a day'}</span>
      </p>

      <div className="week-bars mt-5">
        {goal ? <div className="week-goal" style={{ top: barSpace * (1 - goal / highest) }} aria-hidden="true" /> : null}
        {days.map((day) => (
          <button
            key={day.date}
            type="button"
            className="week-bar"
            aria-pressed={day.date === selectedDay}
            aria-label={`${dayLabel(day.date, { weekday: 'long', month: 'long', day: 'numeric' })}, ${day.mealCount ? `${day.calories.toLocaleString('en-US')} calories` : 'no meals'}`}
            onClick={() => onSelectDay(day.date)}
          >
            <span className="week-bar-space">
              <span className="week-bar-fill" style={{ height: day.calories ? Math.max(6, (barSpace * day.calories) / highest) : 3 }} />
            </span>
            {dayLabel(day.date, { weekday: 'short' })}
          </button>
        ))}
      </div>
      {goal ? <p className="mm-numeric mt-3 text-sm mm-secondary">Dashed line is your {goal.toLocaleString('en-US')} goal</p> : null}
    </section>
  );
}
