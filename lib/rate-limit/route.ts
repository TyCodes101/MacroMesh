import { buildGuestUserEmail, guestSessionCookieName } from '@/lib/auth-session';
import { getServerOpenAIApiKey } from '@/lib/ai/runtimeConfig';
import { rateIdentity } from './identity';
import { limitRequest, type Policy } from './policy';

export async function accountForLimit(request: Request) {
  if (!process.env.DATABASE_URL || process.env.NODE_ENV === 'test') return null;
  try {
    const token = request.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim()
      || request.headers.get('x-calorie-compass-native-session')?.trim();
    const native = token ? await (await import('@/lib/auth/native-session')).getUserForNativeSessionToken(token) : null;
    if (native) return native.id;
    const cookie = request.headers.get('cookie')?.split(';').map((entry) => entry.trim())
      .find((entry) => entry.startsWith(guestSessionCookieName + '='));
    const guest = cookie?.slice(guestSessionCookieName.length + 1);
    if (!guest || !/^[\da-f-]{36}$/i.test(guest)) return null;
    const { prisma } = await import('@/lib/prisma');
    const user = await prisma.user.findUnique({ where: { email: buildGuestUserEmail(guest) }, select: { id: true } });
    return user?.id ?? null;
  } catch {
    return null;
  }
}

/** `knownAccount` skips the account lookup when the route has already loaded the user. */
export async function guardRoute(request: Request, policy: Policy, budgetCost = 1, knownAccount?: string) {
  if (policy === 'ai' && !getServerOpenAIApiKey()) return null;
  const account = policy === 'guest' || policy === 'diagnostics' || policy === 'events' ? null
    : knownAccount ?? await accountForLimit(request);
  return limitRequest(request.headers, policy, account, { budgetCost });
}

export function aiLogIdentity(userId: string | null | undefined) {
  return userId ? rateIdentity(userId).slice(0, 20) : null;
}
