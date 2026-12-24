import { render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { NewDayRefresh } from '@/components/new-day-refresh';

const refresh = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

afterEach(() => vi.useRealTimers());

it('redraws an open tab once when the day changes', () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 23, 23, 30) });
  render(<NewDayRefresh />);
  window.dispatchEvent(new Event('focus'));
  expect(refresh).not.toHaveBeenCalled();

  vi.setSystemTime(new Date(2026, 11, 24, 8, 0));
  window.dispatchEvent(new Event('focus'));
  document.dispatchEvent(new Event('visibilitychange'));
  expect(refresh).toHaveBeenCalledTimes(1);
});
