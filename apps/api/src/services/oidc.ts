import { AppError } from '@anodos/shared';
import { base64UrlDecode, hmacSha256Verify } from '../lib/crypto.js';

export interface VerifiedCfOidcClaims {
  sub: string;
  iss: string;
  aud: string | string[];
  exp: number;
  iat: number;
  nonce?: string;
  handle: string;
  avatar?: string;
  rating?: number;
}

export interface VerifyIdTokenInput {
  idToken: string;
  clientId: string;
  clientSecret: string;
  expectedIssuer: string;
  expectedNonce?: string;
  nowSec?: number;
}

/**
 * Cryptographically verifies a Codeforces OpenID Connect ID Token.
 * Codeforces OIDC discovery (https://codeforces.com/.well-known/openid-configuration)
 * specifies HS256 signing using client_secret and claims: sub, iss, aud, exp, iat, handle, avatar, rating.
 */
export async function verifyCodeforcesIdToken(input: VerifyIdTokenInput): Promise<VerifiedCfOidcClaims> {
  const parts = input.idToken.split('.');
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new AppError('OIDC_VERIFICATION_FAILED', 'Malformed OIDC ID token structure.', 401);
  }

  const [headerB64, payloadB64, sigB64] = parts;
  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;

  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlDecode(headerB64))) as Record<string, unknown>;
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadB64))) as Record<string, unknown>;
  } catch {
    throw new AppError('OIDC_VERIFICATION_FAILED', 'Unable to decode OIDC ID token JSON.', 401);
  }

  // Strictly reject alg=none or unexpected algorithms to prevent JWT algorithm confusion attacks
  if (header.alg !== 'HS256') {
    throw new AppError('OIDC_VERIFICATION_FAILED', `Unsupported OIDC signing algorithm: ${String(header.alg)}`, 401);
  }

  const signingInput = `${headerB64}.${payloadB64}`;
  const sigBytes = base64UrlDecode(sigB64);
  const sigValid = await hmacSha256Verify(input.clientSecret, signingInput, sigBytes);
  if (!sigValid) {
    throw new AppError('OIDC_VERIFICATION_FAILED', 'Invalid OIDC ID token cryptographic signature.', 401);
  }

  const now = input.nowSec ?? Math.floor(Date.now() / 1000);
  const clockSkewSec = 60;

  if (payload.iss !== input.expectedIssuer) {
    throw new AppError('OIDC_VERIFICATION_FAILED', 'OIDC issuer mismatch.', 401);
  }

  const aud = payload.aud;
  const audValid =
    aud === input.clientId || (Array.isArray(aud) && aud.includes(input.clientId));
  if (!audValid) {
    throw new AppError('OIDC_VERIFICATION_FAILED', 'OIDC audience mismatch.', 401);
  }

  if (typeof payload.exp !== 'number' || payload.exp <= now - clockSkewSec) {
    throw new AppError('OIDC_VERIFICATION_FAILED', 'OIDC ID token has expired.', 401);
  }

  if (typeof payload.iat !== 'number' || payload.iat > now + clockSkewSec) {
    throw new AppError('OIDC_VERIFICATION_FAILED', 'OIDC ID token iat claim is invalid.', 401);
  }

  if (input.expectedNonce) {
    if (typeof payload.nonce !== 'string' || payload.nonce !== input.expectedNonce) {
      throw new AppError('OIDC_VERIFICATION_FAILED', 'OIDC nonce mismatch.', 401);
    }
  }

  const sub = typeof payload.sub === 'string' && payload.sub.trim().length > 0 ? payload.sub.trim() : null;
  const handle =
    typeof payload.handle === 'string' && payload.handle.trim().length > 0
      ? payload.handle.trim()
      : sub;

  if (!sub || !handle) {
    throw new AppError('OIDC_VERIFICATION_FAILED', 'OIDC ID token missing required subject or handle claim.', 401);
  }

  return {
    sub,
    iss: String(payload.iss),
    aud: aud as string | string[],
    exp: payload.exp,
    iat: payload.iat,
    nonce: typeof payload.nonce === 'string' ? payload.nonce : undefined,
    handle,
    avatar: typeof payload.avatar === 'string' ? payload.avatar : undefined,
    rating: typeof payload.rating === 'number' ? payload.rating : undefined,
  };
}

export function buildCodeforcesAuthorizeUrl(params: {
  issuer: string;
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
}): string {
  const base = params.issuer.replace(/\/+$/, '');
  const url = new URL(`${base}/oauth/authorize`);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid');
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('state', params.state);
  url.searchParams.set('nonce', params.nonce);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export async function exchangeCodeforcesOAuthCode(params: {
  issuer: string;
  clientId: string;
  clientSecret: string;
  code: string;
  redirectUri: string;
  codeVerifier?: string;
  fetchFn?: typeof fetch;
}): Promise<{ idToken: string; accessToken?: string }> {
  const base = params.issuer.replace(/\/+$/, '');
  const tokenEndpoint = `${base}/oauth/token`;
  const form = new URLSearchParams();
  form.set('grant_type', 'authorization_code');
  form.set('code', params.code);
  form.set('client_id', params.clientId);
  form.set('client_secret', params.clientSecret);
  form.set('redirect_uri', params.redirectUri);
  if (params.codeVerifier) {
    form.set('code_verifier', params.codeVerifier);
  }

  const doFetch = params.fetchFn ?? fetch;
  const res = await doFetch(tokenEndpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: form.toString(),
  });

  if (!res.ok) {
    throw new AppError('OIDC_VERIFICATION_FAILED', `Codeforces OIDC token exchange failed (HTTP ${res.status}).`, 401);
  }

  const data = (await res.json()) as { id_token?: string; access_token?: string; error?: string };
  if (data.error || !data.id_token) {
    throw new AppError('OIDC_VERIFICATION_FAILED', `Codeforces OIDC token response missing id_token.`, 401);
  }

  return { idToken: data.id_token, accessToken: data.access_token };
}
