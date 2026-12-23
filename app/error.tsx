'use client';

import { RouteErrorState } from '@/components/route-error-state';
import { useReportRenderError } from '@/lib/observability/client';

export default function RouteError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useReportRenderError(error);
  return (
    <RouteErrorState
      title="We hit a loading issue"
      description="The app could not finish this screen cleanly. A quick retry usually gets you back where you were."
      onRetry={retry}
    />
  );
}
