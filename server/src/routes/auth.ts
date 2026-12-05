import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { appleOAuth } from '../auth/apple-oauth.ts';
import { microsoftOAuth } from '../auth/microsoft-oauth.ts';
import { socialProviders, socialRoute, type SocialProvider } from '../../../shared/social-providers.ts';
import { domainToASCII } from 'node:url';
import { hash, verify } from '@node-rs/argon2';
import { Router, type Request, type RequestHandler } from 'express';
import type { RuntimeDatabase } from '../database/runtime-database.ts';
import {
  accountPin, consumeChallenge, createTotpSecret, findChallenge, issueChallenge,
  reserveCodeAttempt, sixDigitCode, totpConfigured, verifyEmailCode, verifyTotp,
} from '../auth/challenges.ts';
import { accountNotifications, actionLink, emailLinkOrigin, transactionalEmail } from '../email/transactional.ts';
import { passwordResetMailer, RESET_TTL_MINUTES } from '../email/password-reset.ts';
import { createSecurityEvents, networkPrefix } from './security-events.ts';
import { auditEvent, readAudit } from './account-audit.ts';
import { readAccountSecurity } from './account-security.ts';
import { ACCESS_TTL_SECONDS, issueSessionJwt, verifySessionJwt } from '../auth/jwt.ts';
import { dataKey, emailIndex, openAccountField, phoneIndex, sealAccountField } from '../auth/account-encryption.ts';
import { facebookOAuth, GOOGLE_ISSUER, googleOAuth, twilioVerify } from '../auth/external-providers.ts';
import { createNetworkIntelligence, type NetworkIntel } from '../auth/network-intelligence.ts';
import { createCaptcha } from '../middleware/captcha.ts';
import { requireOwnedResource } from '../middleware/owned-resource.ts';
import { validRecoveryQuestion } from '../../../shared/recovery-questions.ts';
import { requireRole } from '../middleware/role.ts';
import { SESSION_IDLE_MS } from '../../../shared/session-policy.ts';

const ARGON2_OPTIONS = {
  algorithm: 2, // @node-rs/argon2 Algorithm.Argon2id
  version: 1, // @node-rs/argon2 Version.V0x13 (Argon2 version 19)
  memoryCost: 19 * 1024,
  timeCost: 2,
  parallelism: 1,
  outputLen: 32,
};
const SESSION_COOKIE = 'voux_session';
const REFRESH_COOKIE = 'voux_refresh';
const opaqueTokenPattern = /^[A-Za-z0-9_-]{40,64}$/;
const REFRESH_RETRY_MS = 3000;
const BROWSER_COOKIE = 'voux_browser';
const MFA_BROWSER_COOKIE = 'voux_mfa_browser';
const PHONE_BROWSER_COOKIE = 'voux_phone_browser';
const SOCIAL_BROWSER_COOKIE = 'voux_social_browser';
const SESSION_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;
const RATE_WINDOW_MS = 15 * 60 * 1000;
const MAX_EMAIL_FAILURES = 5;
const REAUTH_MS = 5 * 60_000;
const FREEZE_MS = 24 * 60 * 60_000;
const MAX_SOURCE_FAILURES = 40;
const EMAIL_LOCAL_PATTERN = /^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+$/i;
const DEFAULT_ORIGINS = new Set(['http://127.0.0.1:5173', 'http://localhost:5173']);
const dummyHashPromise = hash(randomBytes(32).toString('base64url'), ARGON2_OPTIONS);
void dummyHashPromise.catch(() => undefined);

type SafeUser = { id: string; email: string; displayName: string; createdAt: string };
type UserRow = SafeUser & {
  passwordHash: string | null; passwordChangedAt: string | null; mfaMethod: 'email' | 'totp' | null;
  mfaSecret: string | null; mfaLastStep: number | null; emailVerified: number;
};
type AttemptRow = { count: number };
type AuthError = { code: string; message: string };

function nowIso(): string {
  return new Date().toISOString();
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 320) return null;
  const trimmed = value.trim();
  const at = trimmed.lastIndexOf('@');
  if (at < 1 || at !== trimmed.indexOf('@') || at > 64) return null;
  const local = trimmed.slice(0, at);
  const rawDomain = trimmed.slice(at + 1);
  if (!EMAIL_LOCAL_PATTERN.test(local) || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return null;
  const domain = domainToASCII(rawDomain).toLowerCase();
  if (!domain || domain.length > 253 || !domain.includes('.')) return null;
  const labels = domain.split('.');
  if (labels.some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/u.test(label))) return null;
  if (!/[a-z]/u.test(labels[labels.length - 1])) return null;
  const normalized = `${local.toLowerCase()}@${domain}`;
  return normalized.length <= 254 ? normalized : null;
}

function validPassword(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const length = [...value].length;
  return length >= 4 && length <= 128 && Buffer.byteLength(value, 'utf8') <= 512;
}

function validDisplayName(value: unknown): value is string {
  return typeof value === 'string'
    && value.trim().length > 0
    && [...value.trim()].length <= 100
    && !/[\u0000-\u001f\u007f]/u.test(value);
}

function jsonError(response: Parameters<RequestHandler>[1], status: number, code: string, message: string): void {
  response.status(status).json({ error: { code, message } satisfies AuthError });
}

function getAllowedOrigins(): Set<string> {
  const configured = process.env.WEB_ORIGINS?.split(',').map((origin) => origin.trim()).filter(Boolean);
  if (!configured?.length) return DEFAULT_ORIGINS;
  const valid = new Set<string>();
  for (const value of configured) {
    try {
      const parsed = new URL(value);
      if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.origin === value) valid.add(parsed.origin);
    } catch {
      // Invalid configured values are ignored; invalid origins never become trusted.
    }
  }
  return valid;
}

export const validateOrigin: RequestHandler = (request, response, next) => {
  const origin = request.get('origin');
  if (!origin || !getAllowedOrigins().has(origin)) {
    jsonError(response, 403, 'ORIGIN_NOT_ALLOWED', 'This request origin is not allowed.');
    return;
  }
  next();
};

function readCookie(request: Request, name: string): string | null {
  const matches = (request.headers.cookie ?? '').split(';').map((part) => part.trim())
    .filter((part) => part.startsWith(`${name}=`));
  return matches.length === 1 ? matches[0].slice(name.length + 1) : null;
}

function setSessionCookies(request: Request, response: Parameters<RequestHandler>[1], access: string, refresh: string, expires: number): void {
  const secure = request.secure ? '; Secure' : '';
  const maxAge = Math.max(0, expires - Math.floor(Date.now() / 1000));
  response.append('Set-Cookie', `${SESSION_COOKIE}=${access}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.min(ACCESS_TTL_SECONDS, maxAge)}${secure}`);
  response.append('Set-Cookie', `${REFRESH_COOKIE}=${refresh}; Path=/api/auth; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`);
}

function clearSessionCookie(request: Request, response: Parameters<RequestHandler>[1]): void {
  const secure = request.secure ? '; Secure' : '';
  for (const [name, path] of [[SESSION_COOKIE, '/'], [REFRESH_COOKIE, '/api/auth']]) {
    response.append('Set-Cookie', `${name}=; Path=${path}; HttpOnly; SameSite=Strict; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT${secure}`);
  }
}

function makeTokenPair(userId: string, sessionId: string, expires: number) {
  return {
    access: issueSessionJwt('access', userId, sessionId, Math.min(expires, Math.floor(Date.now() / 1000) + ACCESS_TTL_SECONDS)),
    refresh: issueSessionJwt('refresh', userId, sessionId, expires),
  };
}

function sessionLookup(request: Request): [string | null, string | null, string | null] {
  const raw = readCookie(request, SESSION_COOKIE);
  const access = verifySessionJwt(raw, 'access');
  return [access?.sid ?? null, access?.sub ?? null, raw && opaqueTokenPattern.test(raw) ? sha256(raw) : null];
}

const presentedSession = `((id = ? AND user_id = ? AND auth_scheme = 'jwt') OR (token_hash = ? AND auth_scheme = 'opaque'))`;

function revokePresentedSession(database: RuntimeDatabase, request: Request, timestamp: string): void {
  database.prepare(`UPDATE sessions SET revoked_at = ? WHERE ${presentedSession} AND revoked_at IS NULL`)
    .run(timestamp, ...sessionLookup(request));
  const raw = readCookie(request, REFRESH_COOKIE);
  const token = verifySessionJwt(raw, 'refresh');
  if (raw && token) {
    database.prepare(`UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL
      AND EXISTS (SELECT 1 FROM refresh_tokens WHERE session_id = sessions.id AND token_hash = ? AND used_at IS NULL)`)
      .run(timestamp, token.sid, token.sub, sha256(raw));
  }
}

function requestAddress(request: Request): string {
  return request.ip || request.socket.remoteAddress || '';
}

function deviceFingerprint(request: Request, browser: string | null): string | null {
  if (!browser || !opaqueTokenPattern.test(browser)) return null;
  const agent = (request.get('user-agent') ?? '').slice(0, 300).toLowerCase().replace(/[0-9]+(?:\.[0-9]+)*/g, '#');
  return sha256(JSON.stringify(['device-v1', browser, agent]));
}

function sourceAddressHash(request: Request): string {
  return sha256(request.ip || request.socket.remoteAddress || 'unknown');
}

function recordAttempt(
  database: RuntimeDatabase, emailHash: string, sourceHash: string, succeeded: boolean, userAgent: string | null, network: string | null, userId: string | null, intel: NetworkIntel | null = null,
): void {
  database.prepare(`INSERT INTO authentication_attempts (email_hash, source_hash, attempted_at, succeeded, user_agent, source_network, account_id,
      country_code, country_city, network_type)
    VALUES (?, ?, ?, ?, ?, ?, (SELECT id FROM users WHERE id = ?), ?, ?, ?)`)
    .run(emailHash, sourceHash, nowIso(), succeeded ? 1 : 0, userAgent, network, userId,
      intel?.country ?? null, intel?.city ?? null, intel?.type ?? null);
}

function failureCount(database: RuntimeDatabase, column: 'email_hash' | 'source_hash', key: string, since: string): number {
  const row = database.prepare(`SELECT COUNT(*) AS count FROM authentication_attempts
    WHERE ${column} = ? AND succeeded = 0 AND attempted_at >= ?`).get(key, since) as AttemptRow;
  return row.count;
}

function getDummyHash(): Promise<string> {
  return dummyHashPromise;
}

function safeUser(row: UserRow): SafeUser {
  return { id: row.id, email: row.email, displayName: row.displayName, createdAt: row.createdAt };
}

