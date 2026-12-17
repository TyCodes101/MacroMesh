import type { Instrumentation } from 'next';

export async function register() {
  if (process.env.SENTRY_DSN) await import('./sentry.server.config');
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const [{ installOpenAIUsageTracking }, { sharedCounterStore }, { after }] = await Promise.all([
      import('./lib/observability/openai-usage'),
      import('./lib/rate-limit/store'),
      import('next/server'),
    ]);
    // Spend counters need a database or Redis; without either, usage is still logged.
    installOpenAIUsageTracking(
      () => (process.env.DATABASE_URL || process.env.UPSTASH_REDIS_REST_URL ? sharedCounterStore() : null),
      (work) => {
        try {
          // Keeps the function alive until the spend counters are written.
          after(() => work);
        } catch {
          // Outside a request (build, scripts) there is nothing to extend.
        }
      },
    );
    // Test sweeps only (never on Vercel): answer OpenAI and provider calls from a recorded store so runs cost $0.
    // Installed outside the usage tracker, so replayed answers aren't counted as spend.
    if (process.env.MACROMESH_REPLAY) (await import('./lib/testing/replay-fetch')).installReplayFetch();
  }
}

export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (!process.env.SENTRY_DSN) return;
  const { captureRequestError } = await import('@sentry/nextjs');
  captureRequestError(error, request, context);
};
