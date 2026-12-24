import { limits } from '@/lib/rate-limit/config';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';

import { guestSessionCookieName } from '@/lib/auth-session';
import { proxy } from '@/proxy';

describe('guest session proxy', () => {
  it('mints a guest session on first visit and forwards it to the same request', () => {
    const request = new NextRequest('https://example.test/history');
    const response = proxy(request);

    const minted = response.cookies.get(guestSessionCookieName)?.value;
    expect(minted).toMatch(/^[0-9a-f-]{36}$/);
    // The rewritten request headers carry the cookie so server components see the session immediately.
    expect(response.headers.get('x-middleware-request-cookie')).toContain(`${guestSessionCookieName}=${minted}`);
  });

  it('leaves an existing guest session alone', () => {
    const request = new NextRequest('https://example.test/history', {
      headers: { cookie: `${guestSessionCookieName}=existing-session` },
    });
    const response = proxy(request);

    expect(response.cookies.get(guestSessionCookieName)).toBeUndefined();
    expect(response.headers.get('x-middleware-request-cookie')).toBeNull();
  });

  it('renews the guest cookie for another year when a page is opened', () => {
    const response = proxy(new NextRequest('https://example.test/', {
      headers: { cookie: `${guestSessionCookieName}=existing-session`, 'sec-fetch-dest': 'document' },
    }));
    expect(response.cookies.get(guestSessionCookieName)).toMatchObject({ value: 'existing-session', maxAge: 31_536_000, httpOnly: true });
  });

  it('refuses a form sent from another website instead of replacing the guest session', () => {
    const post = (path: string, headers: Record<string, string>) =>
      proxy(new NextRequest(`https://example.test${path}`, { method: 'POST', headers: { host: 'example.test', ...headers } }));
    const senders: Record<string, string>[] = [{ 'sec-fetch-site': 'cross-site', 'sec-fetch-dest': 'document' }, { origin: 'https://evil.test' }, { origin: 'null' }];
    for (const headers of senders) {
      for (const path of ['/', '/history', '/api/session', '/api/profile/reset']) {
        const response = post(path, headers);
        expect(response.status).toBe(403);
        expect(response.cookies.get(guestSessionCookieName)).toBeUndefined();
      }
    }
    expect(post('/api/meals', { 'sec-fetch-site': 'same-origin', origin: 'https://example.test' }).status).toBe(200);
    expect(post('/api/meals', { origin: 'https://example.test' }).status).toBe(200);
    // The iPhone app and scripts send neither header.
    expect(post('/api/meals', { authorization: 'Bearer token' }).status).toBe(200);
    // Following a link from another site is an ordinary visit.
    const visit = proxy(new NextRequest('https://example.test/', { headers: { 'sec-fetch-site': 'cross-site' } }));
    expect(visit.status).toBe(200);
  });

  it('limits anonymous API cookie minting and returns the time to the next window', async () => {
    const request = () => new NextRequest('https://example.test/api/food-search', {
      headers: { 'x-forwarded-for': '192.0.2.199' },
    });
    for (let i = 0; i < limits.guestHour; i++) expect(proxy(request()).status).toBe(200);
    const denied = proxy(request());
    expect(denied.status).toBe(429);
    const body = await denied.json();
    expect(body.retryAfterSeconds).toBeGreaterThan(0);
    expect(body.retryAfterSeconds).toBeLessThanOrEqual(3600);
    expect(denied.headers.get('Retry-After')).toBe(String(body.retryAfterSeconds));
  });

  it.each([
    ['the iOS client header', { 'x-calorie-compass-client': 'ios' }],
    ['a native Bearer token', { authorization: 'Bearer native-token' }],
    ['the native session header', { 'x-calorie-compass-native-session': 'native-token' }],
  ])('does not mint a cookie guest for requests with %s', (_label, headers) => {
    const request = new NextRequest('https://example.test/api/session', { headers });
    const response = proxy(request);

    expect(response.cookies.get(guestSessionCookieName)).toBeUndefined();
    expect(response.headers.get('x-middleware-request-cookie')).toBeNull();
  });
});
