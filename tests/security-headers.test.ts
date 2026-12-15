import { describe, expect, it } from 'vitest';

import nextConfig from '../next.config';

describe('security headers', () => {
  it('sends baseline hardening headers on every route', async () => {
    const rules = await nextConfig.headers!();
    const all = rules.find((rule) => rule.source === '/:path*');
    const keys = Object.fromEntries((all?.headers ?? []).map((header) => [header.key, header.value]));
    expect(keys['X-Content-Type-Options']).toBe('nosniff');
    expect(keys['X-Frame-Options']).toBe('DENY');
    expect(keys['Strict-Transport-Security']).toMatch(/max-age=\d+/);
    expect(keys['Referrer-Policy']).toBe('strict-origin-when-cross-origin');
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