const activeSession = `revoked_at IS NULL AND expires_at > ?
  AND COALESCE(last_seen_at, created_at) > ?
  AND EXISTS (SELECT 1 FROM users WHERE users.id = sessions.user_id AND (frozen_until IS NULL OR frozen_until <= ?))`;

function validateSession(database: RuntimeDatabase, touch = true): RequestHandler {
  const strict = process.env.DEVICE_SESSION_BINDING === '1';
  const binding = strict ? ' AND device_fingerprint = ?' : '';
  const get = touch
    ? database.prepare(`UPDATE sessions SET last_seen_at = ? WHERE ${presentedSession} AND ${activeSession}${binding}
      RETURNING id, user_id AS userId`)
    : database.prepare(`SELECT id, user_id AS userId FROM sessions WHERE ${presentedSession} AND ${activeSession}${binding}`);

  return (request, response, next) => {
    const lookup = sessionLookup(request);
    const timestamp = nowIso();
    const args = [...lookup, timestamp, idleCutoff(), timestamp];
    if (strict) args.push(deviceFingerprint(request, readCookie(request, BROWSER_COOKIE)));
    const session = touch ? get.get(timestamp, ...args) : get.get(...args);
    if (!session) {
      jsonError(response, 401, 'AUTHENTICATION_REQUIRED', 'Sign in to continue.');
      return;
    }
    response.locals.sessionId = session.id;
    response.locals.userId = session.userId;
    response.locals.role = 'owner';
    next();
  };
}

export function ownerSession(database: RuntimeDatabase, touch = true): RequestHandler {
  const authenticate = validateSession(database, touch);
  const authorize = requireRole('owner');
  return (request, response, next) => authenticate(request, response, () => authorize(request, response, next));
}

export function requireRecentAuthentication(database: RuntimeDatabase): RequestHandler {
  const statement = database.prepare('SELECT 1 FROM sessions WHERE id = ? AND reauthenticated_at > ?');
  return (_request, response, next) => {
    const cutoff = new Date(Date.now() - REAUTH_MS).toISOString();
    if (statement.get(response.locals.sessionId, cutoff)) return next();
    jsonError(response, 403, 'REAUTHENTICATION_REQUIRED', 'Confirm your password to continue.');
  };
}

