import { sign } from 'node:crypto';

import { verifyAppleIdentityToken } from '@/lib/auth/apple-token-verification';

let warnedAboutConfig = false;

/** True once all four Sign in with Apple server values are set. Without them, account deletion cannot revoke Apple tokens. */
export function appleTokenRevocationConfigured() {
  return ['APPLE_TEAM_ID', 'APPLE_SIGNIN_KEY_ID', 'APPLE_SIGNIN_CLIENT_ID', 'APPLE_SIGNIN_PRIVATE_KEY']
    .every((name) => Boolean(process.env[name]?.trim()));
}

function appleClientCredentials() {
  const teamId = process.env.APPLE_TEAM_ID?.trim();
  const keyId = process.env.APPLE_SIGNIN_KEY_ID?.trim();
  const clientId = process.env.APPLE_SIGNIN_CLIENT_ID?.trim();
  const privateKey = process.env.APPLE_SIGNIN_PRIVATE_KEY?.trim();
  if (!teamId || !keyId || !clientId || !privateKey) {
    if (!warnedAboutConfig) {
      console.warn('Apple token exchange and revocation are unavailable until configured.');
      warnedAboutConfig = true;
    }
    return null;
  }

  const now = Math.floor(Date.now() / 1000);
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const unsigned = [
    encode({ alg: 'ES256', kid: keyId }),
    encode({ iss: teamId, iat: now, exp: now + 300, aud: 'https://appleid.apple.com', sub: clientId }),
  ].join('.');
  const signature = sign('sha256', Buffer.from(unsigned), {
    key: privateKey.replace(/\\n/g, '\n'),
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');

  return { client_id: clientId, client_secret: [unsigned, signature].join('.') };
}

export async function exchangeAppleAuthorizationCode(code: string, subject: string, audience: string) {
  try {
    const credentials = appleClientCredentials();
    if (!credentials) return null;
    if (credentials.client_id !== audience) throw new Error('Apple client mismatch');

    const response = await fetch('https://appleid.apple.com/auth/token', {
      method: 'POST',
      body: new URLSearchParams({ ...credentials, code, grant_type: 'authorization_code' }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error('Apple rejected authorization code');
    const token = await response.json() as { id_token?: string; refresh_token?: string };
    if (typeof token.id_token !== 'string' || typeof token.refresh_token !== 'string' || !token.refresh_token) {
      throw new Error('Incomplete Apple token response');
    }
    const verification = await verifyAppleIdentityToken({ identityToken: token.id_token, expectedAudience: audience });
    if (!verification.ok || verification.identity.subject !== subject) throw new Error('Apple subject mismatch');

    return token.refresh_token;
  } catch {
    console.warn('Apple authorization code exchange failed.');
    return null;
  }
}

export async function revokeAppleRefreshToken(token: string) {
  try {
    const credentials = appleClientCredentials();
    if (!credentials) return;
    const response = await fetch('https://appleid.apple.com/auth/revoke', {
      method: 'POST',
      body: new URLSearchParams({ ...credentials, token, token_type_hint: 'refresh_token' }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error('Apple revocation failed');
  } catch {
    console.warn('Apple token revocation failed.');
  }
}
