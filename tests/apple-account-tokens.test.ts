import { generateKeyPairSync } from 'node:crypto';
import { afterEach, expect, it, vi } from 'vitest';

import { appleTokenRevocationConfigured, revokeAppleRefreshToken } from '@/lib/auth/apple-account-tokens';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('revokes the refresh token and tolerates an Apple outage', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  vi.stubEnv('APPLE_TEAM_ID', 'test-team');
  vi.stubEnv('APPLE_SIGNIN_KEY_ID', 'test-key');
  vi.stubEnv('APPLE_SIGNIN_CLIENT_ID', 'com.example.test');
  vi.stubEnv('APPLE_SIGNIN_PRIVATE_KEY', privateKey.export({ format: 'pem', type: 'pkcs8' }).toString());
  const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
  vi.stubGlobal('fetch', request);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await expect(revokeAppleRefreshToken('mock-refresh-token')).resolves.toBeUndefined();
  const [url, init] = request.mock.calls[0];
  expect(url).toBe('https://appleid.apple.com/auth/revoke');
  expect(init?.method).toBe('POST');
  expect(Object.fromEntries(init?.body as URLSearchParams)).toMatchObject({
    client_id: 'com.example.test',
    token: 'mock-refresh-token',
    token_type_hint: 'refresh_token',
  });
});

it('skips revocation when Apple credentials are missing', async () => {
  vi.stubEnv('APPLE_TEAM_ID', '');
  const request = vi.fn<typeof fetch>();
  vi.stubGlobal('fetch', request);
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await expect(revokeAppleRefreshToken('mock-refresh-token')).resolves.toBeUndefined();
  expect(request).not.toHaveBeenCalled();
});

it('reports whether token revocation is configured', () => {
  for (const name of ['APPLE_TEAM_ID', 'APPLE_SIGNIN_KEY_ID', 'APPLE_SIGNIN_CLIENT_ID', 'APPLE_SIGNIN_PRIVATE_KEY']) vi.stubEnv(name, 'set');
  expect(appleTokenRevocationConfigured()).toBe(true);
  vi.stubEnv('APPLE_SIGNIN_PRIVATE_KEY', ' ');
  expect(appleTokenRevocationConfigured()).toBe(false);
});
