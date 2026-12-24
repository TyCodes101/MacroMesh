import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { guestSessionCookieName } from '@/lib/auth-session';
import { cookieMintRetryAfter } from '@/lib/rate-limit/cookie';

/**
 * The iOS app identifies itself with its own native session token (Bearer), created by POST /api/session/guest
 * when GET /api/session finds no user. Minting a cookie guest for those requests would answer that check with a
 * throwaway cookie user, so the app would never get a token: its data would ride on a cookie, and guest-to-Apple
 * account migration (which needs the token) would fail.
 */
function isNativeClientRequest(request: NextRequest) {
  return request.headers.get('x-calorie-compass-client')?.toLowerCase() === 'ios'
    || /^Bearer\s+\S/i.test(request.headers.get('authorization') ?? '')
    || Boolean(request.headers.get('x-calorie-compass-native-session')?.trim());
}

/** No saved record has an address like this: a zero byte (which Postgres refuses) or a broken % sequence. */
function isJunkAddress({ pathname, search }: { pathname: string; search: string }) {
  if (/%00/.test(pathname + search)) return true;
  try {
    decodeURIComponent(pathname);
    return false;
  } catch {
    return true;
  }
}

/**
 * Another website sending a form here. Browsers leave the guest cookie off such a request but still accept a new one
 * from the answer, so minting a guest would replace the only key to that person's saved meals.
 */
function isWriteFromAnotherSite(request: NextRequest) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return false;
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'cross-site';
  // Safari before 16.4 sends only Origin.
  const origin = request.headers.get('origin');
  if (!origin) return false;
  return !URL.canParse(origin) || new URL(origin).host !== (request.headers.get('host') ?? request.nextUrl.host);
}

function setGuestCookie(response: NextResponse, value: string) {
  response.cookies.set({
    name: guestSessionCookieName,
    value,
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 365,
  });
}

export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith('/api/') && isJunkAddress(request.nextUrl)) {
    return NextResponse.json({ error: "We couldn't find that." }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }
  if (isWriteFromAnotherSite(request)) {
    return NextResponse.json({ error: 'Open MacroMesh to do that.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  if (request.nextUrl.pathname === '/api/version' || request.nextUrl.pathname === '/api/session/guest' || request.nextUrl.pathname === '/api/events'
    || isNativeClientRequest(request)) {
    return NextResponse.next();
  }
  const currentSessionId = request.cookies.get(guestSessionCookieName)?.value;
  if (currentSessionId) {
    const response = NextResponse.next();
    // Opening a page keeps the guest signed in for another year, or someone who logs every day loses it all on day 365.
    if (request.headers.get('sec-fetch-dest') === 'document') setGuestCookie(response, currentSessionId);
    return response;
  }
  const retryAfterSeconds = cookieMintRetryAfter(request.headers);
  if (retryAfterSeconds) {
    if (!request.nextUrl.pathname.startsWith('/api/')) return NextResponse.next();
    return NextResponse.json({ error: 'Too many new sessions. Try again in a moment.', retryAfterSeconds }, {
      status: 429,
      headers: { 'Retry-After': String(retryAfterSeconds), 'Cache-Control': 'no-store' },
    });
  }

  // First visit: mint the guest session and also put it on the incoming request, so server components rendering
  // this same request resolve the new guest instead of seeing "no session".
  const sessionId = crypto.randomUUID();
  request.cookies.set(guestSessionCookieName, sessionId);
  const response = NextResponse.next({ request: { headers: request.headers } });
  setGuestCookie(response, sessionId);

  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)'],
};
