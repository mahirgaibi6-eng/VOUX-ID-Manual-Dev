import { createHash, createPublicKey, verify } from 'node:crypto';

export const GOOGLE_ISSUER = 'https://accounts.google.com';

function googleNonce(verifier: string): string {
  return createHash('sha256').update('google-nonce:' + verifier).digest('base64url');
}

export function twilioVerify() {
  const account = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();
  const service = process.env.TWILIO_VERIFY_SERVICE_SID?.trim();
  if (!account || !token || !service || !/^AC[\da-f]{32}$/i.test(account) || !/^VA[\da-f]{32}$/i.test(service)) return null;
  const authorization = 'Basic ' + Buffer.from(account + ':' + token).toString('base64');
  const root = 'https://verify.twilio.com/v2/Services/' + service;
  async function call(path: string, fields: Record<string, string>) {
    const response = await fetch(root + path, {
      method: 'POST',
      headers: { Authorization: authorization },
      body: new URLSearchParams(fields),
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return null;
    }
    return await response.json() as { sid?: string; status?: string; to?: string };
  }
  return {
    async start(phone: string) {
      const result = await call('/Verifications', { To: phone, Channel: 'sms' });
      return result?.status === 'pending' && typeof result.sid === 'string' && /^VE[\da-f]{32}$/i.test(result.sid) ? result.sid : null;
    },
    async check(sid: string, code: string, phone: string) {
      const result = await call('/VerificationCheck', { VerificationSid: sid, Code: code });
      return result?.status === 'approved' && result.to === phone;
    },
  };
}

export function googleOAuth() {
  const id = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  const secret = process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim();
  const configured = process.env.GOOGLE_OAUTH_REDIRECT_URI?.trim();
  const redirect = configured ? URL.parse(configured) : null;
  const local = process.env.NODE_ENV !== 'production' && redirect?.protocol === 'http:'
    && ['localhost', '127.0.0.1', '[::1]'].includes(redirect.hostname);
  if (!id || !secret || !redirect || (!local && redirect.protocol !== 'https:') ||
      redirect.pathname !== '/api/auth/social/callback' || redirect.search || redirect.hash || redirect.username || redirect.password) return null;

  return {
    authorizationUrl(state: string, challenge: string, verifier: string) {
      const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      url.search = new URLSearchParams({
        client_id: id, redirect_uri: redirect.href, response_type: 'code',
        scope: 'openid email', state, code_challenge: challenge, code_challenge_method: 'S256',
        nonce: googleNonce(verifier), prompt: 'select_account',
      }).toString();
      return url.href;
    },
    async identity(code: string, verifier: string): Promise<{ subject: string; verifiedEmail: unknown } | null> {
      const exchange = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        body: new URLSearchParams({
          client_id: id, client_secret: secret, code, code_verifier: verifier,
          redirect_uri: redirect.href, grant_type: 'authorization_code',
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      });
      if (!exchange.ok) {
        await exchange.body?.cancel();
        return null;
      }
      const { id_token: token } = await exchange.json();
      if (typeof token !== 'string' || token.length > 16_384 ||
          !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) return null;
      const [header, payload, signature] = token.split('.');
      const { alg, kid } = JSON.parse(Buffer.from(header, 'base64url').toString());
      if (alg !== 'RS256' || typeof kid !== 'string' || !kid) return null;
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
      const now = Math.floor(Date.now() / 1000);
      if ((claims.iss !== GOOGLE_ISSUER && claims.iss !== 'accounts.google.com') ||
          claims.aud !== id || (claims.azp !== undefined && claims.azp !== id) ||
          !Number.isSafeInteger(claims.exp) || claims.exp <= now ||
          !Number.isSafeInteger(claims.iat) || claims.iat > now + 60 || claims.iat >= claims.exp ||
          claims.nonce !== googleNonce(verifier) ||
          typeof claims.sub !== 'string' || !/^[A-Za-z0-9._-]{1,255}$/.test(claims.sub)) return null;

      const certificates = await fetch('https://www.googleapis.com/oauth2/v3/certs', {
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      });
      if (!certificates.ok) {
        await certificates.body?.cancel();
        return null;
      }
      const { keys } = await certificates.json() as { keys: Array<{ kty?: string; n?: string; e?: string; kid?: string; alg?: string; use?: string }> };
      const key = keys.find((candidate) => candidate.kid === kid && candidate.kty === 'RSA' &&
        candidate.alg === 'RS256' && candidate.use === 'sig');
      if (!key || !verify('RSA-SHA256', Buffer.from(header + '.' + payload),
        createPublicKey({ key, format: 'jwk' }), Buffer.from(signature, 'base64url'))) return null;

      return { subject: claims.sub, verifiedEmail: claims.email_verified === true ? claims.email : null };
    },
  };
}

export function facebookOAuth() {
  const id = process.env.FACEBOOK_APP_ID?.trim();
  const secret = process.env.FACEBOOK_APP_SECRET?.trim();
  const version = process.env.FACEBOOK_GRAPH_VERSION?.trim();
  const redirect = URL.parse(process.env.FACEBOOK_OAUTH_REDIRECT_URI?.trim() ?? '');
  if (!id || !/^\d{1,32}$/.test(id) || !secret || !version || !/^v\d{1,2}\.0$/.test(version) ||
      !redirect || redirect.protocol !== 'https:' || redirect.pathname !== '/api/auth/social/facebook/callback' ||
      redirect.username || redirect.password || redirect.search || redirect.hash) return null;

  const graph = 'https://graph.facebook.com/' + version;
  return {
    authorizationUrl(state: string) {
      const url = new URL('https://www.facebook.com/' + version + '/dialog/oauth');
      url.search = new URLSearchParams({
        client_id: id, redirect_uri: redirect.href, response_type: 'code', state, scope: 'public_profile',
      }).toString();
      return url.href;
    },
    async subject(code: string): Promise<string | null> {
      const exchangeURL = new URL(graph + '/oauth/access_token');
      exchangeURL.search = new URLSearchParams({
        client_id: id, client_secret: secret, redirect_uri: redirect.href, code,
      }).toString();
      const exchange = await fetch(exchangeURL, { redirect: 'error', signal: AbortSignal.timeout(6000) });
      if (!exchange.ok) {
        await exchange.body?.cancel();
        return null;
      }
      const { access_token: token } = await exchange.json();
      if (typeof token !== 'string' || !token || token.length > 4096) return null;
      const inspectionURL = new URL(graph + '/debug_token');
      inspectionURL.searchParams.set('input_token', token);
      const inspection = await fetch(inspectionURL, {
        headers: { Authorization: 'Bearer ' + id + '|' + secret },
        redirect: 'error',
        signal: AbortSignal.timeout(6000),
      });
      if (!inspection.ok) {
        await inspection.body?.cancel();
        return null;
      }
      const { data } = await inspection.json();
      return data?.is_valid === true && data.app_id === id && data.type === 'USER' &&
        typeof data.user_id === 'string' && /^\d{1,32}$/.test(data.user_id) ? data.user_id : null;
    },
  };
}
