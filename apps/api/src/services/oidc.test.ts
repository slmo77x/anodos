import { describe, expect, it } from 'vitest';
import { base64UrlEncode, hmacSha256Sign } from '../lib/crypto.js';
import { verifyCodeforcesIdToken } from './oidc.js';

async function makeJwt(header: Record<string, unknown>, payload: Record<string, unknown>, secret: string): Promise<string> {
  const h = base64UrlEncode(new TextEncoder().encode(JSON.stringify(header)));
  const p = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = await hmacSha256Sign(secret, `${h}.${p}`);
  return `${h}.${p}.${base64UrlEncode(sig)}`;
}

describe('Codeforces OIDC HS256 ID Token Verification', () => {
  const secret = 'test-client-secret-at-least-32-chars';
  const clientId = 'anodos-client-id';
  const issuer = 'https://codeforces.com';
  const now = 1763500000;

  it('verifies valid HS256 token and returns claims', async () => {
    const token = await makeJwt(
      { alg: 'HS256', typ: 'JWT' },
      { sub: 'u123', iss: issuer, aud: clientId, exp: now + 300, iat: now - 10, nonce: 'n1', handle: 'alex_cp', rating: 1685 },
      secret,
    );
    const claims = await verifyCodeforcesIdToken({
      idToken: token,
      clientId,
      clientSecret: secret,
      expectedIssuer: issuer,
      expectedNonce: 'n1',
      nowSec: now,
    });
    expect(claims.sub).toBe('u123');
    expect(claims.handle).toBe('alex_cp');
    expect(claims.rating).toBe(1685);
  });

  it('rejects alg=none, issuer mismatch, audience mismatch, expired exp, and nonce mismatch', async () => {
    const algNone = await makeJwt(
      { alg: 'none', typ: 'JWT' },
      { sub: 'u1', iss: issuer, aud: clientId, exp: now + 300, iat: now, nonce: 'n1', handle: 'a' },
      secret,
    );
    await expect(
      verifyCodeforcesIdToken({ idToken: algNone, clientId, clientSecret: secret, expectedIssuer: issuer, expectedNonce: 'n1', nowSec: now }),
    ).rejects.toMatchObject({ code: 'OIDC_VERIFICATION_FAILED' });

    const wrongIss = await makeJwt(
      { alg: 'HS256' },
      { sub: 'u1', iss: 'https://evil.example', aud: clientId, exp: now + 300, iat: now, nonce: 'n1', handle: 'a' },
      secret,
    );
    await expect(
      verifyCodeforcesIdToken({ idToken: wrongIss, clientId, clientSecret: secret, expectedIssuer: issuer, expectedNonce: 'n1', nowSec: now }),
    ).rejects.toMatchObject({ code: 'OIDC_VERIFICATION_FAILED' });

    const wrongAud = await makeJwt(
      { alg: 'HS256' },
      { sub: 'u1', iss: issuer, aud: 'other-client', exp: now + 300, iat: now, nonce: 'n1', handle: 'a' },
      secret,
    );
    await expect(
      verifyCodeforcesIdToken({ idToken: wrongAud, clientId, clientSecret: secret, expectedIssuer: issuer, expectedNonce: 'n1', nowSec: now }),
    ).rejects.toMatchObject({ code: 'OIDC_VERIFICATION_FAILED' });

    const expired = await makeJwt(
      { alg: 'HS256' },
      { sub: 'u1', iss: issuer, aud: clientId, exp: now - 120, iat: now - 500, nonce: 'n1', handle: 'a' },
      secret,
    );
    await expect(
      verifyCodeforcesIdToken({ idToken: expired, clientId, clientSecret: secret, expectedIssuer: issuer, expectedNonce: 'n1', nowSec: now }),
    ).rejects.toMatchObject({ code: 'OIDC_VERIFICATION_FAILED' });

    const wrongNonce = await makeJwt(
      { alg: 'HS256' },
      { sub: 'u1', iss: issuer, aud: clientId, exp: now + 300, iat: now, nonce: 'wrong', handle: 'a' },
      secret,
    );
    await expect(
      verifyCodeforcesIdToken({ idToken: wrongNonce, clientId, clientSecret: secret, expectedIssuer: issuer, expectedNonce: 'n1', nowSec: now }),
    ).rejects.toMatchObject({ code: 'OIDC_VERIFICATION_FAILED' });
  });
});
