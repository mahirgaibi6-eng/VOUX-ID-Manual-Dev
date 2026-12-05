import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { RuntimeDatabase } from '../database/runtime-database.ts';
import { openAccountField, sealAccountField } from './account-encryption.ts';
import { protectedOtpDigest } from './jwt.ts';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const CHALLENGE_ATTEMPTS = 5;
export type Purpose = 'magic' | 'email_change' | 'mfa_login' | 'mfa_enroll_email' | 'mfa_enroll_totp' | 'mfa_disable';
export type AccountIdentity = { id: string; email: string; passwordHash: string | null; mfaMethod: 'email' | 'totp' | null };
type Challenge = { tokenHash: string; userId: string; credentialPin: string; verifier: string | null; pendingEmail: string | null; browserProofHash: string | null };
export const tokenDigest = (token: string) => createHash('sha256').update(token).digest('hex');
export const sixDigitCode = () => String(randomInt(1_000_000)).padStart(6, '0');

export function accountPin(user: AccountIdentity): string {
  return tokenDigest(JSON.stringify([user.email, user.passwordHash, user.mfaMethod]));
}

export function issueChallenge(database: RuntimeDatabase, user: AccountIdentity, purpose: Purpose, options: {
  ttl: number; otp?: string; encryptedSecret?: string; email?: string; limit?: number; browserProofHash?: string;
}): string | null {
  const token = randomBytes(32).toString('base64url');
  const hash = tokenDigest(token);
  const now = Date.now();
  const timestamp = new Date(now).toISOString();
  const cutoff = new Date(now - 15 * 60_000).toISOString();
  const expiresAt = new Date(now + options.ttl * 60_000).toISOString();
  const verifier = options.otp ? protectedOtpDigest(hash, options.otp) : options.encryptedSecret ?? null;
  const target = options.email ? sealAccountField(options.email, 'challenge:' + hash) ?? options.email : null;
  const inserted = database.prepare(`INSERT INTO auth_challenges
    (token_hash, user_id, purpose, credential_pin, verifier, pending_email, created_at, expires_at, browser_proof_hash)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE (SELECT COUNT(*) FROM auth_challenges WHERE user_id = ? AND purpose = ? AND created_at >= ?) < ?`)
    .run(hash, user.id, purpose, accountPin(user), verifier, target, timestamp, expiresAt, options.browserProofHash ?? null,
      user.id, purpose, cutoff, options.limit ?? 3);
  return inserted.changes ? token : null;
}

export function findChallenge(database: RuntimeDatabase, raw: unknown, purpose: Purpose): Challenge | undefined {
  if (typeof raw !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(raw)) return;
  const found = database.prepare(`SELECT token_hash AS tokenHash, user_id AS userId, credential_pin AS credentialPin,
    verifier, pending_email AS pendingEmail, browser_proof_hash AS browserProofHash FROM auth_challenges
    WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ? AND attempts < ?`)
    .get(tokenDigest(raw), purpose, new Date().toISOString(), CHALLENGE_ATTEMPTS) as Challenge | undefined;
  if (found?.pendingEmail?.startsWith('v1.')) {
    found.pendingEmail = openAccountField('', found.pendingEmail, 'challenge:' + found.tokenHash);
  }
  return found;
}

export function consumeChallenge(database: RuntimeDatabase, challenge: Challenge): boolean {
  const now = new Date().toISOString();
  return Boolean(database.prepare(`UPDATE auth_challenges SET used_at = ?, verifier = NULL, pending_email = NULL
    WHERE token_hash = ? AND used_at IS NULL AND expires_at > ? AND attempts < ?`)
    .run(now, challenge.tokenHash, now, CHALLENGE_ATTEMPTS).changes);
}

export function reserveCodeAttempt(database: RuntimeDatabase, challenge: Challenge): boolean {
  return Boolean(database.prepare('UPDATE auth_challenges SET attempts = attempts + 1 WHERE token_hash = ? AND used_at IS NULL AND attempts < ?')
    .run(challenge.tokenHash, CHALLENGE_ATTEMPTS).changes);
}

export function verifyEmailCode(challenge: Challenge, code: string): boolean {
  if (!challenge.verifier || !/^[a-f0-9]{64}$/.test(challenge.verifier)) return false;
  return timingSafeEqual(Buffer.from(challenge.verifier, 'hex'), Buffer.from(protectedOtpDigest(challenge.tokenHash, code), 'hex'));
}

function encryptionKey(): Buffer | null {
  const raw = process.env.MFA_ENCRYPTION_KEY?.trim();
  if (!raw) return null;
  const key = Buffer.from(raw, 'base64url');
  return key.length === 32 && key.toString('base64url') === raw ? key : null;
}

export const totpConfigured = () => Boolean(encryptionKey());

export function createTotpSecret(userId: string) {
  const key = encryptionKey();
  if (!key) return null;
  const secret = randomBytes(20);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(userId));
  const encrypted = Buffer.concat([cipher.update(secret), cipher.final()]);
  const envelope = [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString('base64url')).join('.');
  let setupKey = '';
  let bits = 0;
  let buffer = 0;
  for (const byte of secret) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      setupKey += alphabet[(buffer >> bits) & 31];
    }
  }
  return { setupKey, envelope };
}

export function totpCode(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = mac[mac.length - 1] & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

export function verifyTotp(userId: string, envelope: string | null, code: string, previous: number | null): number | null {
  const key = encryptionKey();
  if (!key || !envelope) return null;
  try {
    const [iv, tag, data] = envelope.split('.').map((part) => Buffer.from(part, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(userId));
    decipher.setAuthTag(tag);
    const secret = Buffer.concat([decipher.update(data), decipher.final()]);
    const step = Math.floor(Date.now() / 30_000);
    for (const candidate of [step, step - 1, step + 1]) {
      if (candidate > (previous ?? -1) && timingSafeEqual(Buffer.from(totpCode(secret, candidate)), Buffer.from(code))) return candidate;
    }
  } catch {
    // Fail closed when a secret cannot be decrypted.
  }
  return null;
}
