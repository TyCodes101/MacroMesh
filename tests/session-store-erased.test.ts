import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ user: vi.fn(), findFirst: vi.fn() }));
vi.mock('@/lib/current-user', () => ({ getCurrentUserWithProfile: mocks.user }));
vi.mock('@/lib/prisma', () => ({ prisma: { nativeSession: { findFirst: mocks.findFirst } } }));

import { GET } from '@/app/api/session/route';
import { nativeSessionsWereErased } from '@/lib/auth/native-session';

const open = (headers: Record<string, string> = { authorization: 'Bearer saved-token' }) =>
  GET(new Request('http://localhost/api/session', { headers }));

beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv('VERCEL_ENV', 'production');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.user.mockResolvedValue(null);
});

describe('opening the iPhone app when its session is not in the database', () => {
  it('does not tell the app to start over when every older session is gone', async () => {
    mocks.findFirst.mockResolvedValue(null);
    const response = await open();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ code: 'SESSIONS_UNAVAILABLE' });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('session.store_erased'));
  });

  it('lets a deleted account start over while other sessions are still there', async () => {
    mocks.findFirst.mockResolvedValue({ id: 'someone-else' });
    const response = await open();
    expect(response.status).toBe(200);
    expect((await response.json()).user).toBeNull();
  });

  it('fails instead of guessing when the check itself fails', async () => {
    mocks.findFirst.mockRejectedValue(new Error('database unavailable'));
    expect((await open()).status).toBe(500);
  });

  it('skips the check for a new phone and for a session that works', async () => {
    expect((await open({})).status).toBe(200);
    mocks.user.mockResolvedValue({ id: 'user_1', name: 'Guest', demo: true, email: null });
    expect((await open()).status).toBe(200);
    expect(mocks.findFirst).not.toHaveBeenCalled();
  });

  it('only looks for a wipe in production, and can be turned off for a planned fresh start', async () => {
    mocks.findFirst.mockResolvedValue(null);
    await expect(nativeSessionsWereErased({ env: { VERCEL_ENV: 'production' } })).resolves.toBe(true);
    await expect(nativeSessionsWereErased({ env: { VERCEL_ENV: 'production', DATABASE_STARTED_FRESH: '1' } })).resolves.toBe(false);
    await expect(nativeSessionsWereErased({ env: { VERCEL_ENV: 'preview' } })).resolves.toBe(false);
    await expect(nativeSessionsWereErased({ env: {} })).resolves.toBe(false);
  });
});
