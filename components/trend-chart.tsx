'use client';

import { Bar, BarChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

export type TrendPoint = {
  date: string;
  calories: number;
  goal: number;
};

function dayName(date: string, weekday: 'short' | 'long') {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', { weekday, timeZone: 'UTC' });
}

const axisTick = { fill: 'var(--muted-foreground)', fontSize: 12 };

/** Calories for each of the last seven days, with the daily goal as a dashed line. */
export function TrendChart({ data }: { data: TrendPoint[] }) {
  const goal = data[0]?.goal ?? 0;
  const summary = data.map((day) => `${dayName(day.date, 'long')} ${Math.round(day.calories)}`).join(', ');

  return (
    <div>
      <div className="h-56 w-full min-w-0" role="img" aria-label={`Calories by day against a goal of ${goal}: ${summary}`}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} margin={{ top: 8, right: 0, left: 0, bottom: 0 }} accessibilityLayer={false}>
            <CartesianGrid stroke="var(--separator)" vertical={false} />
            <XAxis dataKey="date" tickFormatter={(value: string) => dayName(value, 'short')} tick={axisTick} axisLine={false} tickLine={false} interval={0} />
            <YAxis
              width={44}
              tick={axisTick}
              tickFormatter={(value: number) => value.toLocaleString('en-US')}
              axisLine={false}
              tickLine={false}
              domain={[0, (highest: number) => Math.max(highest, goal)]}
            />
            <Tooltip
              cursor={{ fill: 'var(--separator)' }}
              labelFormatter={(value) => dayName(String(value), 'long')}
              formatter={(value) => [`${Math.round(Number(value)).toLocaleString('en-US')} cal`, 'Logged']}
              contentStyle={{ backgroundColor: 'var(--surface)', borderColor: 'var(--border)', borderRadius: 10, color: 'var(--foreground)' }}
              itemStyle={{ color: 'var(--foreground)' }}
            />
            <Bar dataKey="calories" fill="var(--mm-accent)" radius={[6, 6, 0, 0]} maxBarSize={36} isAnimationActive={false} />
            <ReferenceLine y={goal} stroke="var(--muted-foreground)" strokeDasharray="5 5" />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <p className="mm-numeric mt-2 flex items-center gap-2 text-[0.8125rem] mm-secondary">
        <span className="w-5 border-t border-dashed" style={{ borderColor: 'currentColor' }} aria-hidden="true" />
        Daily goal: {goal.toLocaleString('en-US')} cal
      </p>
    </div>
  );
}
