import { NextResponse } from 'next/server';
import { guardRoute } from '@/lib/rate-limit/route';

import { accountExportResponse } from '@/lib/account-export-response';
import { apiFailure } from '@/lib/observability/log';
import { logWriteFailure } from '@/lib/persistence';

import { exportNativeAccountData } from '@/lib/account-lifecycle';
import { getNativeAccountSessionFromRequest } from '@/lib/auth/native-session';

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

export async function GET(request: Request) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;

  const nativeSession = await getNativeAccountSessionFromRequest(request).catch(() => null);
  if (!nativeSession) return apiFailure('/api/account/native/export');
  if (!nativeSession.ok) {
    return nativeSessionErrorResponse(nativeSession);
  }

  try {
    const payload = await exportNativeAccountData({ accountUserId: nativeSession.session.userId });
    if (!payload) {
      return NextResponse.json(
        {
          ok: false,
          code: 'NATIVE_ACCOUNT_NOT_FOUND',
          error: 'No native account was found for this session.',
        },
        { status: 404 },
      );
    }

    return accountExportResponse({
      ok: true,
      code: 'NATIVE_ACCOUNT_EXPORT_READY',
      ...payload,
    });
  } catch (error) {
    logWriteFailure('account.native.export', error, { userId: nativeSession.session.userId });
    return NextResponse.json(
      { ok: false, code: 'NATIVE_ACCOUNT_EXPORT_FAILED', error: 'We couldn’t export your data right now. Try again.' },
      { status: 500 },
    );
  }
}
