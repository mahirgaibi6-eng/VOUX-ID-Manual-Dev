import { callbackUrl, oauthNonce, verifiedIdToken } from './oidc.ts';

const authority = 'https://login.microsoftonline.com';
const issuerTemplate = authority + '/{tenantid}/v2.0';
const tenantId = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/;
const consumerTenant = '9188040d-6c67-4c5b-b112-36a304b66dad';

export function microsoftOAuth(organization = false) {
  const prefix = organization ? 'ORGANIZATION_OIDC' : 'MICROSOFT_OAUTH';
  const clientId = process.env[prefix + '_CLIENT_ID']?.trim().toLowerCase();
  const secret = process.env[prefix + '_CLIENT_SECRET']?.trim();
  const tenant = organization ? process.env.ORGANIZATION_OIDC_TENANT_ID?.trim().toLowerCase() : 'common';
  const provider = organization ? 'organization' : 'microsoft';
  const redirect = callbackUrl(process.env[prefix + '_REDIRECT_URI'], '/api/auth/social/' + provider + '/callback');
  if (!clientId || !tenantId.test(clientId) || !secret || !redirect || !tenant ||
      (organization && (!tenantId.test(tenant) || tenant === consumerTenant))) return null;

  const root = authority + '/' + tenant;
  return {
    registrationScope: root + ':' + clientId,
    authorizationUrl(state: string, challenge: string, verifier: string) {
      const url = new URL(root + '/oauth2/v2.0/authorize');
      url.search = new URLSearchParams({
        client_id: clientId, redirect_uri: redirect.href, response_type: 'code',
        response_mode: 'query', scope: 'openid', state, nonce: oauthNonce(verifier),
        code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account',
      }).toString();
      return url.href;
    },
    async identity(code: string, verifier: string): Promise<{ subject: string } | null> {
      const exchange = await fetch(root + '/oauth2/v2.0/token', {
        method: 'POST',
        body: new URLSearchParams({
          client_id: clientId, client_secret: secret, redirect_uri: redirect.href,
          code, code_verifier: verifier, grant_type: 'authorization_code',
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      });
      if (!exchange.ok) {
        await exchange.body?.cancel();
        return null;
      }
      const { id_token } = await exchange.json();
      // Microsoft's public v2 key set declares each key's issuer scope.
      const claims = await verifiedIdToken(id_token, authority + '/common/discovery/v2.0/keys', clientId,
        oauthNonce(verifier), (claims, keyIssuer) => {
          const { tid, iss, ver } = claims;
          return ver === '2.0' && typeof tid === 'string' && tenantId.test(tid) &&
            (!organization || tid === tenant) && iss === issuerTemplate.replace('{tenantid}', tid) &&
            (keyIssuer === issuerTemplate || keyIssuer === iss);
        });
      // Microsoft email and preferred_username claims are unsuitable for proving mailbox control.
      return claims ? { subject: JSON.stringify([claims.iss, clientId, claims.sub]) } : null;
    },
  };
}