function loginHourAllowed(start: number | null, end: number | null, hour: number): boolean {
  if (start === null || end === null) return true;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

function idleCutoff(): string {
  return new Date(Date.now() - SESSION_IDLE_MS).toISOString();
}

function revokeOtherSessions(database: RuntimeDatabase, userId: string, sessionId: string): void {
  database.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND id <> ? AND revoked_at IS NULL')
    .run(nowIso(), userId, sessionId);
}

function reserveCredentialCheck(database: RuntimeDatabase, userId: string): boolean {
  const cutoff = new Date(Date.now() - RATE_WINDOW_MS).toISOString();
  database.prepare('DELETE FROM credential_verification_attempts WHERE attempted_at < ?').run(cutoff);
  return Boolean(database.prepare(`INSERT INTO credential_verification_attempts (user_id, attempted_at)
    SELECT ?, ? WHERE (SELECT COUNT(*) FROM credential_verification_attempts WHERE user_id = ? AND attempted_at >= ?) < ?`)
    .run(userId, nowIso(), userId, cutoff, MAX_EMAIL_FAILURES).changes);
}

function sessionStillAuthorized(database: RuntimeDatabase, userId: string, sessionId: string, passwordHash: string, now: string): boolean {
  return Boolean(database.prepare(`SELECT 1 FROM sessions
    WHERE id = ? AND user_id = ? AND ${activeSession}
    AND EXISTS (SELECT 1 FROM users WHERE users.id = sessions.user_id AND password_hash = ?)`)
    .get(sessionId, userId, now, idleCutoff(), now, passwordHash));
}

function replacePassword(database: RuntimeDatabase, userId: string, passwordHash: string, now: string, preserveRecoveryCodes = false): void {
  database.prepare('UPDATE users SET password_hash = ?, password_changed_at = ?, updated_at = ? WHERE id = ?')
    .run(passwordHash, now, now, userId);
  database.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(userId);
  database.prepare('DELETE FROM known_login_browsers WHERE user_id = ?').run(userId);
  database.prepare('DELETE FROM auth_challenges WHERE user_id = ?').run(userId);
  if (!preserveRecoveryCodes) database.prepare('DELETE FROM backup_recovery_codes WHERE user_id = ?').run(userId);
  revokeOtherSessions(database, userId, '');
}

export function createAuthRouter(database: RuntimeDatabase, production = false): Router {
  const newPasswordMin = production ? 15 : 4;
  const router = Router();
  const authenticated = ownerSession(database);
  const passiveOwner = ownerSession(database, false);
  const recentAuth = requireRecentAuthentication(database);
  const ownsSession = requireOwnedResource(database, 'session');
  const networkIntel = createNetworkIntelligence();
  const captcha = createCaptcha(database);
  const securityEvents = createSecurityEvents(database);
  const mailReset = passwordResetMailer();
  const sendMail = transactionalEmail();
  const mailOrigin = emailLinkOrigin();
  const notifyAccount = accountNotifications(database);
  const sms = dataKey() ? twilioVerify() : null;
  const social = {
    google: googleOAuth(), facebook: facebookOAuth(), microsoft: microsoftOAuth(),
    organization: microsoftOAuth(true), apple: appleOAuth(),
  };
  const resetEvent = database.prepare(`INSERT INTO password_reset_events
    (user_id, email_hash, source_hash, event, occurred_at) VALUES (?, ?, ?, ?, ?)`);
  const purgeResetEvents = database.prepare('DELETE FROM password_reset_events WHERE occurred_at < ?');
  const resetRequestCount = database.prepare(`SELECT COUNT(*) AS count FROM password_reset_events
    WHERE event = 'requested' AND source_hash = ? AND occurred_at >= ?`);
  const resetIssueCount = database.prepare(`SELECT COUNT(*) AS count FROM password_reset_events
    WHERE event = 'issued' AND email_hash = ? AND occurred_at >= ?`);

  // Keep only a bounded audit window; entries contain one-way identifiers, never credentials or tokens.
  let nextCleanup = 0;
  router.use((_request, _response, next) => {
    if (Date.now() >= nextCleanup) {
      nextCleanup = Date.now() + 60_000;
      try {
        database.prepare('DELETE FROM authentication_attempts WHERE attempted_at < ?')
          .run(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString());
        database.prepare('DELETE FROM auth_challenges WHERE expires_at < ?')
          .run(new Date(Date.now() - 15 * 60_000).toISOString());
        database.prepare(`DELETE FROM refresh_tokens WHERE session_id IN
          (SELECT id FROM sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL)`).run(nowIso());
      } catch {
        // Cleanup is best-effort and never changes an authentication response.
      }
    }
    next();
  });
  const userProjection = `SELECT id, voux_open(normalized_email, email_envelope, 'email:' || id) AS email,
    voux_open(display_name, display_name_envelope, 'name:' || id) AS displayName,
    password_hash AS passwordHash, password_changed_at AS passwordChangedAt, created_at AS createdAt,
    mfa_method AS mfaMethod, mfa_secret AS mfaSecret, mfa_last_step AS mfaLastStep, email_verified AS emailVerified FROM users`;
  const findUser = database.prepare(userProjection + ' WHERE normalized_email = ?');
  const findById = database.prepare(userProjection + ' WHERE id = ?');

  function createAccount(email: string, name: string, passwordHash: string | null, emailVerified = false): string {
    const id = randomUUID();
    const sealedEmail = sealAccountField(email, 'email:' + id);
    database.prepare(`INSERT INTO users (id, normalized_email, display_name, password_hash, email_envelope, display_name_envelope, email_verified)
      VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, emailIndex(email), sealedEmail ? 'Encrypted profile' : name, passwordHash,
        sealedEmail, sealAccountField(name, 'name:' + id), Number(emailVerified));
    return id;
  }

  function queueMail(userId: string, target: string, subject: string, text: string, event: string) {
    if (!sendMail) return;
    void sendMail(target, subject, text).then(
      () => auditEvent(database, userId, `mail_${event}_accepted`),
      () => auditEvent(database, userId, `mail_${event}_failed`),
    ).catch(() => console.error('Could not record email delivery outcome.'));
  }

  function invalidChallenge(response: Parameters<RequestHandler>[1]): void {
    jsonError(response, 400, 'INVALID_AUTH_CHALLENGE', 'This link or code is invalid or expired. Start again.');
  }

  function completeSignIn(request: Request, response: Parameters<RequestHandler>[1], user: UserRow, proof?: {
    challenge?: NonNullable<ReturnType<typeof findChallenge>>; magic?: boolean; totpStep?: number;
    external?: 'phone' | SocialProvider; stillLinked?: () => boolean; redirect?: boolean;
  }) {
    const emailHash = sha256(user.email);
    const passwordless = Boolean(proof?.magic || proof?.external);
    const userAgent = request.get('user-agent')?.slice(0, 300) || null;
    const source = sourceAddressHash(request);
    const network = networkPrefix(requestAddress(request));
    const intel = networkIntel.lookup(requestAddress(request));
    if (!networkIntel.allows(intel)) {
      auditEvent(database, user.id, 'login_blocked_country');
      jsonError(response, 403, 'COUNTRY_POLICY_BLOCK', 'Sign-in is restricted from this network.');
      return;
    }
    const now = nowIso();
    const sessionId = randomUUID();
    const expires = Math.floor(Date.now() / 1000) + SESSION_MAX_AGE_SECONDS;
    const expiresAt = new Date(expires * 1000).toISOString();
    const { access, refresh } = makeTokenPair(user.id, sessionId, expires);
    const storedBrowser = readCookie(request, BROWSER_COOKIE);
    const browserToken = storedBrowser && opaqueTokenPattern.test(storedBrowser)
      ? storedBrowser : randomBytes(32).toString('base64url');
    let hasAlert = false;
    database.exec('BEGIN IMMEDIATE');
    try {
      const latest = database.prepare(`SELECT single_device, frozen_until, login_start_hour, login_end_hour,
        mfa_last_step FROM users WHERE id = ?`).get(user.id);
      const currentUser = findById.get(user.id) as UserRow | undefined;
      if (!latest || !currentUser || accountPin(currentUser) !== accountPin(user) ||
          (user.mfaMethod && (!proof?.challenge || passwordless)) || (proof?.stillLinked && !proof.stillLinked())) {
        database.exec('ROLLBACK');
        jsonError(response, 401, 'SIGN_IN_FAILED', 'Could not complete this sign-in.');
        return;
      }
      if (typeof latest.frozen_until === 'string' && latest.frozen_until > now) {
        auditEvent(database, user.id, 'login_blocked_frozen');
        database.exec('COMMIT');
        response.status(423).json({ error: { code: 'ACCOUNT_FROZEN', message: 'This account is temporarily frozen.' }, availableAt: latest.frozen_until });
        return;
      }
      if (!loginHourAllowed(latest.login_start_hour as number | null, latest.login_end_hour as number | null, new Date(now).getUTCHours())) {
        auditEvent(database, user.id, 'login_blocked_schedule');
        database.exec('COMMIT');
        jsonError(response, 403, 'LOGIN_OUTSIDE_ALLOWED_HOURS', 'Sign-in is outside your allowed UTC hours.');
        return;
      }
      const since = new Date(Date.now() - RATE_WINDOW_MS).toISOString();
      const accountSince = user.passwordChangedAt && user.passwordChangedAt > since ? user.passwordChangedAt : since;
      const failures = failureCount(database, 'email_hash', emailHash, accountSince);
      if (proof && (failures >= MAX_EMAIL_FAILURES || failureCount(database, 'source_hash', source, since) >= MAX_SOURCE_FAILURES)) {
        database.exec('ROLLBACK');
        jsonError(response, 429, 'SIGN_IN_TEMPORARILY_BLOCKED', 'Unable to sign in right now. Try again later.');
        return;
      }
      if (proof?.challenge && (proof.challenge.credentialPin !== accountPin(user)
          || (proof.totpStep !== undefined && proof.totpStep <= Number(latest.mfa_last_step ?? -1))
          || !consumeChallenge(database, proof.challenge))) {
        database.exec('ROLLBACK');
        invalidChallenge(response);
        return;
      }
      if (proof?.magic) database.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(user.id);
      if (proof?.totpStep !== undefined) database.prepare('UPDATE users SET mfa_last_step = ? WHERE id = ?').run(proof.totpStep, user.id);
      revokePresentedSession(database, request, now);
      if (latest.single_device === 1) revokeOtherSessions(database, user.id, '');
      database.prepare(`INSERT INTO sessions
        (id, user_id, token_hash, created_at, expires_at, user_agent, source_network, reauthenticated_at, auth_scheme,
          device_fingerprint, country_code, network_type)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'jwt', ?, ?, ?)`).run(sessionId, user.id, sha256(access), now, expiresAt,
          userAgent, network, passwordless ? null : now, deviceFingerprint(request, browserToken),
          intel?.country ?? null, intel?.type ?? null);
      database.prepare('INSERT INTO refresh_tokens (session_id, token_hash) VALUES (?, ?)').run(sessionId, sha256(refresh));
      hasAlert = securityEvents.recordSignIn(user.id, emailHash, sha256(user.id + ':' + browserToken), network, userAgent, failures, now);
      recordAttempt(database, emailHash, source, true, userAgent, network, user.id, intel);
      if (intel && intel.type !== 'direct') auditEvent(database, user.id, 'login_network_' + intel.type);
      if (proof) auditEvent(database, user.id, proof.external ? proof.external + '_login_verified' : proof.magic ? 'magic_link_used' : 'mfa_login_verified');
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }

    if (hasAlert) securityEvents.publish(user.id);
    setSessionCookies(request, response, access, refresh, expires);
    response.append('Set-Cookie', `${BROWSER_COOKIE}=${browserToken}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${securityEvents.browserSeconds}${request.secure ? '; Secure' : ''}`);
    // Clear the old narrower cookie after migrating existing browsers.
    for (const path of ['/api/auth/login', '/api/auth']) {
      response.append('Set-Cookie', `${BROWSER_COOKIE}=; Path=${path}; Max-Age=0; HttpOnly; SameSite=Strict${request.secure ? '; Secure' : ''}`);
    }
    if (proof?.redirect) response.redirect(303, '/');
    else response.status(200).json({ user: safeUser(user) });
    notifyAccount(user.id, 'login');
  }

  const phoneFormat = /^\+[1-9][0-9]{7,14}$/;
  const challengeLife = 5 * 60_000;
  const phonePath = '/api/auth/phone';

  function temporaryCookie(request: Request, response: Parameters<RequestHandler>[1], name: string, value: string, path: string, lax = false) {
    response.append('Set-Cookie', `${name}=${value}; Path=${path}; HttpOnly; SameSite=${lax ? 'Lax' : 'Strict'}; Max-Age=${value ? 300 : 0}${request.secure ? '; Secure' : ''}`);
  }

  function recentSession(userId: string, sessionId: string): boolean {
    const now = nowIso();
    return Boolean(database.prepare(`SELECT 1 FROM sessions WHERE id = ? AND user_id = ? AND ${activeSession} AND reauthenticated_at > ?`)
      .get(sessionId, userId, now, idleCutoff(), now, new Date(Date.now() - REAUTH_MS).toISOString()));
  }

  router.get('/external-methods', (_request, response) => {
    response.json({ phone: Boolean(sms), ...Object.fromEntries(socialProviders.map(({ id }) => [id, Boolean(social[id])])) });
  });

  router.get('/external-identities', authenticated, (_request, response) => {
    const userId = response.locals.userId;
    const phone = database.prepare('SELECT phone_envelope AS envelope FROM account_phone_numbers WHERE user_id = ?').get(userId);
    const number = phone && openAccountField('', String(phone.envelope), 'phone:' + userId);
    response.json({
      phone: number ? '••••' + number.slice(-4) : null,
      phoneAvailable: Boolean(sms),
      ...Object.fromEntries(socialProviders.flatMap(({ id }) => [
        [id, Boolean(database.prepare('SELECT 1 FROM social_identities WHERE user_id = ? AND provider = ?').get(userId, id))],
        [id + 'Available', Boolean(social[id])],
      ])),
    });
  });

  async function startPhone(request: Request, response: Parameters<RequestHandler>[1], purpose: 'enroll' | 'login') {
    const phone = request.body?.phone;
    if (!sms) { jsonError(response, 503, 'PHONE_UNAVAILABLE', 'Phone verification is not configured.'); return; }
    if (typeof phone !== 'string' || !phoneFormat.test(phone.trim())) {
      jsonError(response, 400, 'INVALID_PHONE', 'Enter an international phone number beginning with + and the country code.');
      return;
    }
    const number = phone.trim();
    const index = phoneIndex(number);
    const linked = database.prepare('SELECT user_id AS userId FROM account_phone_numbers WHERE phone_index = ?')
      .get(index)?.userId;
    const userId = purpose === 'enroll' ? response.locals.userId as string : linked;
    const user = typeof userId === 'string' ? findById.get(userId) as UserRow | undefined : undefined;
    const token = randomBytes(32).toString('base64url');
    const browser = randomBytes(32).toString('base64url');
    const id = sha256(token);
    const expires = new Date(Date.now() + challengeLife).toISOString();
    const since = new Date(Date.now() - 15 * 60_000).toISOString();
    database.prepare('DELETE FROM phone_verifications WHERE expires_at < ?').run(since);
    if (purpose === 'enroll' && linked && linked !== userId) {
      jsonError(response, 409, 'PHONE_UNAVAILABLE', 'This phone number is unavailable.');
      return;
    }

    const canSend = user && (purpose === 'enroll' || !user.mfaMethod) &&
      networkIntel.allows(networkIntel.lookup(requestAddress(request)));
    if (canSend) {
      const saved = database.prepare(`INSERT INTO phone_verifications
        (id_hash, user_id, purpose, credential_pin, browser_hash, phone_envelope, expires_at, created_at)
        SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM phone_verifications
          WHERE user_id = ? AND purpose = ? AND created_at >= ?) < 3`)
        .run(id, user.id, purpose, accountPin(user), sha256(browser), sealAccountField(number, 'phone-flow:' + id), expires,
          nowIso(), user.id, purpose, since);
      if (saved.changes) {
        // Queue the provider call after the uniform response for public sign-ins.
        response.once('finish', () => {
          void sms.start(number).then((sid) => {
            if (sid) database.prepare('UPDATE phone_verifications SET provider_sid = ? WHERE id_hash = ?').run(sid, id);
            auditEvent(database, user.id, sid ? 'sms_otp_sent' : 'sms_otp_failed');
          }, () => auditEvent(database, user.id, 'sms_otp_failed')).catch(() => console.error('Could not record SMS verification.'));
        });
      }
    }
    temporaryCookie(request, response, PHONE_BROWSER_COOKIE, browser, phonePath);
    response.status(202).json({ challenge: token, message: 'If the number can be verified, an SMS code will arrive.' });
  }

  async function verifyPhone(request: Request, response: Parameters<RequestHandler>[1], purpose: 'enroll' | 'login') {
    const { challenge, code } = request.body ?? {};
    const browser = readCookie(request, PHONE_BROWSER_COOKIE);
    const rejected = () => jsonError(response, 400, 'INVALID_PHONE_CODE', 'This code or verification session cannot be used.');
    if (!sms || typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challenge) ||
        typeof code !== 'string' || !/^\d{4,10}$/.test(code) || !browser || !opaqueTokenPattern.test(browser)) return rejected();
    const id = sha256(challenge);
    const row = database.prepare(`SELECT user_id AS userId, credential_pin AS pin, phone_envelope AS envelope,
      provider_sid AS sid FROM phone_verifications WHERE id_hash = ? AND purpose = ? AND browser_hash = ?
      AND expires_at > ? AND attempts < 5`).get(id, purpose, sha256(browser), nowIso());
    if (!row || (purpose === 'enroll' && row.userId !== response.locals.userId)) return rejected();
    if (!row.sid) return rejected();
    if (!database.prepare('UPDATE phone_verifications SET attempts = attempts + 1 WHERE id_hash = ? AND attempts < 5').run(id).changes) return rejected();
    const number = openAccountField('', String(row.envelope), 'phone-flow:' + id);
    try {
      if (!await sms.check(String(row.sid), code, number)) return rejected();
    } catch {
      jsonError(response, 503, 'PHONE_UNAVAILABLE', 'Phone verification is temporarily unavailable.');
      return;
    }

    const user = findById.get(String(row.userId)) as UserRow | undefined;
    if (!user || accountPin(user) !== row.pin || !database.prepare(`UPDATE phone_verifications
      SET provider_sid = NULL, attempts = 5 WHERE id_hash = ? AND provider_sid = ? AND expires_at > ?`)
      .run(id, row.sid, nowIso()).changes) return rejected();
    temporaryCookie(request, response, PHONE_BROWSER_COOKIE, '', phonePath);
    const index = phoneIndex(number);
    if (purpose === 'login') {
      return completeSignIn(request, response, user, {
        external: 'phone', stillLinked: () => Boolean(database.prepare('SELECT 1 FROM account_phone_numbers WHERE user_id = ? AND phone_index = ?').get(user.id, index)),
      });
    }
    if (!recentSession(user.id, response.locals.sessionId)) return rejected();
    const matched = database.prepare('SELECT user_id AS userId FROM account_phone_numbers WHERE phone_index = ?').get(index);
    if (matched && matched.userId !== user.id) { jsonError(response, 409, 'PHONE_UNAVAILABLE', 'This phone number is unavailable.'); return; }
    database.prepare(`INSERT INTO account_phone_numbers (user_id, phone_index, phone_envelope) VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET phone_index = excluded.phone_index, phone_envelope = excluded.phone_envelope`)
      .run(user.id, index, sealAccountField(number, 'phone:' + user.id));
    auditEvent(database, user.id, 'phone_linked');
    response.status(204).end();
  }

  router.post('/phone/request', validateOrigin, captcha.requireCaptcha('phone'), (request, response) => startPhone(request, response, 'login'));
  router.post('/phone/verify', validateOrigin, (request, response) => verifyPhone(request, response, 'login'));
  router.post('/phone/enroll', validateOrigin, authenticated, recentAuth, (request, response) => startPhone(request, response, 'enroll'));
  router.post('/phone/confirm', validateOrigin, authenticated, recentAuth, (request, response) => verifyPhone(request, response, 'enroll'));
  router.post('/phone/remove', validateOrigin, authenticated, recentAuth, (_request, response) => {
    const { userId, sessionId } = response.locals;
    database.prepare('DELETE FROM account_phone_numbers WHERE user_id = ?').run(userId);
    revokeOtherSessions(database, userId, sessionId);
    auditEvent(database, userId, 'phone_removed');
    response.status(204).end();
  });

  const getIdentity = database.prepare('SELECT user_id AS userId FROM social_identities WHERE provider = ? AND subject_hash = ?');
  const insertIdentity = database.prepare('INSERT INTO social_identities (user_id, provider, subject_hash) VALUES (?, ?, ?)');
  const saveSocialFlow = database.prepare(`INSERT INTO social_flows (state_hash, browser_hash, verifier, owner_id, owner_session_id, expires_at)
    VALUES (?, ?, ?, ?, ?, ?)`);

  function registerSocialIdentity(provider: SocialProvider, subjectHash: string, email: string, name: string) {
    database.exec('BEGIN IMMEDIATE');
    try {
      const existing = getIdentity.get(provider, subjectHash);
      let userId = existing?.userId as string | undefined;
      if (!userId && !findUser.get(emailIndex(email))) {
        userId = createAccount(email, name + ' user', null, true);
        insertIdentity.run(userId, provider, subjectHash);
        auditEvent(database, userId, provider + '_linked');
      }
      database.exec('COMMIT');
      return userId;
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  function signInWithIdentity(
    request: Request, response: Parameters<RequestHandler>[1], provider: SocialProvider,
    subjectHash: string, userId: string, reject: () => unknown, redirect: boolean,
  ) {
    const user = findById.get(userId) as UserRow | undefined;
    if (!user || user.mfaMethod) return reject();
    completeSignIn(request, response, user, {
      external: provider, redirect, stillLinked: () => getIdentity.get(provider, subjectHash)?.userId === user.id,
    });
  }

  for (const { id: provider, name } of socialProviders) {
    const oauth = social[provider];
    const route = '/' + socialRoute(provider);
    const callbackPath = route + '/callback';
    const cookiePath = '/api/auth' + callbackPath;
    const resultPath = (status: 'linked' | 'failed' | 'email-conflict' | 'unverified-email' | 'verify-email' | 'email-unavailable') =>
      '/social-result?status=' + status + (provider === 'google' ? '' : '&provider=' + provider);
    const stateHash = (state: string) => sha256(provider === 'google' ? state : provider + ':' + state);

    function startSocial(request: Request, response: Parameters<RequestHandler>[1], linking: boolean) {
      if (!oauth) { jsonError(response, 503, 'SOCIAL_UNAVAILABLE', 'This sign-in provider is not configured.'); return; }
      const state = randomBytes(32).toString('base64url');
      const verifier = randomBytes(32).toString('base64url');
      const browser = randomBytes(32).toString('base64url');
      database.prepare('DELETE FROM social_flows WHERE expires_at <= ?').run(nowIso());
      saveSocialFlow.run(stateHash(state), sha256(browser), verifier, linking ? response.locals.userId : null,
          linking ? response.locals.sessionId : null, new Date(Date.now() + challengeLife).toISOString());
      temporaryCookie(request, response, SOCIAL_BROWSER_COOKIE, browser, cookiePath, true);
      response.json({ url: oauth.authorizationUrl(state, Buffer.from(sha256(verifier), 'hex').toString('base64url'), verifier) });
    }

    // Reuse short-lived, one-use OAuth storage for mailbox verification. The proof binds
    // the browser, provider configuration, verified subject and email without storing the email or code.
    const registrationScope = oauth && 'registrationScope' in oauth ? oauth.registrationScope : null;
    const signupCookie = 'voux_social_signup';
    const signupPath = '/api/auth' + route + '/signup';
    function signupKey(request: Request): string | null {
      const browser = readCookie(request, signupCookie);
      return registrationScope && browser && opaqueTokenPattern.test(browser)
        ? sha256(JSON.stringify(['social-signup', provider, registrationScope, browser])) : null;
    }
    function invalidSignup(response: Parameters<RequestHandler>[1]) {
      jsonError(response, 400, 'INVALID_SOCIAL_SIGNUP', 'This verification code or sign-up has expired or is invalid. Start again if needed.');
    }

    if (registrationScope) {
      router.post(route + '/signup/request', validateOrigin, async (request, response) => {
        const key = signupKey(request);
        const email = normalizeEmail(request.body?.email);
        if (!key || !email || !sendMail) return invalidSignup(response);
        const emailHash = sha256(email);
        const now = nowIso();
        const code = randomBytes(16).toString('base64url');
        const saved = database.prepare(`UPDATE social_flows SET verifier = verifier || ?, browser_hash = ?
          WHERE state_hash = ? AND expires_at > ? AND length(verifier) = 64
          AND (SELECT COUNT(*) FROM social_flows WHERE browser_hash = ? AND length(verifier) = 128 AND expires_at > ?) < 3`)
          .run(sha256(code), emailHash, key, now, emailHash, now);
        if (!saved.changes) return invalidSignup(response);
        try {
          await sendMail(email, 'Verify your VOUX ID email',
            'Enter this code in the browser where you started sign-up: ' + code);
        } catch {
          database.prepare('UPDATE social_flows SET verifier = substr(verifier, 1, 64), browser_hash = ? WHERE state_hash = ?')
            .run(key, key);
          return jsonError(response, 503, 'EMAIL_UNAVAILABLE', 'Could not send the verification code. Try again.');
        }
        response.status(202).json({ message: 'Check your email for the verification code.' });
      });

      router.post(route + '/signup/confirm', validateOrigin, (request, response) => {
        const key = signupKey(request);
        const email = normalizeEmail(request.body?.email);
        const code = request.body?.code;
        if (!key || !email || typeof code !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(code)) return invalidSignup(response);
        if (!networkIntel.allows(networkIntel.lookup(requestAddress(request)))) {
          return jsonError(response, 403, 'COUNTRY_POLICY_BLOCK', 'Sign-in is restricted from this network.');
        }
        const pending = database.prepare(`DELETE FROM social_flows WHERE state_hash = ? AND browser_hash = ?
          AND expires_at > ? AND length(verifier) = 128 AND substr(verifier, 65) = ?
          RETURNING substr(verifier, 1, 64) AS subjectHash`).get(key, sha256(email), nowIso(), sha256(code));
        if (!pending) return invalidSignup(response);
        temporaryCookie(request, response, signupCookie, '', signupPath);
        const subjectHash = String(pending.subjectHash);
        const userId = registerSocialIdentity(provider, subjectHash, email, name);
        if (!userId) return jsonError(response, 409, 'EMAIL_ALREADY_REGISTERED',
          'This email already has a VOUX ID account. Sign in to that account and explicitly link ' + name + ' in Settings.');
        signInWithIdentity(request, response, provider, subjectHash, userId, () => invalidSignup(response), false);
      });
    }

    router.post(route + '/start', validateOrigin, (request, response) => startSocial(request, response, false));
    router.post(route + '/link', validateOrigin, authenticated, recentAuth, (request, response) => startSocial(request, response, true));
    router.get(callbackPath, async (request, response) => {
      const reject = () => response.redirect(303, resultPath('failed'));
      const { state, code, iss } = request.query;
      const browser = readCookie(request, SOCIAL_BROWSER_COOKIE);
      if (!oauth || typeof state !== 'string' || !opaqueTokenPattern.test(state) || !browser ||
          (iss !== undefined && (provider !== 'google' || iss !== GOOGLE_ISSUER))) return reject();
      temporaryCookie(request, response, SOCIAL_BROWSER_COOKIE, '', cookiePath, true);
      const flow = database.prepare(`DELETE FROM social_flows WHERE state_hash = ? AND browser_hash = ? AND expires_at > ?
        RETURNING verifier, owner_id AS ownerId, owner_session_id AS sessionId`).get(stateHash(state), sha256(browser), nowIso());
      if (!flow || typeof code !== 'string' || !code.length || code.length > 4096) return reject();
      let subject: string | null = null;
      let email: string | null = null;
      try {
        if ('identity' in oauth) {
          const identity = await oauth.identity(code, String(flow.verifier));
          subject = identity?.subject ?? null;
          email = identity && 'verifiedEmail' in identity ? normalizeEmail(identity.verifiedEmail) : null;
        } else {
          subject = await oauth.subject(code);
        }
      } catch {
        return reject();
      }
      if (!subject) return reject();
      // The Google namespace represents its one accepted issuer including the legacy spelling.
      const subjectHash = sha256(provider + ':' + subject);
      if (typeof flow.ownerId === 'string' && typeof flow.sessionId === 'string') {
        if (!recentSession(flow.ownerId, flow.sessionId)) return reject();
        const link = database.prepare("INSERT OR IGNORE INTO social_identities (user_id, provider, subject_hash) VALUES (?, ?, ?)")
          .run(flow.ownerId, provider, subjectHash);
        if (!link.changes && getIdentity.get(provider, subjectHash)?.userId !== flow.ownerId) return reject();
        auditEvent(database, flow.ownerId, provider + '_linked');
        response.redirect(303, resultPath('linked'));
        return;
      }
      let userId = getIdentity.get(provider, subjectHash)?.userId as string | undefined;
      if (!userId && provider !== 'facebook') {
        if (!networkIntel.allows(networkIntel.lookup(requestAddress(request)))) return reject();
        if (email) {
          userId = registerSocialIdentity(provider, subjectHash, email, name);
          if (!userId) return response.redirect(303, resultPath('email-conflict'));
        } else if (registrationScope) {
          if (!sendMail) return response.redirect(303, resultPath('email-unavailable'));
          const signupBrowser = randomBytes(32).toString('base64url');
          const key = sha256(JSON.stringify(['social-signup', provider, registrationScope, signupBrowser]));
          saveSocialFlow.run(key, key, subjectHash, null, null, new Date(Date.now() + challengeLife).toISOString());
          temporaryCookie(request, response, signupCookie, signupBrowser, signupPath);
          return response.redirect(303, resultPath('verify-email'));
        } else {
          return response.redirect(303, resultPath('unverified-email'));
        }
      }
      if (!userId) return reject();
      signInWithIdentity(request, response, provider, subjectHash, userId, reject, true);
    });

    router.post(route + '/remove', validateOrigin, authenticated, recentAuth, (_request, response) => {
      const { userId, sessionId } = response.locals;
      database.prepare("DELETE FROM social_identities WHERE user_id = ? AND provider = ?").run(userId, provider);
      revokeOtherSessions(database, userId, sessionId);
      auditEvent(database, userId, provider + '_removed');
      response.status(204).end();
    });
  }

  router.get('/captcha', (_request, response) => { response.json({ siteKey: captcha.siteKey, newPasswordMin }); });

  router.post('/register', validateOrigin, captcha.requireCaptcha('register'), async (request, response) => {
    if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body)) {
      jsonError(response, 400, 'INVALID_REGISTRATION', 'A JSON object with account details is required.');
      return;
    }
    const body = request.body as Record<string, unknown>;
    const email = normalizeEmail(body.email);
    if (!email || !validDisplayName(body.displayName) || !validPassword(body.password) || [...body.password].length < newPasswordMin) {
      jsonError(response, 400, 'INVALID_REGISTRATION', `Enter a valid name and email, and a password between ${newPasswordMin} and 128 characters.`);
      return;
    }

    const existing = findUser.get(emailIndex(email));
    if (existing) {
      jsonError(response, 409, 'EMAIL_ALREADY_REGISTERED', 'An account already exists for this email address.');
      return;
    }

    const passwordHash = await hash(body.password, ARGON2_OPTIONS);
    try {
      createAccount(email, body.displayName.trim(), passwordHash);
    } catch (error) {
      if (error instanceof Error && error.message.includes('UNIQUE constraint failed: users.normalized_email')) {
        jsonError(response, 409, 'EMAIL_ALREADY_REGISTERED', 'An account already exists for this email address.');
        return;
      }
      throw error;
    }

    const user = findUser.get(emailIndex(email)) as UserRow;
    response.status(201).json({ user: safeUser(user), message: 'Account created. Sign in to continue.' });
  });

  router.post('/login', validateOrigin, captcha.requireCaptcha('login'), async (request, response) => {
    if (!request.body || typeof request.body !== 'object' || Array.isArray(request.body)) {
      jsonError(response, 400, 'INVALID_LOGIN_INPUT', 'Enter a valid email address and password.');
      return;
    }
    const body = request.body as Record<string, unknown>;
    const email = normalizeEmail(body.email);
    if (!email || !validPassword(body.password)) {
      jsonError(response, 400, 'INVALID_LOGIN_INPUT', 'Enter a valid email address and password.');
      return;
    }

    const emailHash = sha256(email);
    const sourceHash = sourceAddressHash(request);
    const network = networkPrefix(requestAddress(request));
    const intel = networkIntel.lookup(requestAddress(request));
    const userAgent = request.get('user-agent')?.slice(0, 300) || null;
    const since = new Date(Date.now() - RATE_WINDOW_MS).toISOString();
    const user = findUser.get(emailIndex(email)) as UserRow | undefined;
    // Keep the history visible after recovery. Only failures since the latest credential change count toward this account's lockout.
    const accountSince = user?.passwordChangedAt && user.passwordChangedAt > since ? user.passwordChangedAt : since;
    const accountLimited = failureCount(database, 'email_hash', emailHash, accountSince) >= MAX_EMAIL_FAILURES;
    const limited = accountLimited || failureCount(database, 'source_hash', sourceHash, since) >= MAX_SOURCE_FAILURES;
    if (limited) {
      securityEvents.failedLimit(user?.id ?? null, sourceHash, network, userAgent);
      jsonError(response, 429, 'SIGN_IN_TEMPORARILY_BLOCKED', 'Unable to sign in right now. Try again later.');
      if (user && accountLimited) notifyAccount(user.id, 'lockout');
      return;
    }

    const candidateHash = user?.passwordHash ?? await getDummyHash();
    const passwordMatches = await verify(candidateHash, body.password);
    if (!user?.passwordHash || !passwordMatches) {
      recordAttempt(database, emailHash, sourceHash, false, userAgent, network, user?.id ?? null, intel);
      jsonError(response, 401, 'SIGN_IN_FAILED', 'Email or password is incorrect.');
      return;
    }

    if (!user.mfaMethod) return completeSignIn(request, response, user);
    const current = findById.get(user.id) as UserRow | undefined;
    if (!current || accountPin(current) !== accountPin(user)) {
      jsonError(response, 401, 'SIGN_IN_FAILED', 'Could not complete this sign-in.');
      return;
    }
    if ((user.mfaMethod === 'email' && !sendMail) || (user.mfaMethod === 'totp' && !totpConfigured())) {
      jsonError(response, 503, 'MFA_UNAVAILABLE', 'This verification method is temporarily unavailable.');
      return;
    }
    const otp = user.mfaMethod === 'email' ? sixDigitCode() : undefined;
    if (!networkIntel.allows(intel)) {
      auditEvent(database, user.id, 'login_blocked_country');
      jsonError(response, 403, 'COUNTRY_POLICY_BLOCK', 'Sign-in is restricted from this network.');
      return;
    }
    const browserProof = randomBytes(32).toString('base64url');
    const challenge = issueChallenge(database, user, 'mfa_login', { ttl: 5, otp, limit: 5, browserProofHash: sha256(browserProof) });
    if (!challenge) {
      jsonError(response, 429, 'MFA_LIMITED', 'Too many code requests. Try again later.');
      return;
    }
    response.append('Set-Cookie', `${MFA_BROWSER_COOKIE}=${browserProof}; Path=/api/auth/login/verify; HttpOnly; SameSite=Strict; Max-Age=300${request.secure ? '; Secure' : ''}`);
    response.status(202).json({ challenge, method: user.mfaMethod });
    if (otp) queueMail(user.id, user.email, 'Your VOUX ID sign-in code', `Your sign-in code is ${otp}. It expires in 5 minutes.`, 'mfa_login');
  });

  router.post('/login/verify', validateOrigin, (request, response) => {
    const challenge = findChallenge(database, request.body?.challenge, 'mfa_login');
    const code = request.body?.code;
    const proof = readCookie(request, MFA_BROWSER_COOKIE);
    if (!challenge || !proof || !opaqueTokenPattern.test(proof) || challenge.browserProofHash !== sha256(proof) ||
        typeof code !== 'string' || !/^[0-9]{6}$/.test(code)) return invalidChallenge(response);
    const user = findById.get(challenge.userId) as UserRow | undefined;
    if (!user?.mfaMethod || challenge.credentialPin !== accountPin(user)) return invalidChallenge(response);
    const step = user.mfaMethod === 'totp' ? verifyTotp(user.id, user.mfaSecret, code, user.mfaLastStep) : null;
    if (user.mfaMethod === 'email' ? !verifyEmailCode(challenge, code) : step === null) {
      reserveCodeAttempt(database, challenge);
      auditEvent(database, user.id, 'mfa_login_rejected');
      return invalidChallenge(response);
    }
    response.append('Set-Cookie', `${MFA_BROWSER_COOKIE}=; Path=/api/auth/login/verify; Max-Age=0; HttpOnly; SameSite=Strict${request.secure ? '; Secure' : ''}`);
    completeSignIn(request, response, user, { challenge, totpStep: step ?? undefined });
  });

  router.post('/refresh', validateOrigin, (request, response) => {
    const raw = readCookie(request, REFRESH_COOKIE);
    const claims = verifySessionJwt(raw, 'refresh');
    if (!raw || !claims) {
      jsonError(response, 401, 'INVALID_REFRESH', 'Sign in to continue.');
      return;
    }

    if (!networkIntel.allows(networkIntel.lookup(requestAddress(request)))) {
      jsonError(response, 403, 'COUNTRY_POLICY_BLOCK', 'Session renewal is restricted from this network.');
      return;
    }
    const timestamp = nowIso();
    const digest = sha256(raw);
    database.exec('BEGIN IMMEDIATE');
    try {
      const session = database.prepare(`SELECT id, expires_at AS expiresAt, device_fingerprint AS fingerprint FROM sessions
        WHERE id = ? AND user_id = ? AND auth_scheme = 'jwt' AND ${activeSession}`)
        .get(claims.sid, claims.sub, timestamp, idleCutoff(), timestamp);
      if (session && process.env.DEVICE_SESSION_BINDING === '1') {
        const fingerprint = deviceFingerprint(request, readCookie(request, BROWSER_COOKIE));
        if (!fingerprint || session.fingerprint !== fingerprint) {
          database.exec('ROLLBACK');
          jsonError(response, 401, 'INVALID_REFRESH', 'Sign in to continue.');
          return;
        }
      }
      const token = session && database.prepare('SELECT used_at AS usedAt FROM refresh_tokens WHERE token_hash = ? AND session_id = ?')
        .get(digest, claims.sid);
      if (!session || !token) {
        database.exec('COMMIT');
        jsonError(response, 401, 'INVALID_REFRESH', 'Sign in to continue.');
        return;
      }
      if (typeof token.usedAt === 'string') {
        if (Date.now() - Date.parse(token.usedAt) <= REFRESH_RETRY_MS) {
          database.exec('COMMIT');
          jsonError(response, 409, 'REFRESH_ALREADY_ROTATED', 'The browser is already refreshing this session.');
          return;
        }
        database.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(timestamp, claims.sid);
        auditEvent(database, claims.sub, 'refresh_reuse_detected');
        database.exec('COMMIT');
        jsonError(response, 401, 'REFRESH_REUSED', 'This session ended. Sign in again.');
        return;
      }

      const expires = Math.floor(Date.parse(String(session.expiresAt)) / 1000);
      const next = makeTokenPair(claims.sub, claims.sid, expires);
      database.prepare('UPDATE refresh_tokens SET used_at = ? WHERE token_hash = ?').run(timestamp, digest);
      database.prepare('INSERT INTO refresh_tokens (session_id, token_hash) VALUES (?, ?)').run(claims.sid, sha256(next.refresh));
      database.exec('COMMIT');
      setSessionCookies(request, response, next.access, next.refresh, expires);
      response.status(204).end();
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  });

  router.post('/magic/request', validateOrigin, captcha.requireCaptcha('magic'), (request, response) => {
    if (!sendMail || !mailOrigin) {
      jsonError(response, 503, 'EMAIL_UNAVAILABLE', 'Magic-link email is not configured.');
      return;
    }
    const email = normalizeEmail(request.body?.email);
    if (!email) {
      jsonError(response, 400, 'INVALID_EMAIL', 'Enter a valid email address.');
      return;
    }
    const user = findUser.get(emailIndex(email)) as UserRow | undefined;
    const token = user?.emailVerified && !user.mfaMethod ? issueChallenge(database, user, 'magic', { ttl: 10 }) : null;
    response.status(202).json({ message: 'If this account supports magic-link sign-in, a link will be sent.' });
    if (token && user) queueMail(user.id, email, 'Sign in to VOUX ID',
      `This sign-in link expires in 10 minutes and works once:\n\n${actionLink(mailOrigin, '/email-sign-in', token)}`, 'magic');
  });

  router.post('/magic/verify', validateOrigin, (request, response) => {
    const challenge = findChallenge(database, request.body?.token, 'magic');
    const user = challenge && findById.get(challenge.userId) as UserRow | undefined;
    if (!challenge || !user?.emailVerified || user.mfaMethod || challenge.credentialPin !== accountPin(user)) return invalidChallenge(response);
    completeSignIn(request, response, user, { challenge, magic: true });
  });

  router.post('/email-change/request', validateOrigin, authenticated, recentAuth, (request, response) => {
    if (!sendMail || !mailOrigin) {
      jsonError(response, 503, 'EMAIL_UNAVAILABLE', 'Email verification is not configured.');
      return;
    }
    const userId = response.locals.userId;
    const user = findById.get(userId) as UserRow;
    const email = normalizeEmail(request.body?.email);
    if (!email || email === user.email) {
      jsonError(response, 400, 'INVALID_EMAIL', 'Enter a different valid email address.');
      return;
    }
    if (user.mfaMethod) {
      jsonError(response, 409, 'MFA_ENABLED', 'Verify and disable your current second factor before changing your email.');
      return;
    }
    if (findUser.get(emailIndex(email))) {
      jsonError(response, 409, 'EMAIL_NOT_AVAILABLE', 'This email address is unavailable.');
      return;
    }
    const token = issueChallenge(database, user, 'email_change', { ttl: 15, email });
    if (!token) {
      jsonError(response, 429, 'EMAIL_LIMITED', 'Too many verification requests. Try again later.');
      return;
    }
    auditEvent(database, userId, 'email_change_requested');
    response.status(202).json({ message: 'Open the verification link sent to your new email address.' });
    queueMail(userId, email, 'Verify your new VOUX ID email',
      `Confirm this email change within 15 minutes:\n\n${actionLink(mailOrigin, '/verify-email-change', token)}`, 'email_change');
  });

  router.post('/email-change/verify', validateOrigin, (request, response) => {
    const challenge = findChallenge(database, request.body?.token, 'email_change');
    const email = challenge?.pendingEmail;
    if (!challenge || !email) return invalidChallenge(response);
    database.exec('BEGIN IMMEDIATE');
    let oldEmail = '';
    try {
      const user = findById.get(challenge.userId) as UserRow | undefined;
      const frozen = database.prepare('SELECT frozen_until AS until FROM users WHERE id = ?').get(challenge.userId)?.until;
      if (!user || user.mfaMethod || challenge.credentialPin !== accountPin(user) || findUser.get(emailIndex(email)) ||
          (typeof frozen === 'string' && frozen > nowIso()) || !consumeChallenge(database, challenge)) {
        database.exec('ROLLBACK');
        return invalidChallenge(response);
      }
      database.prepare('UPDATE users SET normalized_email = ?, email_envelope = ?, email_verified = 1, updated_at = ? WHERE id = ?')
        .run(emailIndex(email), sealAccountField(email, 'email:' + user.id), nowIso(), user.id);
      database.prepare('DELETE FROM auth_challenges WHERE user_id = ?').run(user.id);
      database.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(user.id);
      revokeOtherSessions(database, user.id, '');
      auditEvent(database, user.id, 'email_changed');
      if (user.emailVerified) oldEmail = user.email;
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    response.json({ message: 'Email updated. Sign in with your new address.' });
    if (oldEmail) queueMail(challenge.userId, oldEmail, 'Your VOUX ID email was changed',
      'The sign-in email on your account changed. Existing sessions have been signed out.', 'email_changed');
  });

  router.get('/mfa', authenticated, (_request, response) => {
    const user = findById.get(response.locals.userId) as UserRow;
    response.json({ method: user.mfaMethod, emailAvailable: Boolean(sendMail), totpAvailable: totpConfigured() });
  });

  router.post('/mfa/start', validateOrigin, authenticated, recentAuth, (request, response) => {
    const user = findById.get(response.locals.userId) as UserRow;
    const requested = request.body?.method;
    const disabling = requested === 'disable';
    const method = disabling ? user.mfaMethod : requested;
    if ((!disabling && user.mfaMethod) || (method !== 'email' && method !== 'totp')) {
      jsonError(response, 400, 'INVALID_MFA_MODE', 'Choose an available method. Disable the current method before changing it.');
      return;
    }
    if ((method === 'email' && !sendMail) || (method === 'totp' && !totpConfigured())) {
      jsonError(response, 503, 'MFA_UNAVAILABLE', 'This verification method is not configured.');
      return;
    }
    const purpose = disabling ? 'mfa_disable' : method === 'email' ? 'mfa_enroll_email' : 'mfa_enroll_totp';
    const otp = method === 'email' ? sixDigitCode() : undefined;
    const secret = !disabling && method === 'totp' ? createTotpSecret(user.id) : null;
    const challenge = issueChallenge(database, user, purpose, { ttl: 5, otp, encryptedSecret: secret?.envelope });
    if (!challenge) {
      jsonError(response, 429, 'MFA_LIMITED', 'Too many code requests. Try again later.');
      return;
    }
    response.status(202).json({ challenge, method, ...(secret ? { setupKey: secret.setupKey } : {}) });
    if (otp) queueMail(user.id, user.email, 'Confirm your VOUX ID two-step verification',
      `Use verification code ${otp} within 5 minutes to confirm this change.`, 'mfa_settings');
  });

  router.post('/mfa/confirm', validateOrigin, authenticated, recentAuth, (request, response) => {
    const { method, challenge: raw, code } = request.body ?? {};
    if (!['email', 'totp', 'disable'].includes(method) || typeof code !== 'string' || !/^[0-9]{6}$/.test(code)) return invalidChallenge(response);
    const disabling = method === 'disable';
    const purpose = disabling ? 'mfa_disable' : method === 'email' ? 'mfa_enroll_email' : 'mfa_enroll_totp';
    const challenge = findChallenge(database, raw, purpose);
    const userId = response.locals.userId;
    const user = findById.get(userId) as UserRow;
    if (!challenge || challenge.userId !== userId || challenge.credentialPin !== accountPin(user) ||
        (disabling ? !user.mfaMethod : Boolean(user.mfaMethod))) return invalidChallenge(response);
    const verification = disabling ? user.mfaMethod : method;
    const secret = disabling ? user.mfaSecret : challenge.verifier;
    const step = verification === 'totp' ? verifyTotp(userId, secret, code, user.mfaLastStep) : null;
    if (verification === 'email' ? !verifyEmailCode(challenge, code) : step === null) {
      reserveCodeAttempt(database, challenge);
      auditEvent(database, userId, 'mfa_change_rejected');
      return invalidChallenge(response);
    }
    database.exec('BEGIN IMMEDIATE');
    try {
      const latest = findById.get(userId) as UserRow | undefined;
      if (!latest || accountPin(latest) !== accountPin(user) || !consumeChallenge(database, challenge) ||
          (step !== null && step <= (latest.mfaLastStep ?? -1))) {
        database.exec('ROLLBACK');
        return invalidChallenge(response);
      }
      database.prepare(`UPDATE users SET mfa_method = ?, mfa_secret = ?, mfa_last_step = ?,
          email_verified = CASE WHEN ? = 'email' THEN 1 ELSE email_verified END WHERE id = ?`)
        .run(disabling ? null : method, !disabling && method === 'totp' ? secret : null, disabling ? null : step, verification, userId);
      database.prepare('DELETE FROM auth_challenges WHERE user_id = ? AND used_at IS NULL').run(userId);
      revokeOtherSessions(database, userId, response.locals.sessionId);
      auditEvent(database, userId, disabling ? 'mfa_disabled' : 'mfa_enabled');
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    response.status(204).end();
  });

  router.post('/password-reset/request', validateOrigin, captcha.requireCaptcha('recovery'), (request, response) => {
    if (!mailReset) {
      jsonError(response, 503, 'RESET_UNAVAILABLE', 'Password reset email is not configured.');
      return;
    }
    const source = sourceAddressHash(request);
    const email = normalizeEmail(request.body?.email);
    const now = nowIso();
    purgeResetEvents.run(new Date(Date.now() - 30 * 24 * 60 * 60_000).toISOString());
    if (!email) {
      resetEvent.run(null, null, source, 'invalid_request', now);
      jsonError(response, 400, 'INVALID_EMAIL', 'Enter a valid email address.');
      return;
    }

    const emailHash = sha256(email);
    const since = new Date(Date.now() - RESET_TTL_MINUTES * 60_000).toISOString();
    let pending: { userId: string; token: string; tokenHash: string } | undefined;
    database.exec('BEGIN IMMEDIATE');
    try {
      database.prepare('DELETE FROM password_reset_tokens WHERE expires_at <= ?').run(now);
      const sourceTotal = (resetRequestCount.get(source, since) as AttemptRow).count;
      if (sourceTotal < 20) {
        resetEvent.run(null, emailHash, source, 'requested', now);
        const issueTotal = (resetIssueCount.get(emailHash, since) as AttemptRow).count;
        const user = findUser.get(emailIndex(email)) as UserRow | undefined;
        if (issueTotal >= 3) {
          resetEvent.run(user?.id ?? null, emailHash, source, 'throttled', now);
        } else if (user) {
          const token = randomBytes(32).toString('base64url');
          const tokenHash = sha256(token);
          const expiresAt = new Date(Date.now() + RESET_TTL_MINUTES * 60_000).toISOString();
          database.prepare('INSERT INTO password_reset_tokens VALUES (?, ?, ?)').run(tokenHash, user.id, expiresAt);
          resetEvent.run(user.id, emailHash, source, 'issued', now);
          pending = { userId: user.id, token, tokenHash };
        }
      }
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }

    response.status(202).json({ message: 'If an account exists for that email, a reset link will be sent.' });
    if (!pending) return;
    const { userId, token, tokenHash } = pending;
    // Delivery runs after the generic response so provider latency cannot reveal whether the account exists.
    void (async () => {
      let event = 'send_accepted';
      try {
        await mailReset(email, token);
      } catch {
        database.prepare('DELETE FROM password_reset_tokens WHERE token_hash = ?').run(tokenHash);
        event = 'send_failed';
      }
      resetEvent.run(userId, emailHash, source, event, nowIso());
    })().catch(() => console.error('Could not record VOUX ID password reset delivery.'));
  });

  router.post('/password-reset/confirm', validateOrigin, async (request, response) => {
    const { token, password } = request.body ?? {};
    const source = sourceAddressHash(request);
    const invalidToken = () => {
      resetEvent.run(null, null, source, 'invalid_token', nowIso());
      jsonError(response, 400, 'RESET_LINK_INVALID', 'This reset link is invalid or expired. Request a new link.');
    };
    if (!validPassword(password) || [...password].length < newPasswordMin) {
      resetEvent.run(null, null, source, 'invalid_request', nowIso());
      jsonError(response, 400, 'INVALID_PASSWORD', `Enter a password between ${newPasswordMin} and 128 characters.`);
      return;
    }
    if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
      invalidToken();
      return;
    }

    const tokenHash = sha256(token);
    const findReset = database.prepare('SELECT user_id AS userId FROM password_reset_tokens WHERE token_hash = ? AND expires_at > ?');
    if (!findReset.get(tokenHash, nowIso())) {
      invalidToken();
      return;
    }

    const newHash = await hash(password, ARGON2_OPTIONS);
    database.exec('BEGIN IMMEDIATE');
    try {
      const now = nowIso();
      const reset = findReset.get(tokenHash, now) as { userId: string } | undefined;
      if (!reset) {
        invalidToken();
        database.exec('COMMIT');
        return;
      }
      const user = database.prepare(`SELECT voux_open(normalized_email, email_envelope, 'email:' || id) AS email FROM users WHERE id = ?`).get(reset.userId) as { email: string };
      replacePassword(database, reset.userId, newHash, now);
      database.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(reset.userId);
      const emailHash = sha256(user.email);
      resetEvent.run(reset.userId, emailHash, source, 'reset_completed', now);
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    response.status(204).end();
  });

  router.post('/reauthenticate', validateOrigin, authenticated, async (request, response) => {
    const password = request.body?.currentPassword;
    if (!validPassword(password)) {
      jsonError(response, 400, 'INVALID_PASSWORD', 'Enter your current password.');
      return;
    }
    const { userId, sessionId } = response.locals;
    if (!reserveCredentialCheck(database, userId)) {
      jsonError(response, 429, 'REAUTHENTICATION_LIMITED', 'Too many verification attempts. Try again later.');
      return;
    }
    const previous = database.prepare('SELECT password_hash AS hash FROM users WHERE id = ?').get(userId) as { hash: string | null };
    if (!previous.hash || !await verify(previous.hash, password)) {
      auditEvent(database, userId, 'reauthentication_failed');
      jsonError(response, 403, 'PASSWORD_VERIFICATION_FAILED', 'The current password is incorrect.');
      return;
    }
    const now = nowIso();
    database.exec('BEGIN IMMEDIATE');
    try {
      if (!sessionStillAuthorized(database, userId, sessionId, previous.hash, now)) {
        database.exec('ROLLBACK');
        jsonError(response, 401, 'AUTHENTICATION_REQUIRED', 'Your session ended. Sign in and try again.');
        return;
      }
      database.prepare('UPDATE sessions SET reauthenticated_at = ? WHERE id = ?').run(now, sessionId);
      database.prepare('DELETE FROM credential_verification_attempts WHERE user_id = ?').run(userId);
      auditEvent(database, userId, 'reauthentication_succeeded');
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    response.status(204).end();
  });

  router.get('/audit', passiveOwner, (request, response) => {
    const before = request.query.before === undefined ? Number.MAX_SAFE_INTEGER : Number(String(request.query.before));
    if (!Number.isSafeInteger(before) || before < 1) {
      jsonError(response, 400, 'INVALID_AUDIT_CURSOR', 'Choose a valid audit page.');
      return;
    }
    response.json(readAudit(database, response.locals.userId, before));
  });

  router.get('/login-hours', authenticated, (_request, response) => {
    const hours = database.prepare('SELECT login_start_hour AS startHour, login_end_hour AS endHour FROM users WHERE id = ?')
      .get(response.locals.userId);
    response.json(hours);
  });

  router.post('/login-hours', validateOrigin, authenticated, recentAuth, (request, response) => {
    const { startHour, endHour } = request.body ?? {};
    const validHour = (hour: unknown): hour is number => typeof hour === 'number' && Number.isInteger(hour) && hour >= 0 && hour <= 23;
    if (!(startHour === null && endHour === null) && (!validHour(startHour) || !validHour(endHour) || startHour === endHour)) {
      jsonError(response, 400, 'INVALID_LOGIN_HOURS', 'Choose two different UTC hours or turn the restriction off.');
      return;
    }
    database.prepare('UPDATE users SET login_start_hour = ?, login_end_hour = ? WHERE id = ?')
      .run(startHour, endHour, response.locals.userId);
    response.status(204).end();
  });

  router.get('/recovery-codes', authenticated, (_request, response) => {
    const count = database.prepare('SELECT COUNT(*) AS remaining FROM backup_recovery_codes WHERE user_id = ?')
      .get(response.locals.userId);
    response.json(count);
  });

  router.post('/recovery-codes', validateOrigin, authenticated, recentAuth, (_request, response) => {
    const { userId } = response.locals;
    const codes = Array.from({ length: 8 }, () => randomBytes(16).toString('hex'));
    database.exec('BEGIN IMMEDIATE');
    try {
      database.prepare('DELETE FROM backup_recovery_codes WHERE user_id = ?').run(userId);
      const insert = database.prepare('INSERT INTO backup_recovery_codes (user_id, code_hash) VALUES (?, ?)');
      for (const code of codes) insert.run(userId, sha256(userId + ':' + code));
      auditEvent(database, userId, 'recovery_codes_generated');
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    response.json({ codes: codes.map((code) => code.replace(/(.{8})(?=.)/g, '$1-')) });
  });

  router.get('/security-question', authenticated, (_request, response) => {
    response.json(database.prepare('SELECT recovery_question AS question FROM users WHERE id = ?').get(response.locals.userId));
  });

  router.post('/security-question', validateOrigin, authenticated, recentAuth, async (request, response) => {
    const { question, answer } = request.body ?? {};
    const normalized = typeof answer === 'string' ? answer.normalize('NFKC').trim().toLowerCase() : '';
    if (question !== null && (!validRecoveryQuestion(question) || normalized.length < 12 || normalized.length > 128)) {
      jsonError(response, 400, 'INVALID_SECURITY_QUESTION', 'Choose a question and a private answer of 12–128 characters.');
      return;
    }
    const { userId, sessionId } = response.locals;
    const hashed = question === null ? null : await hash(normalized, ARGON2_OPTIONS);
    const timestamp = nowIso();
    const changed = database.prepare(`UPDATE users SET recovery_question = ?, recovery_answer_hash = ? WHERE id = ?
      AND EXISTS (SELECT 1 FROM sessions WHERE id = ? AND user_id = users.id AND ${activeSession})`)
      .run(question, hashed, userId, sessionId, timestamp, idleCutoff(), timestamp);
    if (!changed.changes) {
      jsonError(response, 401, 'AUTHENTICATION_REQUIRED', 'Sign in to continue.');
      return;
    }
    auditEvent(database, userId, question === null ? 'security_question_removed' : 'security_question_updated');
    response.status(204).end();
  });

  router.post('/password-reset/backup-code', validateOrigin, async (request, response) => {
    const email = normalizeEmail(request.body?.email);
    const raw = request.body?.code;
    const password = request.body?.password;
    const code = typeof raw === 'string' && raw.length <= 40 ? raw.trim().toLowerCase().replaceAll('-', '') : '';
    if (!email || !/^[a-f0-9]{32}$/.test(code) || !validPassword(password) || [...password].length < 15) {
      jsonError(response, 400, 'INVALID_BACKUP_RESET', 'Enter an email, a recovery code and a password of 15–128 characters.');
      return;
    }
    const user = findUser.get(emailIndex(email)) as UserRow | undefined;
    const invalidCode = () => jsonError(response, 400, 'INVALID_RECOVERY_CODE', 'This recovery code cannot be used.');
    if (!user) return invalidCode();
    const codeHash = sha256(user.id + ':' + code);
    if (!database.prepare('SELECT 1 FROM backup_recovery_codes WHERE user_id = ? AND code_hash = ?').get(user.id, codeHash)) {
      auditEvent(database, user.id, 'recovery_code_rejected');
      return invalidCode();
    }
    const recovery = database.prepare('SELECT recovery_question AS question, recovery_answer_hash AS answerHash FROM users WHERE id = ?')
      .get(user.id);
    if (typeof recovery?.answerHash === 'string') {
      const answer = request.body?.answer;
      const normalized = typeof answer === 'string' && answer.length <= 128 ? answer.normalize('NFKC').trim().toLowerCase() : '';
      if (!normalized || request.body?.question !== recovery.question || !reserveCredentialCheck(database, user.id) ||
          !await verify(recovery.answerHash, normalized)) return invalidCode();
    }
    const newHash = await hash(password, ARGON2_OPTIONS);
    database.exec('BEGIN IMMEDIATE');
    try {
      const current = database.prepare('SELECT password_hash AS hash, recovery_answer_hash AS answer FROM users WHERE id = ?').get(user.id);
      if (current?.hash !== user.passwordHash || current?.answer !== recovery?.answerHash ||
          !database.prepare('DELETE FROM backup_recovery_codes WHERE user_id = ? AND code_hash = ?').run(user.id, codeHash).changes) {
        database.exec('ROLLBACK');
        return invalidCode();
      }
      replacePassword(database, user.id, newHash, nowIso(), true);
      auditEvent(database, user.id, 'recovery_code_used');
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    response.status(204).end();
  });

  router.post('/account/delete', validateOrigin, authenticated, recentAuth, (request, response) => {
    if (request.body?.confirmation !== 'DELETE') {
      jsonError(response, 400, 'DELETION_NOT_CONFIRMED', 'Enter DELETE to permanently delete your account.');
      return;
    }
    const userId = response.locals.userId;
    database.exec('BEGIN IMMEDIATE');
    try {
      const user = database.prepare(`SELECT voux_open(normalized_email, email_envelope, 'email:' || id) AS email FROM users WHERE id = ?`).get(userId) as { email: string };
      const emailHash = sha256(user.email);
      database.prepare('DELETE FROM authentication_attempts WHERE email_hash = ?').run(emailHash);
      database.prepare('DELETE FROM password_reset_events WHERE user_id = ? OR email_hash = ?').run(userId, emailHash);
      database.prepare('DELETE FROM security_events WHERE user_id = ?').run(userId);
      database.prepare('DELETE FROM users WHERE id = ?').run(userId);
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    clearSessionCookie(request, response);
    response.status(204).end();
  });

  router.get('/profile-lock', authenticated, (_request, response) => {
    const row = database.prepare('SELECT profile_locked FROM users WHERE id = ?').get(response.locals.userId);
    response.json({ locked: row?.profile_locked === 1 });
  });

  router.post('/profile-lock', validateOrigin, authenticated, recentAuth, (request, response) => {
    const locked = request.body?.locked;
    if (typeof locked !== 'boolean') {
      jsonError(response, 400, 'INVALID_PROFILE_LOCK', 'Choose whether to lock your profile.');
      return;
    }
    database.prepare('UPDATE users SET profile_locked = ? WHERE id = ?').run(Number(locked), response.locals.userId);
    response.status(204).end();
  });

  router.get('/security/alerts', passiveOwner, (_request, response) => {
    response.json({ alerts: securityEvents.list(response.locals.userId) });
  });

  router.get('/security/alerts/stream', passiveOwner, (_request, response) => {
    const { userId, sessionId } = response.locals;
    const session = database.prepare(`SELECT 1 FROM sessions WHERE id = ? AND user_id = ? AND ${activeSession}`);
    securityEvents.stream(userId, response, () => Boolean(session.get(sessionId, userId, nowIso(), idleCutoff(), nowIso())));
  });

  router.get('/security', passiveOwner, (_request, response) => {
    const userId = response.locals.userId;
    const user = database.prepare(`SELECT voux_open(normalized_email, email_envelope, 'email:' || id) AS email FROM users WHERE id = ?`).get(userId) as { email: string };
    response.json(readAccountSecurity(database, userId, sha256(user.email)));
  });

  router.post('/password/change', validateOrigin, authenticated, async (request, response) => {
    const { currentPassword, newPassword } = request.body ?? {};
    if (!validPassword(currentPassword) || !validPassword(newPassword) || [...newPassword].length < 15) {
      jsonError(response, 400, 'INVALID_PASSWORD', 'Enter your current password and a new password of 15–128 characters.');
      return;
    }
    if (currentPassword === newPassword) {
      jsonError(response, 400, 'PASSWORD_UNCHANGED', 'Choose a password different from your current one.');
      return;
    }

    const { userId, sessionId } = response.locals;
    if (!reserveCredentialCheck(database, userId)) {
      jsonError(response, 429, 'PASSWORD_CHANGE_LIMITED', 'Too many password change attempts. Try again later.');
      return;
    }

    const previous = database.prepare('SELECT password_hash AS hash FROM users WHERE id = ?').get(userId) as { hash: string | null };
    if (!previous.hash || !await verify(previous.hash, currentPassword)) {
      jsonError(response, 403, 'PASSWORD_VERIFICATION_FAILED', 'The current password is incorrect.');
      return;
    }
    const newHash = await hash(newPassword, ARGON2_OPTIONS);
    database.exec('BEGIN IMMEDIATE');
    try {
      const now = nowIso();
      if (!sessionStillAuthorized(database, userId, sessionId, previous.hash, now)) {
        database.exec('ROLLBACK');
        jsonError(response, 401, 'AUTHENTICATION_REQUIRED', 'Your session ended. Sign in and try again.');
        return;
      }
      replacePassword(database, userId, newHash, now);
      database.prepare('DELETE FROM credential_verification_attempts WHERE user_id = ?').run(userId);
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    clearSessionCookie(request, response);
    response.status(204).end();
  });

  router.post('/account/freeze', validateOrigin, authenticated, async (request, response) => {
    const password = request.body?.currentPassword;
    if (!validPassword(password)) {
      jsonError(response, 400, 'INVALID_PASSWORD', 'Enter your current password.');
      return;
    }
    const { userId, sessionId } = response.locals;
    if (!reserveCredentialCheck(database, userId)) {
      jsonError(response, 429, 'FREEZE_VERIFICATION_LIMITED', 'Too many verification attempts. Try again later.');
      return;
    }
    const previous = database.prepare('SELECT password_hash AS hash FROM users WHERE id = ?').get(userId) as { hash: string | null };
    if (!previous.hash || !await verify(previous.hash, password)) {
      jsonError(response, 403, 'PASSWORD_VERIFICATION_FAILED', 'The current password is incorrect.');
      return;
    }

    const now = nowIso();
    const frozenUntil = new Date(Date.parse(now) + FREEZE_MS).toISOString();
    database.exec('BEGIN IMMEDIATE');
    try {
      if (!sessionStillAuthorized(database, userId, sessionId, previous.hash, now)) {
        database.exec('ROLLBACK');
        jsonError(response, 401, 'AUTHENTICATION_REQUIRED', 'Your session ended. Sign in and try again.');
        return;
      }
      database.prepare('UPDATE users SET frozen_until = ?, updated_at = ? WHERE id = ?').run(frozenUntil, now, userId);
      database.prepare('DELETE FROM auth_challenges WHERE user_id = ?').run(userId);
      revokeOtherSessions(database, userId, '');
      database.prepare('DELETE FROM password_reset_tokens WHERE user_id = ?').run(userId);
      database.prepare('DELETE FROM known_login_browsers WHERE user_id = ?').run(userId);
      database.prepare(`INSERT INTO guest_link_activity (link_id, event, occurred_at)
        SELECT id, 'revoked', ? FROM guest_links WHERE owner_id = ? AND revoked_at IS NULL AND expires_at > ?`)
        .run(now, userId, now);
      database.prepare('DELETE FROM guest_sessions WHERE link_id IN (SELECT id FROM guest_links WHERE owner_id = ?)').run(userId);
      database.prepare('UPDATE guest_links SET revoked_at = ? WHERE owner_id = ? AND revoked_at IS NULL AND expires_at > ?')
        .run(now, userId, now);
      database.prepare('DELETE FROM credential_verification_attempts WHERE user_id = ?').run(userId);
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    clearSessionCookie(request, response);
    response.json({ frozenUntil });
  });

  router.get('/me', authenticated, (_request, response) => {
    const user = database.prepare(`SELECT id, voux_open(normalized_email, email_envelope, 'email:' || id) AS email,
    voux_open(display_name, display_name_envelope, 'name:' || id) AS displayName,
      created_at AS createdAt FROM users WHERE id = ?`).get(response.locals.userId) as SafeUser;
    response.json({ user });
  });

  router.get('/session-status', passiveOwner, (_request, response) => {
    response.status(204).end();
  });

  router.get('/sessions', passiveOwner, (_request, response) => {
    const { userId, sessionId } = response.locals;
    const sessions = database.prepare(`SELECT id, user_agent AS userAgent, source_network AS sourceNetwork, country_code AS countryCode, network_type AS networkType,
      COALESCE(last_seen_at, created_at) AS lastSeenAt, expires_at AS expiresAt, id = ? AS current
      FROM sessions WHERE user_id = ? AND ${activeSession} ORDER BY current DESC, lastSeenAt DESC`)
      .all(sessionId, userId, nowIso(), idleCutoff(), nowIso());
    const policy = database.prepare('SELECT single_device FROM users WHERE id = ?').get(userId);
    response.json({ sessions: sessions.map((session) => ({ ...session, current: Boolean(session.current) })),
      singleDevice: policy?.single_device === 1 });
  });

  router.post('/sessions/policy', validateOrigin, authenticated, recentAuth, (request, response) => {
    const enabled = request.body?.singleDevice;
    if (typeof enabled !== 'boolean') {
      jsonError(response, 400, 'INVALID_POLICY', 'Choose whether to enable single-device mode.');
      return;
    }
    const { userId, sessionId } = response.locals;
    database.exec('BEGIN IMMEDIATE');
    try {
      database.prepare('UPDATE users SET single_device = ? WHERE id = ?').run(Number(enabled), userId);
      if (enabled) revokeOtherSessions(database, userId, sessionId);
      database.exec('COMMIT');
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    response.status(204).end();
  });

  router.post('/sessions/revoke', validateOrigin, authenticated, recentAuth, ownsSession, (request, response) => {
    const id = request.body?.id;
    if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)) {
      jsonError(response, 400, 'INVALID_SESSION', 'Choose a valid session.');
      return;
    }
    const result = database.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL')
      .run(nowIso(), id, response.locals.userId);
    if (!result.changes) {
      jsonError(response, 404, 'SESSION_NOT_FOUND', 'Session is unavailable.');
      return;
    }
    if (id === response.locals.sessionId) clearSessionCookie(request, response);
    response.status(204).end();
  });

  router.post('/logout-all', validateOrigin, authenticated, recentAuth, (request, response) => {
    database.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL')
      .run(nowIso(), response.locals.userId);
    clearSessionCookie(request, response);
    response.status(204).end();
  });

  router.post('/logout', validateOrigin, (request, response) => {
    revokePresentedSession(database, request, nowIso());
    clearSessionCookie(request, response);
    response.status(204).end();
  });

  return router;
}
