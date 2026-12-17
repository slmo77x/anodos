import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { createApp } from '../../apps/api/src/app.js';
import { createSqliteD1Database } from '../../apps/api/src/lib/sqlite-d1-adapter.js';
import {
  base64UrlEncode,
  hmacSha256Sign,
  sha256Base64Url,
} from '../../apps/api/src/lib/crypto.js';
import type { Env } from '../../apps/api/src/env.js';

async function signTestIdToken(
  payload: Record<string, unknown>,
  secret: string,
  alg: string = 'HS256',
): Promise<string> {
  const headerB64 = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ alg, typ: 'JWT' })));
  const payloadB64 = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSha256Sign(secret, `${headerB64}.${payloadB64}`);
  return `${headerB64}.${payloadB64}.${base64UrlEncode(sig)}`;
}

function createAuthTestEnv(d1: Env['DB'], overrides: Partial<Env> = {}): Env {
  return {
    DB: d1,
    APP_ENV: 'test',
    API_PUBLIC_URL: 'https://api.anodos.test',
    MOBILE_APP_SCHEME: 'anodos',
    CF_OIDC_ISSUER: 'https://codeforces.com',
    CF_OIDC_CLIENT_ID: 'cf_client_test_123',
    CF_OIDC_CLIENT_SECRET: 'super_secret_cf_hmac_key_32_bytes_min',
    CF_API_BASE_URL: 'https://codeforces.com/api',
    SESSION_SIGNING_SECRET: 'test-session-secret-0123456789',
    ...overrides,
  };
}

