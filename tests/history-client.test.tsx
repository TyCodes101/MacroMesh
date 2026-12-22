import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HistoryClient, formatHistoryCounts } from '@/components/history-client';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
});

describe('history client copy helpers', () => {
  it('formats history counts without awkward plurals', () => {
    expect(formatHistoryCounts(0, 0)).toBe('0 favorites, 0 logged meals');
    expect(formatHistoryCounts(1, 1)).toBe('1 favorite, 1 logged meal');
    expect(formatHistoryCounts(2, 3)).toBe('2 favorites, 3 logged meals');
  });

  it('labels a saved meal with its source counts and prints its time in the given zone', () => {
    render(<HistoryClient timeZone="America/New_York" initialFavorites={[]} initialNotice={null} initialHistory={[{ date: '2026-12-20', meals: [{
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

    render(<HistoryClient initialHistory={[]} initialFavorites={[]} initialNotice={null} />);

    await waitFor(() => expect(screen.queryByText(/you are offline right now/i)).not.toBeInTheDocument());
  });

  it('shows the offline banner only after network confirmation fails', async () => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: false });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));

    render(<HistoryClient initialHistory={[]} initialFavorites={[]} initialNotice={null} />);

    expect(await screen.findByText(/you are offline right now/i)).toBeInTheDocument();
  });
});
