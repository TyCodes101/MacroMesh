import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HistoryClient } from '@/components/history-client';
import { averageCalories, buildHistoryWeek, formatWeekTitle } from '@/components/history-week';

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
});

const meal = (title: string, totalCalories: number) => ({
  id: title, title, mealType: 'lunch', time: '2026-12-20T17:00:00.000Z', totalCalories,
  totalProtein: 20, totalCarbs: 30, totalFat: 10, trustedCount: 1, estimatedCount: 0,
});

describe('history client', () => {
  it('averages a week over the days with meals', () => {
    const days = buildHistoryWeek([{ date: '2026-12-20', meals: [meal('a', 600), meal('b', 400)] }, { date: '2026-12-18', meals: [meal('c', 500)] }], '2026-12-22');
    expect(days.map((day) => day.calories)).toEqual([0, 0, 500, 0, 1000, 0, 0]);
    expect(averageCalories(days)).toBe(750);
    expect(averageCalories(buildHistoryWeek([], '2026-12-22'))).toBeNull();
  });

  it('names a week inside one month and across two', () => {
    expect(formatWeekTitle('2026-12-16', '2026-12-22')).toBe('Dec 16 to 22');
    expect(formatWeekTitle('2026-11-28', '2026-12-04')).toBe('Nov 28 to Dec 4');
  });

  it('opens on today, shows a day when its bar is tapped, and moves by week', () => {
    render(<HistoryClient today="2026-12-22" calorieGoal={2200} initialFavorites={[]}
      initialHistory={[{ date: '2026-12-20', meals: [meal('Chicken bowl', 440)] }, { date: '2026-12-10', meals: [meal('Oatmeal', 320)] }]} />);
    expect(screen.getByText('Nothing logged this day.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next week' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Sun, December 20, 440 calories' }));
    expect(screen.getByText('Chicken bowl')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(screen.getByText('Oatmeal')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous week' })).toBeDisabled();
  });

  it('goes back past the loaded weeks to the last older day with a meal', () => {
    render(<HistoryClient today="2026-12-22" olderDay="2026-10-03" initialFavorites={[]} initialHistory={[]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Previous week' }));
    expect(push).toHaveBeenCalledWith('/history?day=2026-10-03', { scroll: false });
  });

  it('says why a delete failed inside the dialog, where it can be seen', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ error: 'Try deleting that again.' }, { status: 500 })));
    render(<HistoryClient today="2026-12-20" initialFavorites={[]} initialHistory={[{ date: '2026-12-20', meals: [meal('Chicken bowl', 440)] }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete', hidden: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete meal' }));
    expect(await within(screen.getByRole('dialog')).findByText('Try deleting that again.')).toBeInTheDocument();
    expect(screen.getByText('Chicken bowl')).toBeInTheDocument();
  });

  it('labels a saved meal with its source counts and prints its time in the given zone', () => {
    render(<HistoryClient timeZone="America/New_York" initialFavorites={[]} initialHistory={[{ date: '2026-12-20', meals: [{
      id: 'm1', title: 'Eggs and toast', mealType: 'dinner', time: '2026-12-21T01:05:00.000Z', totalCalories: 300,
      totalProtein: 20, totalCarbs: 30, totalFat: 10, trustedCount: 1, estimatedCount: 1,
    }] }]} />);
    expect(screen.getByText('1 matched, 1 estimated')).toBeInTheDocument();
    expect(screen.queryByText('Verified')).not.toBeInTheDocument();
    expect(screen.getByText('8:05 PM')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sunday, December 20' })).toBeInTheDocument();
  });

  it('does not show the offline banner when navigator is stale but the app can reach production assets', async () => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 200 })));

    render(<HistoryClient initialHistory={[]} initialFavorites={[]} />);

    await waitFor(() => expect(screen.queryByText(/you are offline right now/i)).not.toBeInTheDocument());
  });

  it('shows the offline banner only after network confirmation fails', async () => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    render(<HistoryClient initialHistory={[]} initialFavorites={[]} />);

    expect(await screen.findByText(/you are offline right now/i)).toBeInTheDocument();
  });
});
