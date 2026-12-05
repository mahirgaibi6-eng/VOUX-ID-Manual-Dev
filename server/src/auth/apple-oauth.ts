import { isIP } from 'node:net';
import { callbackUrl, oauthNonce, verifiedIdToken } from './oidc.ts';

const issuer = 'https://appleid.apple.com';

export function appleOAuth() {
  const clientId = process.env.APPLE_OAUTH_CLIENT_ID?.trim();
  const secret = process.env.APPLE_OAUTH_CLIENT_SECRET?.trim();
  const redirect = callbackUrl(process.env.APPLE_OAUTH_REDIRECT_URI, '/api/auth/social/apple/callback', false);
  if (!clientId || !secret || !redirect || !redirect.hostname.includes('.') ||
      redirect.hostname.endsWith('.localhost') || isIP(redirect.hostname)) return null;

  return {
    registrationScope: issuer + ':' + clientId,
    authorizationUrl(state: string, _challenge: string, verifier: string) {
      const url = new URL(issuer + '/auth/authorize');
      // Apple's code-only query callback is available when no scopes are requested.
      url.search = new URLSearchParams({
        client_id: clientId, redirect_uri: redirect.href, response_type: 'code',
        response_mode: 'query', state, nonce: oauthNonce(verifier),
      }).toString();
      return url.href;
    },
    async identity(code: string, verifier: string): Promise<{ subject: string } | null> {
      const exchange = await fetch(issuer + '/auth/token', {
        method: 'POST',
        body: new URLSearchParams({
          client_id: clientId, client_secret: secret, redirect_uri: redirect.href,
          code, grant_type: 'authorization_code',
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      });
      if (!exchange.ok) {
        await exchange.body?.cancel();
        return null;
      }
      const { id_token } = await exchange.json();
      const claims = await verifiedIdToken(id_token, issuer + '/auth/keys', clientId, oauthNonce(verifier),
        (claims) => claims.iss === issuer);
      return claims ? { subject: JSON.stringify([issuer, clientId, claims.sub]) } : null;
    },
  };
}
