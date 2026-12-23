'use client';

import { RouteErrorState } from '@/components/route-error-state';

export default function ProfileError({ retry }: { error: Error & { digest?: string }; retry: () => void }) {
  return (
    <RouteErrorState
      title="Profile settings could not load"
      description="Your saved profile is still intact. Retry to load settings again."
      onRetry={retry}
    />
  );
}
