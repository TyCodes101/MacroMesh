'use client';

import { RouteErrorState } from '@/components/route-error-state';

export default function InsightsError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <RouteErrorState
      title="Insights could not load"
      description="Your nutrition data is still saved. Retry to rebuild the weekly pattern view."
      onRetry={retry}
    />
  );
}
