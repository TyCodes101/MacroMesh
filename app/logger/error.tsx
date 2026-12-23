'use client';

import { RouteErrorState } from '@/components/route-error-state';

export default function LoggerError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <RouteErrorState
      title="The logger needs another try"
      description="We could not load the meal review flow cleanly. Retry and you should be able to keep logging without losing your place."
      onRetry={retry}
    />
  );
}
