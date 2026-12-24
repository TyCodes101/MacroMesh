import { render } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { NewDayRefresh } from '@/components/new-day-refresh';

const refresh = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  refresh.mockClear();
  document.cookie = 'mm_tz=; path=/; max-age=0';
});

const here = Intl.DateTimeFormat().resolvedOptions();
const travelTo = (timeZone: string) => vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({ ...here, timeZone });

it('redraws an open tab once when the day changes', () => {
  document.cookie = `mm_tz=${encodeURIComponent(here.timeZone)}; path=/`;
  vi.useFakeTimers({ now: new Date(2026, 11, 23, 23, 30) });
  render(<NewDayRefresh />);
  window.dispatchEvent(new Event('focus'));
  expect(refresh).not.toHaveBeenCalled();

  vi.setSystemTime(new Date(2026, 11, 24, 8, 0));
  window.dispatchEvent(new Event('focus'));
  document.dispatchEvent(new Event('visibilitychange'));
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('tells the server the time zone and redraws the first page once', () => {
  travelTo('America/New_York');
  render(<NewDayRefresh />);
  window.dispatchEvent(new Event('focus'));
  expect(document.cookie).toBe('mm_tz=America%2FNew_York');
  expect(refresh).toHaveBeenCalledTimes(1);
});

it('follows a laptop to another country, and puts back a cookie the browser dropped', () => {
  document.cookie = 'mm_tz=America%2FNew_York; path=/';
  travelTo('America/New_York');
  render(<NewDayRefresh />);
  expect(refresh).not.toHaveBeenCalled();

  travelTo('Asia/Tokyo');
  window.dispatchEvent(new Event('focus'));
  expect(document.cookie).toBe('mm_tz=Asia%2FTokyo');
  expect(refresh).toHaveBeenCalledTimes(1);

  document.cookie = 'mm_tz=; path=/; max-age=0';
  window.dispatchEvent(new Event('focus'));
  expect(document.cookie).toBe('mm_tz=Asia%2FTokyo');
  expect(refresh).toHaveBeenCalledTimes(1);
});
