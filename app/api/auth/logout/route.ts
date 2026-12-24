import { NextResponse } from 'next/server';

import { apiFailure } from '@/lib/observability/log';

import { readNativeSessionTokenFromRequest, revokeNativeSessionToken } from '@/lib/auth/native-session';

export async function POST(request: Request) {
  const sessionToken = await readNativeSessionTokenFromRequest(request);
  const result = await revokeNativeSessionToken(sessionToken).catch(() => null);
  // The token still works, so never report a sign-out that did not happen.
  if (!result) return apiFailure('/api/auth/logout');

  if (result.revoked) {
    return NextResponse.json({
      ok: true,
      mode: 'guest',
      code: 'NATIVE_SESSION_REVOKED',
      revoked: true,
      message: 'Native account session was signed out. Guest mode remains available.',
    });
  }

  if (result.reason === 'not_found' || result.reason === 'already_revoked') {
    return NextResponse.json({
      ok: true,
      mode: 'guest',
      code: 'NATIVE_SESSION_NOT_FOUND',
      revoked: false,
      message: 'No active native account session was found. Guest mode remains available.',
    });
  }

  return NextResponse.json({
    ok: true,
    mode: 'guest',
    code: 'NATIVE_LOGOUT_GUEST_MODE',
    revoked: false,
    message: 'No native account session is active. Guest mode remains available.',
  });
}
