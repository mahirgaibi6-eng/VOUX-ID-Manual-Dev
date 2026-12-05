import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

export const ACCESS_TTL_SECONDS = 5 * 60;
const issuer = 'voux-id';
const fallbackKey = randomBytes(32);
const base64url = /^[A-Za-z0-9_-]+$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
type Purpose = 'access' | 'refresh';
type Claims = { sub: string; sid: string; exp: number; iat: number; jti: string };

function sessionKey(): Buffer {
  const configured = process.env.SESSION_SECRET?.trim();
  if (configured) {
    const key = Buffer.from(configured, 'base64url');
    if (key.length >= 32 && key.toString('base64url') === configured) return key;
  }
  if (process.env.NODE_ENV === 'production' || configured) {
    throw new Error('SESSION_SECRET must contain at least 32 random bytes encoded as unpadded base64url.');
  }
  return fallbackKey;
}

export function validateSessionKey(): void {
  sessionKey();
}

const header = (purpose: Purpose) => encode({ alg: 'HS256', typ: `voux-${purpose}+jwt` });
const audience = (purpose: Purpose) => `voux-id-${purpose}`;

function encode(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function signature(input: string, purpose: Purpose): Buffer {
  const key = createHmac('sha256', sessionKey()).update(`voux-id:jwt:${purpose}`).digest();
  return createHmac('sha256', key).update(input).digest();
}

export function issueSessionJwt(purpose: Purpose, userId: string, sessionId: string, expires: number): string {
  const payload = encode({
    iss: issuer, aud: audience(purpose), sub: userId, sid: sessionId,
    exp: expires, iat: Math.floor(Date.now() / 1000), jti: randomUUID(),
  });
  const input = `${header(purpose)}.${payload}`;
  return `${input}.${signature(input, purpose).toString('base64url')}`;
}

export function verifySessionJwt(token: string | null, purpose: Purpose): Claims | null {
  if (!token || token.length > 1024) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== header(purpose) || !base64url.test(parts[1]) || !base64url.test(parts[2])) return null;

  const expected = signature(`${parts[0]}.${parts[1]}`, purpose);
  const supplied = Buffer.from(parts[2], 'base64url');
  if (supplied.length !== expected.length || supplied.toString('base64url') !== parts[2] || !timingSafeEqual(expected, supplied)) return null;

  const payload = Buffer.from(parts[1], 'base64url');
  if (payload.toString('base64url') !== parts[1]) return null;
  let claims: Partial<Claims> & { iss?: unknown; aud?: unknown };
  try {
    claims = JSON.parse(payload.toString('utf8'));
  } catch {
    return null;
  }
  const now = Math.floor(Date.now() / 1000);
  if (!claims || claims.iss !== issuer || claims.aud !== audience(purpose) ||
      typeof claims.sub !== 'string' || !uuid.test(claims.sub) ||
      typeof claims.sid !== 'string' || !uuid.test(claims.sid) ||
      typeof claims.jti !== 'string' || !uuid.test(claims.jti) ||
      typeof claims.exp !== 'number' || !Number.isSafeInteger(claims.exp) ||
      typeof claims.iat !== 'number' || !Number.isSafeInteger(claims.iat) ||
      claims.exp <= now || claims.iat > now || claims.exp <= claims.iat) return null;

  const { sub, sid, iat, exp, jti } = claims;
  return { sub, sid, iat, exp, jti };
}

export function protectedOtpDigest(challengeHash: string, code: string): string {
  return createHmac('sha256', sessionKey()).update(`voux-id:email-otp:${challengeHash}:${code}`).digest('hex');
}
