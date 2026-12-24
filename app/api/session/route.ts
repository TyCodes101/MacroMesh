import { NextResponse } from 'next/server';

import { buildAccountFoundationSnapshot, getPreferredUserName, isGuestUser } from '@/lib/auth-session';
import { getCurrentUserWithProfile } from '@/lib/current-user';
import { apiFailure } from '@/lib/observability/log';

export async function GET() {
  const user = await getCurrentUserWithProfile().catch(() => undefined);
  // Not "no user": the app would answer that by starting a new, empty guest.
  if (user === undefined) return apiFailure('/api/session');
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
