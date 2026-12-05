import { createHash, createPublicKey, verify } from 'node:crypto';

export function oauthNonce(verifier: string): string {
  return createHash('sha256').update('oidc-nonce:' + verifier).digest('base64url');
}

export function callbackUrl(configured: string | undefined, path: string, allowLoopback = true): URL | null {
  const url = URL.parse(configured?.trim() ?? '');
  if (!url || url.pathname !== path || url.search || url.hash || url.username || url.password) return null;
  const local = allowLoopback && process.env.NODE_ENV !== 'production' && url.protocol === 'http:' &&
    ['localhost', '127.0.0.1'].includes(url.hostname);
  return url.protocol === 'https:' || local ? url : null;
}

export async function verifiedIdToken(
  token: unknown, jwksUrl: string, clientId: string, nonce: string,
  acceptsKey: (claims: Record<string, unknown>, keyIssuer: unknown) => boolean,
): Promise<Record<string, unknown> | null> {
  if (typeof token !== 'string' || token.length > 16_384 ||
      !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null;
  const [header, payload, signature] = token.split('.');
  const { alg, kid } = JSON.parse(Buffer.from(header, 'base64url').toString());
  if (alg !== 'RS256' || typeof kid !== 'string' || !kid) return null;
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  const now = Math.floor(Date.now() / 1000);
  if (claims.aud !== clientId || (claims.azp !== undefined && claims.azp !== clientId) ||
      claims.nonce !== nonce || !Number.isSafeInteger(claims.exp) || claims.exp <= now ||
      !Number.isSafeInteger(claims.iat) || claims.iat > now + 60 || claims.iat >= claims.exp ||
      (claims.nbf !== undefined && (!Number.isSafeInteger(claims.nbf) || claims.nbf > now + 60)) ||
      typeof claims.sub !== 'string' || !/^[\x21-\x7e]{1,255}$/.test(claims.sub)) return null;

  const response = await fetch(jwksUrl, { redirect: 'error', signal: AbortSignal.timeout(6000) });
  if (!response.ok) {
    await response.body?.cancel();
    return null;
  }
  const { keys } = await response.json() as { keys: Array<{
    kty?: string; n?: string; e?: string; kid?: string; alg?: string; use?: string; issuer?: unknown;
  }> };
  for (const key of keys) {
    if (key.kid !== kid || key.kty !== 'RSA' || key.use !== 'sig' ||
        (key.alg !== undefined && key.alg !== 'RS256') || !acceptsKey(claims, key.issuer)) continue;
    if (verify('RSA-SHA256', Buffer.from(header + '.' + payload), createPublicKey({ key, format: 'jwk' }),
      Buffer.from(signature, 'base64url'))) return claims;
  }
  return null;
}