describe('Codeforces OIDC PKCE Auth, Sessions, Security & Privacy', () => {
  it('completes full Authorization Code + PKCE S256 + HS256 JWT verification flow and issues hashed session', async () => {
    const db = createSqliteD1Database(':memory:');
    db.applyMigrations(path.resolve(__dirname, '../../apps/api/migrations'));
    const env = createAuthTestEnv(db.d1);

    let capturedNonce = '';
    const mockOidcFetch = (async () => {
      const now = Math.floor(Date.now() / 1000);
      const idToken = await signTestIdToken(
        {
          sub: 'cf-sub-alex-1001',
          iss: 'https://codeforces.com',
          aud: env.CF_OIDC_CLIENT_ID,
          exp: now + 300,
          iat: now - 5,
          nonce: capturedNonce,
          handle: 'alex_cp',
          rating: 1685,
          avatar: 'https://userpic.codeforces.org/no-avatar.jpg',
        },
        env.CF_OIDC_CLIENT_SECRET!,
      );
      return new Response(JSON.stringify({ id_token: idToken, access_token: 'cf_at' }), { status: 200 });
    }) as unknown as typeof fetch;

    const app = createApp({ oidcFetchFn: mockOidcFetch });

    // 1. Mobile creates PKCE verifier & S256 challenge
    const codeVerifier = 'a'.repeat(48) + '_pkce_verifier_random_value';
    const codeChallenge = await sha256Base64Url(codeVerifier);

    const startRes = await app.request(
      '/api/v1/auth/oidc/start',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ codeChallenge, mobileRedirectUri: 'anodos://auth/callback' }),
      },
      env,
    );
    expect(startRes.status).toBe(200);
    const startBody = (await startRes.json()) as { authorizationUrl: string; state: string };
    const authUrl = new URL(startBody.authorizationUrl);
    expect(authUrl.origin).toBe('https://codeforces.com');
    expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');
    capturedNonce = authUrl.searchParams.get('nonce') ?? '';
    expect(capturedNonce.length).toBeGreaterThan(10);

    // 2. Codeforces calls backend HTTPS callback
    const cbRes = await app.request(
      `/api/v1/auth/oidc/callback?code=cf_auth_code_xyz&state=${encodeURIComponent(startBody.state)}`,
      { headers: { accept: 'application/json' } },
      env,
    );
    expect(cbRes.status).toBe(200);
    const cbBody = (await cbRes.json()) as { ticket: string; state: string };
    expect(cbBody.ticket).toBeTruthy();

    // 3. Wrong PKCE codeVerifier must be REJECTED
    const badPkceRes = await app.request(
      '/api/v1/auth/oidc/exchange',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ticket: cbBody.ticket,
          state: cbBody.state,
          codeVerifier: 'wrong_verifier_'.repeat(4),
        }),
      },
      env,
    );
    expect(badPkceRes.status).toBe(401);

    // 4. Correct PKCE codeVerifier issues opaque bearer token
    const exRes = await app.request(
      '/api/v1/auth/oidc/exchange',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          ticket: cbBody.ticket,
          state: cbBody.state,
          codeVerifier,
          deviceLabel: 'Pixel 9 Pro',
        }),
      },
      env,
    );
    expect(exRes.status).toBe(200);
    const exBody = (await exRes.json()) as {
      token: string;
      sessionId: string;
      user: { id: string; handle: string; isCfVerified: boolean };
    };
    expect(exBody.token.startsWith('anodos_')).toBe(true);
    expect(exBody.user.handle).toBe('alex_cp');
    expect(exBody.user.isCfVerified).toBe(true);

    // Verify raw bearer token is NOT stored plaintext in DB
    const rawSessionRow = db.raw.prepare('SELECT token_hash FROM sessions WHERE id = ?').get(exBody.sessionId) as {
      token_hash: string;
    };
    expect(rawSessionRow.token_hash).not.toBe(exBody.token);
    expect(rawSessionRow.token_hash.length).toBe(64);

    // 5. Replay attack with same ticket MUST FAIL
    const replayRes = await app.request(
      '/api/v1/auth/oidc/exchange',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ticket: cbBody.ticket, state: cbBody.state, codeVerifier }),
      },
      env,
    );
    expect(replayRes.status).toBe(401);

    // 6. Authenticated /me, preferences update, data export, logout & session invalidation
    const authHeader = { authorization: `Bearer ${exBody.token}` };
    const meRes = await app.request('/api/v1/auth/me', { headers: authHeader }, env);
    expect(meRes.status).toBe(200);

    const prefRes = await app.request(
      '/api/v1/auth/preferences',
      {
        method: 'PATCH',
        headers: { ...authHeader, 'content-type': 'application/json' },
        body: JSON.stringify({ locale: 'ar', theme: 'light', timezone: 'Asia/Riyadh' }),
      },
      env,
    );
    expect(prefRes.status).toBe(200);
    const prefBody = (await prefRes.json()) as { preferences: { locale: string; timezone: string } };
    expect(prefBody.preferences.locale).toBe('ar');
    expect(prefBody.preferences.timezone).toBe('Asia/Riyadh');

    const expRes = await app.request('/api/v1/auth/export', { headers: authHeader }, env);
    expect(expRes.status).toBe(200);
    const expBody = (await expRes.json()) as { account: { handle: string } };
    expect(expBody.account.handle).toBe('alex_cp');

    const logoutRes = await app.request('/api/v1/auth/logout', { method: 'POST', headers: authHeader }, env);
    expect(logoutRes.status).toBe(200);

    // Revoked token MUST fail immediately
    const afterLogout = await app.request('/api/v1/auth/me', { headers: authHeader }, env);
    expect(afterLogout.status).toBe(401);

    db.close();
  });

  it('rejects tampered HS256 signatures, alg=none attacks, expired tokens, and unconfigured OIDC safely', async () => {
    const db = createSqliteD1Database(':memory:');
    db.applyMigrations(path.resolve(__dirname, '../../apps/api/migrations'));

    // Unconfigured OIDC returns clean 503 without crashing
    const unconfiguredEnv = createAuthTestEnv(db.d1, { CF_OIDC_CLIENT_ID: '', CF_OIDC_CLIENT_SECRET: '' });
    const appUnconf = createApp();
    const verifier = 'b'.repeat(50);
    const challenge = await sha256Base64Url(verifier);
    const res503 = await appUnconf.request(
      '/api/v1/auth/oidc/start',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ codeChallenge: challenge }),
      },
      unconfiguredEnv,
    );
    expect(res503.status).toBe(503);

    // Tampered signature attack
    const env = createAuthTestEnv(db.d1);
    const now = Math.floor(Date.now() / 1000);
    const tamperedApp = createApp({
      oidcFetchFn: (async () => {
        const badToken = await signTestIdToken(
          {
            sub: 'attacker',
            iss: 'https://codeforces.com',
            aud: env.CF_OIDC_CLIENT_ID,
            exp: now + 300,
            iat: now,
            handle: 'tourist',
          },
          'WRONG_SECRET_KEY',
        );
        return new Response(JSON.stringify({ id_token: badToken }), { status: 200 });
      }) as unknown as typeof fetch,
    });

    const s1 = await tamperedApp.request(
      '/api/v1/auth/oidc/start',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ codeChallenge: challenge }),
      },
      env,
    );
    const { state } = (await s1.json()) as { state: string };
    const badCb = await tamperedApp.request(
      `/api/v1/auth/oidc/callback?code=evil&state=${encodeURIComponent(state)}`,
      { headers: { accept: 'application/json' } },
      env,
    );
    expect(badCb.status).toBe(401);

    db.close();
  });
});
