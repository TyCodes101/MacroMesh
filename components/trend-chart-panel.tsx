'use client';

import dynamic from 'next/dynamic';

import type { TrendPoint } from '@/components/trend-chart';

// Same height as the chart and its goal line, so nothing moves when it loads.
const TrendChart = dynamic(() => import('@/components/trend-chart').then((mod) => mod.TrendChart), {
  ssr: false,
  loading: () => <div className="h-[15.75rem] w-full rounded-[16px]" style={{ background: 'var(--surface-muted)' }} />,
});

export function TrendChartPanel({ data }: { data: TrendPoint[] }) {
  return <TrendChart data={data} />;
}
