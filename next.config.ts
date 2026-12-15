import type { NextConfig } from 'next';
import { withSentryConfig } from '@sentry/nextjs/config';

// Baseline browser hardening for every route. No CSP yet: Next's inline bootstrap scripts need a nonce setup first.
const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=(), usb=()' },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
  // Stop `next dev` from re-adding its generic "read the Next.js docs before any code" block to AGENTS.md.
  // AGENTS.md carries a scoped version of that rule instead.
  agentRules: false,
  typescript: {
    // Next 16.4+ type-checks every file tsconfig includes. Keep the production build gate on app code;
    // test files are checked by Vitest and have their own (looser) fixture typings.
    tsconfigPath: 'tsconfig.build.json',
  },
};

const sentryEnabled = Boolean(process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN);
export default sentryEnabled ? withSentryConfig(nextConfig, {
  authToken: process.env.SENTRY_AUTH_TOKEN,
  sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
  silent: true,
}) : nextConfig;
