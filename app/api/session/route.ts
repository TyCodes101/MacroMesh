import { NextResponse } from 'next/server';

import { buildAccountFoundationSnapshot, getPreferredUserName, isGuestUser } from '@/lib/auth-session';
import { nativeSessionsWereErased, readNativeSessionTokenFromRequest } from '@/lib/auth/native-session';
import { getCurrentUserWithProfile } from '@/lib/current-user';
import { apiFailure, log } from '@/lib/observability/log';

export async function GET(request: Request) {
  const user = await getCurrentUserWithProfile().catch(() => undefined);
  // Not "no user": the app would answer that by starting a new, empty guest.
  if (user === undefined) return apiFailure('/api/session');
  if (!user && await readNativeSessionTokenFromRequest(request)) {
    const erased = await nativeSessionsWereErased().catch(() => undefined);
    if (erased === undefined) return apiFailure('/api/session');
    if (erased) {
      log.error('session.store_erased', { route: '/api/session' });
      return NextResponse.json({
        error: "We can't reach your saved meals right now. Please try again later.",
        code: 'SESSIONS_UNAVAILABLE',
      }, { status: 503, headers: { 'Retry-After': '300' } });
    }
  }
  const account = buildAccountFoundationSnapshot(user);

  return NextResponse.json({
    account,
    user: user
      ? {
          id: user.id,
          name: getPreferredUserName(user),
          mode: isGuestUser(user) ? 'guest' : 'account',
        }
      : null,
  });
}
