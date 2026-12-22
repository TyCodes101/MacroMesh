import { guardRoute } from '@/lib/rate-limit/route';
import { NextResponse } from 'next/server';

import { migrateGuestDataToAccount, readGuestSessionIdFromRequest } from '@/lib/account-lifecycle';
import { getNativeAccountSessionFromRequest } from '@/lib/auth/native-session';
import { logWriteFailure } from '@/lib/persistence';

function nativeSessionErrorResponse(result: Extract<Awaited<ReturnType<typeof getNativeAccountSessionFromRequest>>, { ok: false }>) {
  return NextResponse.json(
    {
      ok: false,
      code: result.code,
      error: result.error,
    },
    { status: result.status },
  );
}

export async function POST(request: Request) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;

  try {
    return await migrate(request);
  } catch (error) {
    logWriteFailure('guest.migrate', error);
    return NextResponse.json(
      { ok: false, code: 'GUEST_DATA_MIGRATION_FAILED', error: "We couldn't move your guest meals right now. Please try again." },
      { status: 503 },
    );
  }
}

async function migrate(request: Request) {
  const nativeSession = await getNativeAccountSessionFromRequest(request);
  if (!nativeSession.ok) {
    return nativeSessionErrorResponse(nativeSession);
  }

  const result = await migrateGuestDataToAccount({
    guestSessionId: readGuestSessionIdFromRequest(request),
    accountUserId: nativeSession.session.userId,
  });

  return NextResponse.json({
    ok: true,
    code: result.status === 'migrated' ? 'GUEST_DATA_MIGRATION_COMPLETED' : 'GUEST_DATA_MIGRATION_SKIPPED',
    result,
  });
}
