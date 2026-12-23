import type { CSSProperties } from 'react';

export type TrendPoint = {
  date: string;
  calories: number;
  goal: number;
};

const barSpace = 144;
/** Room above the tallest bar for its number. */
const numberSpace = 24;

function dayName(date: string, weekday: 'short' | 'long') {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { weekday, timeZone: 'UTC' });
}

/** Calories for each of the last seven days, drawn like the week in History, with the daily goal as a dashed line. */
export function TrendChart({ data }: { data: TrendPoint[] }) {
  const goal = data[0]?.goal ?? 0;
  const highest = Math.max(goal, ...data.map((day) => day.calories), 1);

  return (
    <figure>
      <ol className="week-bars mt-5" style={{ paddingTop: numberSpace }}>
        {goal ? <li className="week-goal" style={{ top: numberSpace + barSpace * (1 - goal / highest) }} aria-hidden="true" /> : null}
        {data.map((day, index) => (
          <li key={day.date} className="week-bar">
            <span className="week-bar-space week-bar-space-numbered">
              {day.calories ? <span className="week-bar-number mm-numeric" aria-hidden="true">{Math.round(day.calories).toLocaleString('en-US')}</span> : null}
              <span className="week-bar-fill" style={{ height: day.calories ? Math.max(6, (barSpace * day.calories) / highest) : 3, '--i': index } as CSSProperties} />
            </span>
            <span aria-hidden="true">{dayName(day.date, 'short')}</span>
            <span className="sr-only">{dayName(day.date, 'long')}{day.calories ? `, ${Math.round(day.calories).toLocaleString('en-US')} calories` : ', no meals'}</span>
          </li>
        ))}
      </ol>
      {goal ? <figcaption className="mm-numeric mt-4 text-sm mm-secondary">Dashed line is your {goal.toLocaleString('en-US')} goal</figcaption> : null}
    </figure>
  );
}
