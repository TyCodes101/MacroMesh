import { guardRoute } from '@/lib/rate-limit/route';
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';

import { deleteNativeAccount } from '@/lib/account-lifecycle';
import { buildGuestUserEmail, guestSessionCookieName, isGuestUser } from '@/lib/auth-session';
import { getNativeAccountSessionFromRequest } from '@/lib/auth/native-session';
import { getCurrentUserWithProfile } from '@/lib/current-user';

export async function DELETE(request: Request) {
  const limited = await guardRoute(request, 'write');
  if (limited) return limited;

  try {
    const nativeCredentials = request.headers.has('authorization')
      || request.headers.has('x-calorie-compass-native-session')
      || request.headers.get('content-type')?.toLowerCase().includes('application/json');
    if (!nativeCredentials) {
      if (request.headers.get('origin') !== new URL(request.url).origin) {
        return NextResponse.json({ ok: false, error: 'Open Profile to delete your guest data.' }, { status: 403 });
      }
      const cookie = (await cookies()).get(guestSessionCookieName)?.value;
      const user = cookie ? await getCurrentUserWithProfile() : null;
      if (!cookie || !user || !isGuestUser(user) || user.email !== buildGuestUserEmail(cookie)) {
        return NextResponse.json({ ok: false, code: 'GUEST_SESSION_REQUIRED' }, { status: 403 });
      }
      const result = await deleteNativeAccount({ accountUserId: user.id, guestOnly: true });
      if (!result) return NextResponse.json({ ok: false, code: 'GUEST_SESSION_REQUIRED' }, { status: 403 });
      const response = NextResponse.json({ ok: true, code: 'GUEST_DATA_DELETED', ...result });
      response.cookies.delete(guestSessionCookieName);
      return response;
    }
    const session = await getNativeAccountSessionFromRequest(request);
    if (!session.ok) {
      return NextResponse.json({ ok: false, code: session.code, error: session.error }, { status: session.status });
    }
    if (!isGuestUser(session.user)) {
      return NextResponse.json({
        ok: false, code: 'GUEST_SESSION_REQUIRED', error: 'Use Delete account in Profile.',
      }, { status: 403 });
    }

    const result = await deleteNativeAccount({ accountUserId: session.session.userId, guestOnly: true });
    if (!result) {
      return NextResponse.json({
        ok: false, code: 'GUEST_SESSION_REQUIRED', error: 'Refresh your session and try again.',
      }, { status: 403 });
    }

    return NextResponse.json({ ok: true, code: 'GUEST_DATA_DELETED', ...result });
  } catch {
    return NextResponse.json({
      ok: false, code: 'GUEST_DELETE_FAILED', error: 'We couldn’t delete your data. Try again.',
    }, { status: 500 });
  }
}
