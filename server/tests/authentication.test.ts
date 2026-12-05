import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { totpCode } from '../src/auth/challenges.ts';
import { createNetworkIntelligence } from '../src/auth/network-intelligence.ts';
import { networkPrefix } from '../src/routes/security-events.ts';
import { createApp } from '../src/app.ts';
import { initializeDatabase } from '../src/database/database.ts';
import { durableDatabase } from '../src/database/runtime-database.ts';
import type { Change } from '../src/database/mongo-snapshot.ts';

const ORIGIN = 'http://127.0.0.1:5173';
const TEST_PASSWORD = 'Vx4!';
type Harness = { baseUrl: string; database: DatabaseSync; close: () => Promise<void> };

async function createHarness(databasePath = ':memory:', persist?: (changes: Change[]) => void): Promise<Harness> {
  const database = initializeDatabase(databasePath);
  const server = createApp(persist ? durableDatabase(database, persist) : database).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    database,
    close: async () => {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      database.close();
    },
  };
}

async function post(baseUrl: string, path: string, body?: unknown, cookie?: string, origin = ORIGIN): Promise<Response> {
  const headers = new Headers({ origin });
  if (body !== undefined) headers.set('content-type', 'application/json');
  if (cookie) headers.set('cookie', cookie);
  const payload = path === 'login' && body && typeof body === 'object' && 'displayName' in body
    ? Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'displayName'))
    : body;
  return fetch(`${baseUrl}/api/auth/${path}`, {
    method: 'POST',
    headers,
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
}

function cookieFrom(response: Response): string {
  const header = response.headers.getSetCookie().find((value) => value.startsWith('voux_session='));
  assert.ok(header, 'session cookie should be set');
  return header.split(';', 1)[0];
}

function cookieToken(cookie: string): string {
  return cookie.slice('voux_session='.length);
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

const account = { displayName: 'Voux Test Owner', email: 'Owner@Example.Test', password: TEST_PASSWORD };

test('registration, login, session rotation/expiry/revocation, rate limiting, and persistent migration', async () => {
  const testDirectory = mkdtempSync(join(tmpdir(), 'voux-auth-test-'));
  const databasePath = join(testDirectory, 'auth.sqlite');
  const harness = await createHarness(databasePath);
  try {
    const invalidOrigin = await post(harness.baseUrl, 'register', account, undefined, 'https://untrusted.invalid');
    assert.equal(invalidOrigin.status, 403);

    const missingBody = await post(harness.baseUrl, 'register');
    assert.equal(missingBody.status, 400);
    const invalidEmail = await post(harness.baseUrl, 'register', { ...account, email: 'not-an-email' });
    assert.equal(invalidEmail.status, 400);
    const shortPassword = await post(harness.baseUrl, 'register', { ...account, password: 'abc' });
    assert.equal(shortPassword.status, 400);

    const registered = await post(harness.baseUrl, 'register', account);
    assert.equal(registered.status, 201);
    const registrationBody = await registered.json();
    assert.equal(registrationBody.user.email, 'owner@example.test');
    assert.equal(JSON.stringify(registrationBody).includes('password'), false);
    assert.equal(registered.headers.has('set-cookie'), false, 'registration does not issue an unauthenticated session');

    const duplicate = await post(harness.baseUrl, 'register', { ...account, email: 'owner@example.test' });
    assert.equal(duplicate.status, 409);

    const incorrect = await post(harness.baseUrl, 'login', { email: account.email, password: `${TEST_PASSWORD} wrong` });
    const incorrectBody = await incorrect.json();
    assert.equal(incorrect.status, 401);
    assert.equal(incorrectBody.error.code, 'SIGN_IN_FAILED');
    const unknown = await post(harness.baseUrl, 'login', { email: 'unknown@example.test', password: TEST_PASSWORD });
    assert.equal(unknown.status, 401);
    assert.deepEqual(await unknown.json(), incorrectBody, 'unknown and incorrect credentials have identical errors');

    const loggedIn = await post(harness.baseUrl, 'login', { email: account.email.toLowerCase(), password: TEST_PASSWORD });
    assert.equal(loggedIn.status, 200);
    assert.equal(loggedIn.headers.get('cache-control'), 'no-store');
    const cookieHeader = loggedIn.headers.getSetCookie().find((value) => value.startsWith('voux_session='));
    assert.ok(cookieHeader);
    assert.match(cookieHeader, /; HttpOnly(?:;|$)/);
    assert.match(cookieHeader, /; SameSite=Strict(?:;|$)/);
    assert.match(cookieHeader, /; Path=\//);
    assert.doesNotMatch(cookieHeader, /; Secure(?:;|$)/, 'plain HTTP loopback must not claim transport security');
    const firstCookie = cookieFrom(loggedIn);
    const firstToken = cookieToken(firstCookie);
    const storedSession = harness.database.prepare('SELECT token_hash, revoked_at FROM sessions').get() as { token_hash: string; revoked_at: string | null };
    assert.equal(storedSession.token_hash, sha256(firstToken));
    assert.notEqual(storedSession.token_hash, firstToken);

    const me = await fetch(`${harness.baseUrl}/api/auth/me`, { headers: { cookie: firstCookie } });
    assert.equal(me.status, 200);
    assert.equal((await me.json()).user.email, 'owner@example.test');

    const rotated = await post(harness.baseUrl, 'login', { email: account.email, password: TEST_PASSWORD }, firstCookie);
    assert.equal(rotated.status, 200);
    const secondCookie = cookieFrom(rotated);
    assert.notEqual(cookieToken(secondCookie), firstToken);
    assert.ok((harness.database.prepare('SELECT revoked_at FROM sessions WHERE token_hash = ?').get(sha256(firstToken)) as { revoked_at: string | null }).revoked_at);
    assert.equal((await fetch(`${harness.baseUrl}/api/auth/me`, { headers: { cookie: firstCookie } })).status, 401);

    const secondTokenHash = sha256(cookieToken(secondCookie));
    harness.database.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?')
      .run(new Date(Date.now() - 1000).toISOString(), secondTokenHash);
    assert.equal((await fetch(`${harness.baseUrl}/api/auth/me`, { headers: { cookie: secondCookie } })).status, 401);

    const renewed = await post(harness.baseUrl, 'login', { email: account.email, password: TEST_PASSWORD });
    const renewedCookie = cookieFrom(renewed);
    const logout = await post(harness.baseUrl, 'logout', {}, renewedCookie);
    assert.equal(logout.status, 204);
    const clearCookie = logout.headers.getSetCookie().find((value) => value.startsWith('voux_session='));
    assert.ok(clearCookie);
    assert.match(clearCookie, /Max-Age=0/);
    assert.equal((await fetch(`${harness.baseUrl}/api/auth/me`, { headers: { cookie: renewedCookie } })).status, 401);
    assert.ok((harness.database.prepare('SELECT revoked_at FROM sessions WHERE token_hash = ?').get(sha256(cookieToken(renewedCookie))) as { revoked_at: string | null }).revoked_at);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      const failed = await post(harness.baseUrl, 'login', { email: 'locked@example.test', password: TEST_PASSWORD });
      assert.equal(failed.status, 401);
    }
    const blocked = await post(harness.baseUrl, 'login', { email: 'locked@example.test', password: TEST_PASSWORD });
    assert.equal(blocked.status, 429);
    assert.equal((await blocked.json()).error.code, 'SIGN_IN_TEMPORARILY_BLOCKED');
  } finally {
    await harness.close();
  }

  try {
    const reopened = initializeDatabase(databasePath);
    assert.equal((reopened.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number }).count, 1);
    assert.equal((reopened.prepare("SELECT COUNT(*) AS count FROM schema_migrations WHERE name = '002_authentication.sql'").get() as { count: number }).count, 1);
    const stored = reopened.prepare('SELECT normalized_email, password_hash FROM users').get() as { normalized_email: string; password_hash: string };
    assert.equal(stored.normalized_email, 'owner@example.test');
    assert.match(stored.password_hash, /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    assert.notEqual(stored.password_hash, TEST_PASSWORD);
    assert.equal((reopened.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys, 1);
    reopened.close();
  } finally {
    rmSync(testDirectory, { recursive: true, force: true });
  }
});

test('owner sessions support idle expiry, scoped revocation, single-device policy and global logout', async () => {
  const { baseUrl, database, close } = await createHarness();
  const other = { ...account, email: 'other@example.test' };
  const login = async (user: typeof account) => cookieFrom(await post(baseUrl, 'login', user));
  const get = (path: string, cookie: string) => fetch(baseUrl + path, { headers: { cookie } });
  const authGet = (path: string, cookie: string) => get('/api/auth/' + path, cookie);
  try {
    assert.equal((await post(baseUrl, 'register', account)).status, 201);
    assert.equal((await post(baseUrl, 'register', other)).status, 201);
    const first = await login(account);
    const second = await login(account);
    const outsider = await login(other);
    const { sessions } = await (await authGet('sessions', first)).json();
    const { sessions: otherSessions } = await (await authGet('sessions', outsider)).json();
    assert.equal(sessions.length, 2);
    assert.equal(sessions[0].current, true);
    assert.equal(sessions[1].current, false);
    assert.equal(sessions[0].userAgent, 'node');
    assert.equal((await post(baseUrl, 'sessions/revoke', { id: otherSessions[0].id }, first)).status, 404);
    assert.equal((await post(baseUrl, 'sessions/revoke', { id: sessions[1].id }, first, 'https://other.example')).status, 403);
    assert.equal((await post(baseUrl, 'sessions/revoke', { id: sessions[1].id }, first)).status, 204);
    assert.equal((await authGet('me', second)).status, 401);

    const idle = await login(account);
    const idleHash = sha256(cookieToken(idle));
    const lastSeen = new Date(Date.now() - 29 * 60_000).toISOString();
    database.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(lastSeen, idleHash);
    assert.equal((await authGet('session-status', idle)).status, 204);
    assert.equal((await authGet('sessions', idle)).status, 200);
    assert.equal(database.prepare('SELECT last_seen_at FROM sessions WHERE token_hash = ?').get(idleHash)?.last_seen_at, lastSeen);
    assert.equal((await get('/api/guest-links', idle)).status, 200);
    assert.notEqual(database.prepare('SELECT last_seen_at FROM sessions WHERE token_hash = ?').get(idleHash)?.last_seen_at, lastSeen);
    database.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?')
      .run(new Date(Date.now() - 31 * 60_000).toISOString(), idleHash);
    assert.equal((await authGet('session-status', idle)).status, 401);
    assert.equal((await get('/api/guest-links', idle)).status, 401);

    const third = await login(account);
    assert.equal((await post(baseUrl, 'sessions/policy', { singleDevice: true }, first)).status, 204);
    assert.equal((await authGet('me', third)).status, 401);
    const replacement = await login(account);
    assert.equal((await authGet('me', first)).status, 401);
    assert.equal((await (await authGet('sessions', replacement)).json()).singleDevice, true);
    assert.equal((await post(baseUrl, 'sessions/policy', { singleDevice: false }, replacement)).status, 204);
    const concurrent = await login(account);
    const logoutAll = await post(baseUrl, 'logout-all', {}, replacement);
    assert.equal(logoutAll.status, 204);
    assert.match(logoutAll.headers.get('set-cookie') ?? '', /Max-Age=0/);
    assert.equal((await authGet('me', replacement)).status, 401);
    assert.equal((await authGet('me', concurrent)).status, 401);
    assert.equal((await authGet('me', outsider)).status, 200);
  } finally {
    await close();
  }
});

test('password recovery uses expiring single-use tokens and revokes sessions on success', async (context) => {
  const config = {
    RESEND_API_KEY: 'test-key',
    PASSWORD_RESET_FROM: 'VOUX ID <support@example.test>',
    PASSWORD_RESET_ORIGIN: ORIGIN,
  };
  for (const [key, value] of Object.entries(config)) {
    const previous = process.env[key];
    process.env[key] = value;
    context.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }

  const realFetch = globalThis.fetch;
  const emails: Array<{ from: string; to: string[]; text: string }> = [];
  context.mock.method(globalThis, 'fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (input !== 'https://api.resend.com/emails') return realFetch(input, init);
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-key');
    emails.push(JSON.parse(String(init?.body)));
    const rejected = emails.at(-1)?.to[0] === 'reject@example.test';
    return Promise.resolve(new Response(null, { status: rejected ? 422 : 200 }));
  });
  const { baseUrl, database, close } = await createHarness();
  const requestReset = (email: string, origin = ORIGIN) =>
    post(baseUrl, 'password-reset/request', { email }, undefined, origin);
  const confirm = (token: string) => post(baseUrl, 'password-reset/confirm', { token, password: 'A-new-local-password-472' });
  const tokenFromEmail = (index: number) => {
    const url = new URL(emails[index].text.match(/http[^\s]+/)![0]);
    assert.equal(url.origin, ORIGIN);
    assert.equal(url.pathname, '/reset-password');
    assert.equal(url.search, '');
    const token = new URLSearchParams(url.hash.slice(1)).get('token');
    assert.match(token ?? '', /^[A-Za-z0-9_-]{43}$/);
    return token!;
  };

  try {
    assert.equal((await post(baseUrl, 'register', account)).status, 201);
    const secondAccount = { ...account, email: 'reject@example.test' };
    assert.equal((await post(baseUrl, 'register', secondAccount)).status, 201);
    const login = async (user: typeof account) => cookieFrom(await post(baseUrl, 'login', user));
    const ownerSessions = [await login(account), await login(account)];
    assert.equal((await post(baseUrl, 'login', { ...account, password: 'wrong-password' })).status, 401);
    const otherSession = await login(secondAccount);
    assert.equal((await requestReset(account.email, 'https://other.example')).status, 403);
    const unknown = await requestReset('unknown@example.test');
    assert.equal(unknown.status, 202);
    assert.equal(emails.length, 0);
    const known = await requestReset(account.email);
    assert.equal(known.status, 202);
    assert.deepEqual(await known.json(), await unknown.json());
    assert.deepEqual(emails[0].to, ['owner@example.test']);
    assert.equal(emails[0].from, config.PASSWORD_RESET_FROM);

    const expired = tokenFromEmail(0);
    const row = database.prepare('SELECT token_hash, expires_at FROM password_reset_tokens').get();
    assert.equal(row?.token_hash, sha256(expired));
    const remaining = Date.parse(String(row?.expires_at)) - Date.now();
    assert.ok(remaining > 14 * 60_000 && remaining <= 15 * 60_000);
    database.prepare('UPDATE password_reset_tokens SET expires_at = ?').run(new Date(0).toISOString());
    assert.equal((await confirm(expired)).status, 400);

    assert.equal((await requestReset(account.email)).status, 202);
    assert.equal((await requestReset(account.email)).status, 202);
    assert.equal((await requestReset(account.email)).status, 202);
    assert.equal(emails.length, 3, 'additional mail is throttled without changing the response');
    const concurrent = await Promise.all([confirm(tokenFromEmail(1)), confirm(tokenFromEmail(2))]);
    assert.deepEqual(concurrent.map(({ status }) => status).sort(), [204, 400]);
    assert.equal((await confirm(tokenFromEmail(1))).status, 400);
    assert.equal((await confirm(tokenFromEmail(2))).status, 400);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM password_reset_tokens').get()?.count, 0);

    assert.equal((await requestReset(secondAccount.email)).status, 202);
    assert.equal((await confirm(tokenFromEmail(3))).status, 400, 'failed delivery invalidates the token');
    const events = database.prepare('SELECT event, COUNT(*) AS count FROM password_reset_events GROUP BY event').all();
    const counts = Object.fromEntries(events.map(({ event, count }) => [String(event), count]));
    assert.equal(counts.requested, 6);
    assert.equal(counts.issued, 4);
    assert.equal(counts.send_accepted, 3);
    assert.equal(counts.send_failed, 1);
    assert.equal(counts.throttled, 1);
    assert.equal(counts.reset_completed, 1);
    assert.equal(counts.invalid_token, 5);
    const me = (cookie: string) => fetch(baseUrl + '/api/auth/me', { headers: { cookie } });
    for (const cookie of ownerSessions) assert.equal((await me(cookie)).status, 401);
    assert.equal((await me(otherSession)).status, 200);
    assert.equal((await post(baseUrl, 'login', account)).status, 401);
    const signedIn = await login({ ...account, password: 'A-new-local-password-472' });
    const afterReset = await (await fetch(baseUrl + '/api/auth/security', { headers: { cookie: signedIn } })).json();
    assert.equal(afterReset.attempts.filter(({ succeeded }: { succeeded: boolean }) => !succeeded).length, 2);
  } finally {
    await close();
  }
});

test('account security uses scoped sign-in history and persists score snapshots around password changes', async () => {
  const { baseUrl, database, close } = await createHarness();
  const newPassword = 'A-different-strong-local-password';
  const other = { ...account, email: 'other@example.test' };
  const login = async (user: typeof account) => cookieFrom(await post(baseUrl, 'login', user));
  const security = (cookie?: string) => fetch(baseUrl + '/api/auth/security', { headers: cookie ? { cookie } : {} });
  const change = (cookie: string, currentPassword: string, password = newPassword) =>
    post(baseUrl, 'password/change', { currentPassword, newPassword: password }, cookie);

  try {
    assert.equal((await security()).status, 401);
    assert.equal((await post(baseUrl, 'register', account)).status, 201);
    assert.equal((await post(baseUrl, 'register', other)).status, 201);
    const first = await login(account);
    const otherCookie = await login(other);
    const baseline = await (await security(first)).json();
    assert.equal(baseline.score, 80);
    assert.equal(baseline.attempts.length, 1);
    assert.equal(baseline.attempts[0].succeeded, true);
    assert.deepEqual(baseline.history.map(({ score }: { score: number }) => score), [80]);

    const userId = String(database.prepare('SELECT id FROM users WHERE normalized_email = ?').get(account.email.toLowerCase())?.id);
    const yesterday = new Date(Date.now() - 86400_000).toISOString().slice(0, 10);
    database.prepare('INSERT INTO security_score_history VALUES (?, ?, ?)').run(userId, yesterday, 100);
    assert.equal((await post(baseUrl, 'login', { ...account, password: 'wrong-password' })).status, 401);
    const reduced = await (await security(first)).json();
    assert.equal(reduced.score, 60);
    assert.equal(reduced.attempts.length, 2);
    assert.equal(reduced.attempts[0].succeeded, false);
    assert.deepEqual(reduced.history.map(({ score }: { score: number }) => score), [100, 60]);
    assert.equal((await (await security(otherCookie)).json()).attempts.length, 1);

    assert.equal((await change(first, TEST_PASSWORD, 'short')).status, 400);
    assert.equal((await change(first, 'incorrect-current')).status, 403);
    for (let i = 0; i < 5; i++) assert.equal((await change(otherCookie, 'incorrect-current')).status, 403);
    assert.equal((await change(otherCookie, TEST_PASSWORD)).status, 429);
    const second = await login(account);
    database.prepare('INSERT INTO backup_recovery_codes VALUES (?, ?)').run(userId, sha256('existing-backup-code'));
    const tokenHash = sha256('an-outstanding-recovery-token');
    database.prepare('INSERT INTO password_reset_tokens VALUES (?, ?, ?)').run(tokenHash, userId, new Date(Date.now() + 60_000).toISOString());

    const results = await Promise.all([change(first, TEST_PASSWORD), change(second, TEST_PASSWORD)]);
    assert.deepEqual(results.map(({ status }) => status).sort(), [204, 401]);
    assert.match(results.find(({ status }) => status === 204)?.headers.get('set-cookie') ?? '', /Max-Age=0/);
    assert.equal((await security(first)).status, 401);
    assert.equal((await security(second)).status, 401);
    assert.equal((await security(otherCookie)).status, 200);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM password_reset_tokens WHERE user_id = ?').get(userId)?.count, 0);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM backup_recovery_codes WHERE user_id = ?').get(userId)?.count, 0);
    assert.equal((await post(baseUrl, 'login', account)).status, 401);
    const current = await login({ ...account, password: newPassword });
    assert.equal((await (await security(current)).json()).attempts.filter(({ succeeded }: { succeeded: boolean }) => !succeeded).length, 2);

    assert.equal((await post(baseUrl, 'sessions/policy', { singleDevice: true }, current)).status, 204);
    assert.equal((await (await security(current)).json()).score, 80);
  } finally {
    await close();
  }
});

test('sign-in alerts identify new browsers and suspicious activity and reach only the owner', async () => {
  assert.equal(networkPrefix('192.0.2.120'), '192.0.2.0/24');
  assert.equal(networkPrefix('::ffff:192.0.2.120'), '192.0.2.0/24');
  assert.equal(networkPrefix('2001:db8:1234:5678::a'), '2001:db8:1234:5678::/64');

  const { baseUrl, database, close } = await createHarness();
  const other = { ...account, email: 'other@example.test' };
  const alertsPath = baseUrl + '/api/auth/security/alerts';
  const list = async (cookie: string) => (await (await fetch(alertsPath, { headers: { cookie } })).json()).alerts as Array<{ kind: string }>;
  const login = (user: typeof account, browserCookie?: string) => fetch(baseUrl + '/api/auth/login', {
    method: 'POST',
    headers: {
      origin: ORIGIN, 'content-type': 'application/json', 'x-forwarded-for': '192.0.2.99',
      ...(browserCookie ? { cookie: browserCookie } : {}),
    },
    body: JSON.stringify({ email: user.email, password: user.password }),
  });
  const streamAbort = new AbortController();
  const streamTimeout = setTimeout(() => streamAbort.abort(), 20_000);
  try {
    assert.equal((await fetch(alertsPath)).status, 401);
    assert.equal((await fetch(alertsPath + '/stream')).status, 401);
    assert.equal((await post(baseUrl, 'register', account)).status, 201);
    assert.equal((await post(baseUrl, 'register', other)).status, 201);
    const first = await login(account);
    assert.equal(first.status, 200);
    const firstSession = cookieFrom(first);
    const firstBrowserHeader = first.headers.getSetCookie().find((value) => value.startsWith('voux_browser='));
    assert.ok(firstBrowserHeader);
    assert.match(firstBrowserHeader, /Path=\/api; HttpOnly; SameSite=Strict/);
    const firstBrowser = firstBrowserHeader.split(';', 1)[0];
    assert.equal((await login(account, firstBrowser)).status, 200);
    assert.deepEqual((await list(firstSession)).map(({ kind }) => kind), ['new_browser']);
    assert.equal((await fetch(alertsPath, { headers: { cookie: firstBrowser } })).status, 401, 'browser recognition grants no authentication');
    const attempts = (await (await fetch(baseUrl + '/api/auth/security', { headers: { cookie: firstSession } })).json()).attempts;
    assert.equal(attempts.length, 2);
    assert.ok(attempts.every(({ sourceNetwork }: { sourceNetwork: string }) => sourceNetwork === '127.0.0.0/24'));

    const readerResponse = await fetch(alertsPath + '/stream', {
      headers: { cookie: firstSession }, signal: streamAbort.signal,
    });
    assert.match(readerResponse.headers.get('content-type') ?? '', /^text\/event-stream/);
    const reader = readerResponse.body!.getReader();
    const decoder = new TextDecoder();
    let buffered = '';
    async function nextEvent() {
      for (;;) {
        const index = buffered.indexOf('\n\n');
        if (index >= 0) {
          const part = buffered.slice(0, index);
          buffered = buffered.slice(index + 2);
          if (part.startsWith('event:')) return part;
        } else {
          const read = await reader.read();
          assert.equal(read.done, false, 'stream closed before the next event');
          buffered += decoder.decode(read.value, { stream: true });
        }
      }
    }
    const initial = await nextEvent();
    assert.match(initial, /event: alerts/);
    assert.match(initial, /new_browser/);

    const outsider = cookieFrom(await login(other));
    assert.deepEqual((await list(outsider)).map(({ kind }) => kind), ['new_browser']);
    database.prepare('UPDATE authentication_attempts SET source_network = ? WHERE email_hash = ? AND succeeded = 1')
      .run('192.0.2.0/24', sha256(account.email.toLowerCase()));
    for (let count = 0; count < 3; count++) {
      assert.equal((await login({ ...account, password: 'wrong-password' })).status, 401);
    }
    const latest = await login(account);
    assert.equal(latest.status, 200);
    const notice = await nextEvent();
    assert.match(notice, /unfamiliar_network/);
    assert.match(notice, /login_after_failures/);
    assert.match(notice, /new_browser/);
    assert.deepEqual((await list(outsider)).map(({ kind }) => kind), ['new_browser']);

    for (let count = 0; count < 2; count++) {
      assert.equal((await login({ ...account, password: 'wrong-password' })).status, 401);
    }
    assert.equal((await login(account)).status, 429);
    assert.match(await nextEvent(), /login_blocked/);
    assert.equal((await login(account)).status, 429);
    assert.equal((await list(firstSession)).filter(({ kind }) => kind === 'login_blocked').length, 1);

    assert.equal((await post(baseUrl, 'logout', {}, firstSession)).status, 204);
    database.prepare('DELETE FROM authentication_attempts WHERE succeeded = 0').run();
    assert.equal((await login(account)).status, 200);
    assert.match(await nextEvent(), /event: session-ended/);
  } finally {
    clearTimeout(streamTimeout);
    streamAbort.abort();
    await close();
  }
});

test('account freeze requires the current password and revokes owner sessions and guest access for good', async () => {
  const { baseUrl, database, close } = await createHarness();
  const other = { ...account, email: 'other@example.test' };
  const login = async (user: typeof account) => cookieFrom(await post(baseUrl, 'login', user));
  const freeze = (cookie: string, currentPassword: string, origin = ORIGIN) =>
    post(baseUrl, 'account/freeze', { currentPassword }, cookie, origin);
  const me = (cookie: string) => fetch(baseUrl + '/api/auth/me', { headers: { cookie } });
  try {
    assert.equal((await post(baseUrl, 'register', account)).status, 201);
    assert.equal((await post(baseUrl, 'register', other)).status, 201);
    const first = await login(account);
    const second = await login(account);
    const outsider = await login(other);
    const ownerId = String((await (await me(first)).json()).user.id);
    assert.equal((await freeze(first, TEST_PASSWORD, 'https://other.example')).status, 403);
    assert.equal((await freeze(first, 'wrong-password')).status, 403);
    assert.equal((await me(first)).status, 200);
    const linkResponse = await fetch(baseUrl + '/api/guest-links', {
      method: 'POST', headers: { origin: ORIGIN, cookie: first, 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'Workspace share', expiresInHours: 24 }),
    });
    const link = await linkResponse.json();
    const linkUrl = baseUrl + '/api/guest/' + link.token;
    const claim = await fetch(linkUrl, { method: 'POST', headers: { origin: ORIGIN } });
    assert.equal(claim.status, 200);
    const guestCookie = claim.headers.get('set-cookie')!.split(';')[0];

    const result = await freeze(first, TEST_PASSWORD);
    assert.equal(result.status, 200);
    assert.match(result.headers.get('set-cookie') ?? '', /Max-Age=0/);
    const { frozenUntil } = await result.json();
    const delay = Date.parse(frozenUntil) - Date.now();
    assert.ok(delay <= 24 * 60 * 60_000 && delay > 23 * 60 * 60_000);
    assert.equal((await me(first)).status, 401);
    assert.equal((await me(second)).status, 401);
    assert.equal((await me(outsider)).status, 200);
    assert.equal((await fetch(linkUrl + '/session', { headers: { cookie: guestCookie } })).status, 404);
    assert.equal(database.prepare("SELECT COUNT(*) AS count FROM guest_link_activity WHERE link_id = ? AND event = 'revoked'").get(link.id)?.count, 1);
    const blocked = await post(baseUrl, 'login', account);
    assert.equal(blocked.status, 423);
    assert.equal((await blocked.json()).availableAt, frozenUntil);
    assert.equal((await post(baseUrl, 'login', { ...account, password: 'wrong-password' })).status, 401);

    database.prepare('UPDATE users SET frozen_until = ? WHERE id = ?').run(new Date(0).toISOString(), ownerId);
    assert.equal((await me(await login(account))).status, 200);
    assert.equal((await me(first)).status, 401);
    assert.equal((await fetch(linkUrl, { method: 'POST', headers: { origin: ORIGIN } })).status, 404);
  } finally {
    await close();
  }
});

test('reauthentication, login hours, backup recovery and deletion enforce account boundaries and audit changes', async () => {
  const { baseUrl, database, close } = await createHarness();
  const other = { ...account, email: 'other@example.test' };
  const newPassword = 'recovered-test-password-9842';
  const get = (path: string, cookie?: string) => fetch(baseUrl + '/api/auth/' + path, { headers: cookie ? { cookie } : {} });
  const send = (path: string, body: Record<string, unknown>, cookie?: string) => post(baseUrl, path, body, cookie);
  const login = async (user: typeof account) => cookieFrom(await send('login', user));
  try {
    assert.equal((await send('register', account)).status, 201);
    assert.equal((await send('register', other)).status, 201);
    const first = await login(account);
    const second = await login(account);
    const outsider = await login(other);
    const localUser = await (await get('me', first)).json();
    const userId = localUser.user.id as string;
    database.prepare('UPDATE sessions SET reauthenticated_at = ? WHERE user_id = ?').run(new Date(0).toISOString(), userId);

    const denied = await send('recovery-codes', {}, first);
    assert.equal(denied.status, 403);
    assert.equal((await denied.json()).error.code, 'REAUTHENTICATION_REQUIRED');
    assert.equal((await send('reauthenticate', { currentPassword: 'wrong-password' }, first)).status, 403);
    assert.equal((await send('reauthenticate', { currentPassword: TEST_PASSWORD }, first)).status, 204);
    assert.equal((await send('recovery-codes', {}, second)).status, 403, 'freshness applies only to the verified session');

    const hour = new Date().getUTCHours();
    assert.equal((await send('login-hours', { startHour: (hour + 1) % 24, endHour: (hour + 2) % 24 }, first)).status, 204);
    assert.equal((await send('login', account)).status, 403);
    assert.equal((await get('me', second)).status, 200, 'login hours only restrict new sign-ins');
    assert.equal((await send('login-hours', { startHour: hour, endHour: (hour + 1) % 24 }, first)).status, 204);
    assert.equal((await send('login', account)).status, 200);
    assert.equal((await send('login-hours', { startHour: null, endHour: null }, first)).status, 204);

    const generated = await send('recovery-codes', {}, first);
    assert.equal(generated.status, 200);
    const { codes } = await generated.json() as { codes: string[] };
    assert.equal(codes.length, 8);
    assert.equal(new Set(codes).size, 8);
    assert.ok(codes.every((code) => /^(?:[a-f0-9]{8}-){3}[a-f0-9]{8}$/.test(code)));
    assert.ok(database.prepare('SELECT 1 FROM backup_recovery_codes WHERE user_id = ? AND code_hash = ?')
      .get(userId, sha256(userId + ':' + codes[0].replaceAll('-', ''))));
    assert.deepEqual(await (await get('recovery-codes', first)).json(), { remaining: 8 });
    const redeem = (email: string) => send('password-reset/backup-code', { email, code: codes[0], password: newPassword });
    assert.equal((await redeem(other.email)).status, 400);
    const outcomes = await Promise.all([redeem(account.email), redeem(account.email)]);
    assert.deepEqual(outcomes.map(({ status }) => status).sort(), [204, 400]);
    assert.equal((await get('me', first)).status, 401);
    assert.equal((await get('me', second)).status, 401);
    const recovered = await login({ ...account, password: newPassword });
    assert.deepEqual(await (await get('recovery-codes', recovered)).json(), { remaining: 7 });

    assert.equal((await get('audit')).status, 401);
    const audit = await (await get('audit', recovered)).json();
    const labels = audit.events.map(({ event }: { event: string }) => event);
    for (const event of ['login_blocked_schedule', 'recovery_codes_generated', 'recovery_code_used', 'session_revoked', 'reauthentication_succeeded']) {
      assert.ok(labels.includes(event), event);
    }
    assert.equal((await (await get('audit', outsider)).json()).events.some(({ event }: { event: string }) =>
      event === 'recovery_code_used'), false);
    assert.throws(() => database.prepare("UPDATE account_audit_events SET event = 'edited' WHERE user_id = ?").run(userId), /cannot be updated/);
    const insertAudit = database.prepare('INSERT INTO account_audit_events (user_id, event, occurred_at) VALUES (?, ?, ?)');
    for (let i = 0; i < 26; i++) insertAudit.run(userId, 'test_event', new Date().toISOString());
    const page = await (await get('audit', recovered)).json();
    assert.equal(page.events.length, 25);
    assert.ok(page.nextBefore);
    const older = await (await get(`audit?before=${page.nextBefore}`, recovered)).json();
    assert.ok(older.events.every(({ id }: { id: number }) => id < page.nextBefore));

    const share = await fetch(baseUrl + '/api/guest-links', {
      method: 'POST', headers: { origin: ORIGIN, cookie: recovered, 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'Deletion test', expiresInHours: 1 }),
    });
    assert.equal(share.status, 201);
    const guestPath = baseUrl + '/api/guest/' + (await share.json()).token;
    assert.equal((await fetch(guestPath, { method: 'POST', headers: { origin: ORIGIN } })).status, 200);
    assert.equal((await send('account/delete', { confirmation: 'delete' }, recovered)).status, 400);
    const deleted = await send('account/delete', { confirmation: 'DELETE' }, recovered);
    assert.equal(deleted.status, 204);
    assert.match(deleted.headers.get('set-cookie') ?? '', /Max-Age=0/);
    assert.equal((await get('me', recovered)).status, 401);
    assert.equal((await fetch(guestPath, { method: 'POST', headers: { origin: ORIGIN } })).status, 404);
    assert.equal((await get('me', outsider)).status, 200);
    for (const table of ['sessions', 'backup_recovery_codes', 'account_audit_events']) {
      assert.equal(database.prepare(`SELECT 1 FROM ${table} WHERE user_id = ?`).get(userId), undefined);
    }
    assert.ok(database.prepare("SELECT 1 FROM account_audit_events WHERE user_id IS NULL AND event = 'account_deleted'").get());
    assert.equal((await send('register', account)).status, 201, 'deletion releases the email');
  } finally {
    await close();
  }
});

test('JWT sessions separate access from refresh, rotate atomically and revoke the family on reuse', async (context) => {
  context.mock.timers.enable({ apis: ['Date'] });
  const { baseUrl, database, close } = await createHarness();
  const readCookie = (response: Response, name: string) => {
    const header = response.headers.getSetCookie().find((value) => value.startsWith(name + '='));
    assert.ok(header);
    return header.split(';', 1)[0];
  };
  const me = (cookie?: string) => fetch(baseUrl + '/api/auth/me', { headers: cookie ? { cookie } : {} });
  const renew = (cookie: string, origin = ORIGIN) => post(baseUrl, 'refresh', {}, cookie, origin);
  try {
    assert.equal((await post(baseUrl, 'register', account)).status, 201);
    const first = await post(baseUrl, 'login', account);
    assert.equal(first.status, 200);
    const access = readCookie(first, 'voux_session');
    const refresh = readCookie(first, 'voux_refresh');
    assert.match(first.headers.getSetCookie().find((value) => value.startsWith('voux_session='))!, /Max-Age=300/);
    assert.match(first.headers.getSetCookie().find((value) => value.startsWith('voux_refresh='))!, /Path=\/api\/auth; HttpOnly; SameSite=Strict/);
    const claims = (cookie: string) => JSON.parse(Buffer.from(cookie.split('.')[1], 'base64url').toString());
    assert.equal(claims(access).aud, 'voux-id-access');
    assert.equal(claims(refresh).aud, 'voux-id-refresh');
    assert.equal(claims(access).exp - claims(access).iat, 300);
    assert.equal(claims(refresh).exp - claims(refresh).iat, 7 * 24 * 3600);
    assert.ok(database.prepare("SELECT 1 FROM refresh_tokens WHERE token_hash = ? AND used_at IS NULL")
      .get(sha256(refresh.slice('voux_refresh='.length))));
    assert.equal((await me(refresh.replace('voux_refresh=', 'voux_session='))).status, 401);
    assert.equal((await renew(access.replace('voux_session=', 'voux_refresh='))).status, 401);
    const parts = access.split('.');
    parts[2] = (parts[2][0] === 'a' ? 'b' : 'a') + parts[2].slice(1);
    assert.equal((await me(parts.join('.'))).status, 401);
    assert.equal((await renew(refresh, 'https://other.example')).status, 403);

    const results = await Promise.all([renew(refresh), renew(refresh)]);
    assert.deepEqual(results.map(({ status }) => status).sort(), [204, 409]);
    const rotated = results.find(({ status }) => status === 204)!;
    const rotatedRefresh = readCookie(rotated, 'voux_refresh');
    assert.notEqual(rotatedRefresh, refresh);
    assert.equal(claims(rotatedRefresh).exp, claims(refresh).exp);
    assert.equal(claims(rotatedRefresh).sid, claims(refresh).sid);
    assert.equal(results.find(({ status }) => status === 409)!.headers.has('set-cookie'), false);

    context.mock.timers.tick(5 * 60_000 + 1000);
    assert.equal((await me(access)).status, 401, 'the access JWT expires independently');
    const newest = await renew(rotatedRefresh);
    assert.equal(newest.status, 204);
    const newestAccess = readCookie(newest, 'voux_session');
    const newestRefresh = readCookie(newest, 'voux_refresh');
    assert.equal((await me(newestAccess)).status, 200);
    const replay = await renew(refresh);
    assert.equal(replay.status, 401);
    assert.equal((await replay.json()).error.code, 'REFRESH_REUSED');
    assert.equal((await renew(newestRefresh)).status, 401);
    assert.equal((await me(newestAccess)).status, 401);
    assert.ok(database.prepare("SELECT 1 FROM account_audit_events WHERE event = 'refresh_reuse_detected'").get());

    const second = await post(baseUrl, 'login', account);
    const secondRefresh = readCookie(second, 'voux_refresh');
    context.mock.timers.tick(30 * 60_000 + 1000);
    assert.equal((await renew(secondRefresh)).status, 401, 'refresh cannot revive an idle session');
    const third = await post(baseUrl, 'login', account);
    assert.equal((await post(baseUrl, 'logout', {}, readCookie(third, 'voux_refresh'))).status, 204);
    assert.equal((await me(readCookie(third, 'voux_session'))).status, 401);
  } finally {
    await close();
  }
});

test('transactional email, magic links, verified email changes and both MFA methods enforce their boundaries', async (context) => {
  const config = {
    RESEND_API_KEY: 'test-email-key',
    TRANSACTIONAL_EMAIL_FROM: 'VOUX ID <support@example.test>',
    TRANSACTIONAL_EMAIL_ORIGIN: ORIGIN,
    MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64url'),
  };
  for (const [key, value] of Object.entries(config)) {
    const previous = process.env[key];
    process.env[key] = value;
    context.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }

  context.mock.timers.enable({ apis: ['Date'] });
  const realFetch = globalThis.fetch;
  const sent: { subject: string; to: string[]; text: string }[] = [];
  context.mock.method(globalThis, 'fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (input !== 'https://api.resend.com/emails') return realFetch(input, init);
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer test-email-key');
    sent.push(JSON.parse(String(init?.body)));
    return Promise.resolve(new Response(null, { status: 200 }));
  });

  const { baseUrl, database, close } = await createHarness();
  const request = (path: string, body: Record<string, unknown>, cookie?: string) => post(baseUrl, path, body, cookie);
  const login = (email = account.email, password = account.password) => request('login', { email, password });
  const messages = (subject: string) => sent.filter((message) => message.subject === subject);
  const emailLink = (subject: string, path: string) => {
    const url = new URL(messages(subject).at(-1)!.text.match(/https?:\/\/[^\s]+/)![0]);
    assert.equal(url.pathname, path);
    assert.equal(url.origin, ORIGIN);
    assert.equal(url.search, '');
    return new URLSearchParams(url.hash.slice(1)).get('token');
  };
  const otp = (subject: string) => messages(subject).at(-1)!.text.match(/\b[0-9]{6}\b/)![0];
  const oldEmail = account.email.toLowerCase();
  const newEmail = 'changed@example.test';
  const mfaSetup = (cookie: string, method: string) => request('mfa/start', { method }, cookie);
  const mfaConfirm = (cookie: string, method: string, challenge: string, code: string) =>
    request('mfa/confirm', { method, challenge, code }, cookie);
  const browserProof = (response: Response) => response.headers.getSetCookie()
    .find((line) => line.startsWith('voux_mfa_browser='))?.split(';', 1)[0];
  const mfaLogin = (challenge: string, code: string, proof?: string) => request('login/verify', { challenge, code }, proof);
  const me = (cookie: string) => fetch(baseUrl + '/api/auth/me', { headers: { cookie } });

  try {
    assert.equal(totpCode(Buffer.from('12345678901234567890'), 1), '287082');
    assert.equal((await request('register', account)).status, 201);
    const unknown = await request('magic/request', { email: 'unknown@example.test' });
    assert.equal(unknown.status, 202);
    assert.equal(sent.length, 0);
    const unverified = await request('magic/request', { email: oldEmail });
    assert.deepEqual(await unverified.json(), await unknown.clone().json());
    assert.equal(sent.length, 0);
    assert.equal((await request('password-reset/request', { email: oldEmail })).status, 202);
    const resetToken = emailLink('Reset your VOUX ID password', '/reset-password');
    assert.equal((await request('password-reset/confirm', { token: resetToken, password: TEST_PASSWORD })).status, 204);
    const known = await request('magic/request', { email: oldEmail });
    assert.deepEqual(await known.json(), await unknown.json());
    const token = emailLink('Sign in to VOUX ID', '/email-sign-in');
    assert.equal((await request('email-change/verify', { token })).status, 400);
    assert.equal((await fetch(baseUrl + '/api/auth/magic/verify')).status, 404);
    const accepted = await request('magic/verify', { token });
    assert.equal(accepted.status, 200);
    const magicCookie = cookieFrom(accepted);
    assert.equal((await request('magic/verify', { token })).status, 400);
    assert.equal((await request('email-change/request', { email: newEmail }, magicCookie)).status, 403);
    assert.equal(messages('New VOUX ID sign-in').length, 1);

    const oldCookie = cookieFrom(await login());
    const change = await request('email-change/request', { email: newEmail }, oldCookie);
    assert.equal(change.status, 202);
    assert.deepEqual(messages('Verify your new VOUX ID email').at(-1)?.to, [newEmail]);
    const changeToken = emailLink('Verify your new VOUX ID email', '/verify-email-change');
    assert.equal((await me(oldCookie)).status, 200);
    assert.equal((await request('email-change/verify', { token: changeToken })).status, 200);
    assert.equal((await request('email-change/verify', { token: changeToken })).status, 400);
    assert.equal((await me(oldCookie)).status, 401);
    assert.equal((await me(magicCookie)).status, 401);
    assert.equal((await login()).status, 401);
    const session = cookieFrom(await login(newEmail));
    const history = await (await fetch(baseUrl + '/api/auth/security', { headers: { cookie: session } })).json();
    assert.equal(history.attempts.filter(({ succeeded }: { succeeded: boolean }) => succeeded).length, 3);

    const created = await fetch(baseUrl + '/api/guest-links', {
      method: 'POST',
      headers: { origin: ORIGIN, cookie: session, 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'Mail notification test', expiresInHours: 1 }),
    });
    const { token: guestToken } = await created.json();
    for (let i = 0; i < 2; i++) {
      assert.equal((await fetch(baseUrl + '/api/guest/' + guestToken, { method: 'POST', headers: { origin: ORIGIN } })).status, 200);
    }
    assert.equal(messages('Your VOUX ID guest link was opened').length, 1);
    assert.deepEqual(messages('Your VOUX ID guest link was opened')[0].to, [newEmail]);

    const setup = await (await mfaSetup(session, 'email')).json();
    const enrollmentCode = otp('Confirm your VOUX ID two-step verification');
    assert.equal((await mfaConfirm(session, 'email', setup.challenge, enrollmentCode)).status, 204);
    const magicCount = messages('Sign in to VOUX ID').length;
    assert.equal((await request('magic/request', { email: newEmail })).status, 202);
    assert.equal(messages('Sign in to VOUX ID').length, magicCount);
    const needsEmail = await login(newEmail);
    assert.equal(needsEmail.status, 202);
    assert.equal(needsEmail.headers.getSetCookie().some((line) => /^voux_(session|refresh)=/.test(line)), false);
    const emailProof = browserProof(needsEmail);
    assert.ok(emailProof);
    const pendingEmail = await needsEmail.json();
    assert.equal(pendingEmail.method, 'email');
    const code = otp('Your VOUX ID sign-in code');
    const wrong = code === '000000' ? '999999' : '000000';
    assert.equal((await mfaLogin(pendingEmail.challenge, wrong, emailProof)).status, 400);
    assert.equal((await mfaLogin(pendingEmail.challenge, code)).status, 400);
    const verified = await mfaLogin(pendingEmail.challenge, code, emailProof);
    assert.equal(verified.status, 200);
    assert.equal((await mfaLogin(pendingEmail.challenge, code, emailProof)).status, 400);
    const verifiedSession = cookieFrom(verified);
    assert.equal((await request('email-change/request', { email: oldEmail }, verifiedSession)).status, 409);
    const disablingEmail = await (await mfaSetup(verifiedSession, 'disable')).json();
    assert.equal((await mfaConfirm(verifiedSession, 'disable', disablingEmail.challenge,
      otp('Confirm your VOUX ID two-step verification'))).status, 204);

    const totp = await (await mfaSetup(verifiedSession, 'totp')).json();
    assert.match(totp.setupKey, /^[A-Z2-7]{32}$/);
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
    const bits = [...totp.setupKey].map((character) => alphabet.indexOf(character).toString(2).padStart(5, '0')).join('');
    const secret = Buffer.from(bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2)));
    const currentCode = () => totpCode(secret, Math.floor(Date.now() / 30_000));
    assert.equal((await mfaConfirm(verifiedSession, 'totp', totp.challenge, currentCode())).status, 204);
    const stored = database.prepare('SELECT mfa_secret AS secret FROM users WHERE normalized_email = ?').get(newEmail)?.secret;
    assert.equal(typeof stored, 'string');
    assert.notEqual(stored, totp.setupKey);
    assert.notEqual(stored, secret.toString('base64url'));

    context.mock.timers.tick(30_000);
    const needsTotp = await login(newEmail);
    assert.equal(needsTotp.status, 202);
    const pendingTotp = await needsTotp.json();
    assert.equal(pendingTotp.method, 'totp');
    assert.equal((await mfaLogin(pendingTotp.challenge, currentCode(), browserProof(needsTotp))).status, 200);
    const replayResponse = await login(newEmail);
    const replay = await replayResponse.json();
    assert.equal((await mfaLogin(replay.challenge, currentCode(), browserProof(replayResponse))).status, 400, 'the same TOTP step cannot be used by another challenge');

    for (let i = 0; i < 5; i++) assert.equal((await login(newEmail, 'wrong password')).status, 401);
    assert.equal((await login(newEmail)).status, 429);
    assert.equal((await login(newEmail)).status, 429);
    assert.equal(messages('VOUX ID sign-in has been temporarily blocked').length, 1);
    assert.deepEqual(messages('VOUX ID sign-in has been temporarily blocked')[0].to, [newEmail]);
  } finally {
    await close();
  }
});

test('hardening validates CAPTCHA, maps trusted IP ranges, binds sessions, and encrypts account data', async (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'voux-hardening-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const dataset = join(directory, 'network.json');
  writeFileSync(dataset, JSON.stringify([
    { cidr: '127.0.0.0/8', country: 'GB', type: 'direct' },
    { cidr: '127.0.0.1/32', country: 'IN', city: 'Test City', type: 'vpn' },
    { cidr: '2001:db8::/32', country: 'CA', type: 'proxy' },
  ]));
  const config = {
    TURNSTILE_SITE_KEY: 'fixture-site',
    TURNSTILE_SECRET_KEY: 'fixture-secret',
    TURNSTILE_HOSTNAME: '127.0.0.1',
    NETWORK_INTEL_PATH: dataset,
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 21).toString('base64url'),
    DEVICE_SESSION_BINDING: '1',
  };
  for (const [key, value] of Object.entries(config)) {
    const previous = process.env[key];
    process.env[key] = value;
    context.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  const lookup = createNetworkIntelligence();
  assert.deepEqual(lookup.lookup('::ffff:127.0.0.1'), { country: 'IN', city: 'Test City', type: 'vpn' });
  assert.equal(lookup.lookup('2001:db8:1::1')?.type, 'proxy');
  assert.equal(lookup.lookup('192.0.2.1'), null);

  const realFetch = globalThis.fetch;
  const verifications: string[] = [];
  context.mock.method(globalThis, 'fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    if (input !== 'https://challenges.cloudflare.com/turnstile/v0/siteverify') return realFetch(input, init);
    const body = JSON.parse(String(init?.body));
    assert.equal(body.secret, config.TURNSTILE_SECRET_KEY);
    verifications.push(body.response);
    return Promise.resolve(Response.json({
      success: true, hostname: body.response === 'incorrect_host' ? 'wrong.example' : '127.0.0.1',
      action: body.response.startsWith('registration') ? 'register' : 'login',
    }));
  });

  const { baseUrl, database, close } = await createHarness(join(directory, 'accounts.sqlite'));
  const send = (path: string, body: Record<string, unknown>, cookie?: string) => post(baseUrl, path, body, cookie);
  const me = (cookie: string, agent?: string) => fetch(baseUrl + '/api/auth/me', {
    headers: { cookie, ...(agent ? { 'user-agent': agent } : {}) },
  });
  function browser(response: Response) {
    return response.headers.getSetCookie().find((header) => header.startsWith('voux_browser='))!.split(';')[0];
  }

  try {
    assert.deepEqual(await (await fetch(baseUrl + '/api/auth/captcha')).json(), { siteKey: 'fixture-site', newPasswordMin: 4 });
    assert.equal((await send('register', account)).status, 403);
    assert.equal((await send('register', { ...account, captchaToken: 'incorrect_host' })).status, 403);
    assert.equal((await send('register', { ...account, captchaToken: 'login_wrong_action' })).status, 403);
    assert.equal((await send('register', { ...account, captchaToken: 'registration_first', role: 'owner' })).status, 400);
    assert.equal((await send('register', { ...account, captchaToken: 'registration_first' })).status, 201);
    assert.equal((await send('register', { ...account, captchaToken: 'registration_first' })).status, 403);
    assert.equal(verifications.filter((token) => token === 'registration_first').length, 1);
    assert.equal((await fetch(baseUrl + '/api/auth/me?userId=other')).status, 400);

    const stored = database.prepare('SELECT id, normalized_email, display_name, email_envelope FROM users').get()!;
    assert.match(String(stored.normalized_email), /^[a-f0-9]{64}$/);
    assert.notEqual(stored.display_name, account.displayName);
    assert.match(String(stored.email_envelope), /^v1\./);

    const first = await send('login', { ...account, displayName: undefined, captchaToken: 'login_first' });
    assert.equal(first.status, 200);
    const firstAccess = cookieFrom(first);
    const browserCookie = browser(first);
    const both = firstAccess + '; ' + browserCookie;
    const authorized = await me(both);
    assert.equal(authorized.status, 200);
    assert.equal((await authorized.json()).user.email, account.email.toLowerCase());
    assert.equal((await me(firstAccess)).status, 401);
    assert.equal((await me(both, 'Different browser agent')).status, 401);

    const record = database.prepare('SELECT device_fingerprint, country_code, network_type FROM sessions').get();
    assert.match(String(record?.device_fingerprint), /^[a-f0-9]{64}$/);
    assert.equal(record?.country_code, 'IN');
    assert.equal(record?.network_type, 'vpn');
    const history = await (await fetch(baseUrl + '/api/auth/security', { headers: { cookie: both } })).json();
    assert.equal(history.attempts[0].city, 'Test City');

    const question = 'invented_place';
    const answer = 'fictional-river-garden';
    assert.equal((await send('security-question', { question, answer }, both)).status, 204);
    assert.match(String(database.prepare('SELECT recovery_answer_hash AS hash FROM users').get()?.hash), /^\$argon2id\$/);
    const { codes } = await (await send('recovery-codes', {}, both)).json();
    const reset = { email: account.email, code: codes[0], password: 'a-safe-recovery-test-password' };
    assert.equal((await send('password-reset/backup-code', { ...reset, answer })).status, 400);
    assert.equal((await send('password-reset/backup-code', { ...reset, question, answer: 'wrong answer' })).status, 400);
    assert.equal((await send('password-reset/backup-code', { ...reset, question, answer })).status, 204);
    assert.equal((await me(both)).status, 401);

    const outsider = { ...account, email: 'other@example.test' };
    assert.equal((await send('register', { ...outsider, captchaToken: 'registration_second' })).status, 201);
    const own = await send('login', { email: account.email, password: reset.password, captchaToken: 'login_recovered' });
    const other = await send('login', { email: outsider.email, password: outsider.password, captchaToken: 'login_other' });
    const ownerCookies = cookieFrom(own) + '; ' + browser(own);
    const otherCookies = cookieFrom(other) + '; ' + browser(other);
    const otherSession = (await (await fetch(baseUrl + '/api/auth/sessions', { headers: { cookie: otherCookies } })).json()).sessions[0];
    assert.equal((await send('sessions/revoke', { id: otherSession.id }, ownerCookies)).status, 404);
    assert.equal((await me(otherCookies)).status, 200);
  } finally {
    await close();
  }

  process.env.BLOCKED_COUNTRIES = 'IN';
  context.after(() => { delete process.env.BLOCKED_COUNTRIES; });
  const blocked = await createHarness();
  try {
    assert.equal((await post(blocked.baseUrl, 'register', { ...account, captchaToken: 'registration_country' })).status, 201);
    const refused = await fetch(blocked.baseUrl + '/api/auth/login', {
      method: 'POST',
      headers: { origin: ORIGIN, 'content-type': 'application/json', 'x-forwarded-for': '2001:db8::1' },
      body: JSON.stringify({ email: account.email, password: account.password, captchaToken: 'login_country' }),
    });
    assert.equal(refused.status, 403);
    assert.equal((await refused.json()).error.code, 'COUNTRY_POLICY_BLOCK');
  } finally {
    await blocked.close();
  }
});

test('Google signup and linked Google, Facebook and SMS sign-in enforce browser proof', async (context) => {
  const settings = {
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 24).toString('base64url'),
    FACEBOOK_APP_ID: '12345678',
    FACEBOOK_APP_SECRET: 'test-facebook-secret',
    FACEBOOK_GRAPH_VERSION: 'v27.0',
    FACEBOOK_OAUTH_REDIRECT_URI: 'https://example.test/api/auth/social/facebook/callback',
    GOOGLE_OAUTH_CLIENT_ID: 'test-google-client',
    GOOGLE_OAUTH_CLIENT_SECRET: 'test-google-secret',
    GOOGLE_OAUTH_REDIRECT_URI: ORIGIN + '/api/auth/social/callback',
    TWILIO_ACCOUNT_SID: 'AC' + '1'.repeat(32),
    TWILIO_AUTH_TOKEN: 'test-twilio-token',
    TWILIO_VERIFY_SERVICE_SID: 'VA' + '2'.repeat(32),
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  context.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const phone = '+15550100123';
  const sid = 'VE' + '3'.repeat(32);
  const signingKey = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...signingKey.publicKey.export({ format: 'jwk' }), kid: 'test-key', alg: 'RS256', use: 'sig' };
  let googleClaims: Record<string, unknown> = { sub: 'mock-google-subject' };
  let exchangeCount = 0;
  let facebookAppId = settings.FACEBOOK_APP_ID;
  const fetchLocal = globalThis.fetch;
  context.mock.method(globalThis, 'fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === 'oauth2.googleapis.com') {
      exchangeCount++;
      const verifier = new URLSearchParams(String(init?.body)).get('code_verifier');
      assert.match(verifier ?? '', /^[A-Za-z0-9_-]{43}$/);
      const iat = Math.floor(Date.now() / 1000);
      const claims = {
        iss: 'https://accounts.google.com', aud: settings.GOOGLE_OAUTH_CLIENT_ID, iat, exp: iat + 600,
        nonce: createHash('sha256').update('google-nonce:' + verifier).digest('base64url'), ...googleClaims,
      };
      const encode = (data: object) => Buffer.from(JSON.stringify(data)).toString('base64url');
      const message = encode({ alg: 'RS256', kid: jwk.kid }) + '.' + encode(claims);
      const signature = sign('RSA-SHA256', Buffer.from(message), signingKey.privateKey).toString('base64url');
      return Promise.resolve(Response.json({ id_token: message + '.' + signature }));
    }
    if (url.href === 'https://www.googleapis.com/oauth2/v3/certs') {
      return Promise.resolve(Response.json({ keys: [jwk] }));
    }
    if (url.hostname === 'graph.facebook.com') {
      if (url.pathname.endsWith('/oauth/access_token')) {
        assert.equal(url.searchParams.get('redirect_uri'), settings.FACEBOOK_OAUTH_REDIRECT_URI);
        return Promise.resolve(Response.json({ access_token: 'mock-facebook-access' }));
      }
      assert.equal(url.pathname, '/v27.0/debug_token');
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer 12345678|test-facebook-secret');
      return Promise.resolve(Response.json({ data: {
        is_valid: true, app_id: facebookAppId, type: 'USER', user_id: '87654321',
      } }));
    }
    if (url.hostname === 'verify.twilio.com') {
      const fields = new URLSearchParams(String(init?.body));
      if (url.pathname.endsWith('/Verifications')) {
        assert.equal(fields.get('To'), phone);
        return Promise.resolve(Response.json({ sid, status: 'pending' }));
      }
      assert.equal(fields.get('VerificationSid'), sid);
      return Promise.resolve(Response.json({ to: phone, status: fields.get('Code') === '123456' ? 'approved' : 'pending' }));
    }
    return fetchLocal(input, init);
  });

  const commits: Change[][] = [];
  const harness = await createHarness(':memory:', (changes) => commits.push(changes));
  try {
    const send = (path: string, body: unknown, cookie?: string) => post(harness.baseUrl, path, body, cookie);
    assert.equal((await send('register', account)).status, 201);
    const owner = cookieFrom(await send('login', { email: account.email, password: TEST_PASSWORD }));
    assert.equal((await send('reauthenticate', { currentPassword: TEST_PASSWORD }, owner)).status, 204);

    async function socialFlow(path: string, cookie?: string) {
      const facebook = path.startsWith('social/facebook/');
      const resultSuffix = facebook ? '&provider=facebook' : '';
      const start = await send(path, {}, cookie);
      assert.equal(start.status, 200);
      const browser = start.headers.getSetCookie()[0].split(';')[0];
      const url = new URL((await start.json()).url);
      if (facebook) assert.equal(url.hostname, 'www.facebook.com');
      else assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
      const callbackPath = facebook ? '/api/auth/social/facebook/callback?' : '/api/auth/social/callback?';
      const callback = harness.baseUrl + callbackPath + new URLSearchParams({
        state: url.searchParams.get('state')!, code: 'mock-code',
      });
      const finish = (browserCookie?: string) => fetch(callback, {
        redirect: 'manual', headers: browserCookie ? { cookie: browserCookie } : {},
      });
      assert.equal((await finish()).headers.get('location'), '/social-result?status=failed' + resultSuffix);
      const result = await finish(browser);
      assert.equal((await finish(browser)).headers.get('location'), '/social-result?status=failed' + resultSuffix);
      return result;
    }

    googleClaims = { sub: 'conflict', email: account.email, email_verified: true };
    const conflict = await socialFlow('social/start');
    assert.equal(conflict.headers.get('location'), '/social-result?status=email-conflict');
    assert.ok(!conflict.headers.getSetCookie().some((cookie) => cookie.startsWith('voux_session=')));

    googleClaims = { sub: 'mock-google-subject' };
    assert.equal((await socialFlow('social/link', owner)).headers.get('location'), '/social-result?status=linked');
    const googleLogin = await socialFlow('social/start');
    assert.equal(googleLogin.headers.get('location'), '/');
    cookieFrom(googleLogin);
    assert.equal(exchangeCount, 3);

    const newEmail = 'new-google@example.test';
    googleClaims = { sub: 'new-google', email: newEmail, email_verified: false };
    assert.equal((await socialFlow('social/start')).headers.get('location'), '/social-result?status=unverified-email');
    googleClaims = { ...googleClaims, email_verified: true, aud: 'wrong-client' };
    assert.equal((await socialFlow('social/start')).headers.get('location'), '/social-result?status=failed');
    assert.equal(harness.database.prepare('SELECT COUNT(*) AS count FROM users').get()?.count, 1);
    assert.equal(harness.database.prepare("SELECT COUNT(*) AS count FROM social_identities WHERE provider = 'google'").get()?.count, 1);

    googleClaims = { sub: 'new-google', email: newEmail, email_verified: true };
    const concurrent = await Promise.all([socialFlow('social/start'), socialFlow('social/start')]);
    for (const result of concurrent) {
      assert.equal(result.headers.get('location'), '/');
      const profile = await fetch(harness.baseUrl + '/api/auth/me', { headers: { cookie: cookieFrom(result) } });
      assert.equal(profile.status, 200);
      assert.equal((await profile.json()).user.email, newEmail);
    }
    assert.equal(harness.database.prepare('SELECT COUNT(*) AS count FROM users').get()?.count, 2);
    const created = harness.database.prepare(`SELECT users.id, password_hash, email_verified FROM users
      JOIN social_identities ON social_identities.user_id = users.id
      WHERE provider = 'google' AND subject_hash = ?`).get(sha256('google:new-google'));
    assert.ok(created);
    const signupCommits = commits.filter((changes) => changes.some(({ table, inserted }) =>
      table === 'users' && inserted.some(({ row }) => row.id === created.id)));
    assert.equal(signupCommits.length, 1);
    assert.ok(signupCommits[0].some(({ table, inserted }) => table === 'social_identities' &&
      inserted.some(({ row }) => row.user_id === created.id)));
    assert.equal(created.password_hash, null);
    assert.equal(created.email_verified, 1);
    assert.equal((await send('login', { email: newEmail, password: TEST_PASSWORD })).status, 401);

    // A linked identity signs into its original account even if Google reports a different email.
    googleClaims = { sub: 'new-google', email: account.email, email_verified: true, iss: 'accounts.google.com' };
    const returning = await socialFlow('social/start');
    const profile = await fetch(harness.baseUrl + '/api/auth/me', { headers: { cookie: cookieFrom(returning) } });
    assert.equal((await profile.json()).user.id, created.id);

    harness.database.prepare('UPDATE users SET frozen_until = ? WHERE id = ?').run(new Date(Date.now() + 60_000).toISOString(), created.id);
    assert.equal((await socialFlow('social/start')).status, 423);
    harness.database.prepare("UPDATE users SET frozen_until = NULL, mfa_method = 'email' WHERE id = ?").run(created.id);
    assert.equal((await socialFlow('social/start')).headers.get('location'), '/social-result?status=failed');


    facebookAppId = '99999999';
    const invalidFacebook = await socialFlow('social/facebook/link', owner);
    assert.equal(invalidFacebook.headers.get('location'), '/social-result?status=failed&provider=facebook');
    facebookAppId = settings.FACEBOOK_APP_ID;
    const linkedFacebook = await socialFlow('social/facebook/link', owner);
    assert.equal(linkedFacebook.headers.get('location'), '/social-result?status=linked&provider=facebook');
    const facebookLogin = await socialFlow('social/facebook/start');
    assert.equal(facebookLogin.headers.get('location'), '/');
    cookieFrom(facebookLogin);

    async function phoneFlow(startPath: string, finishPath: string, ownerCookie?: string) {
      const start = await send(startPath, { phone }, ownerCookie);
      assert.equal(start.status, 202);
      const browser = start.headers.getSetCookie()[0].split(';')[0];
      const cookies = [ownerCookie, browser].filter(Boolean).join('; ');
      const { challenge } = await start.json();
      for (let attempt = 0; attempt < 20; attempt++) {
        if (harness.database.prepare('SELECT 1 FROM phone_verifications WHERE id_hash = ? AND provider_sid IS NOT NULL')
          .get(sha256(challenge))) break;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      const payload = { challenge, code: '123456' };
      assert.equal((await send(finishPath, payload, ownerCookie)).status, 400);
      assert.equal((await send(finishPath, { challenge, code: '111111' }, cookies)).status, 400);
      const result = await send(finishPath, payload, cookies);
      assert.equal((await send(finishPath, payload, cookies)).status, 400);
      return result;
    }

    assert.equal((await phoneFlow('phone/enroll', 'phone/confirm', owner)).status, 204);
    const smsLogin = await phoneFlow('phone/request', 'phone/verify');
    assert.equal(smsLogin.status, 200);
    cookieFrom(smsLogin);
  } finally {
    await harness.close();
  }
});

test('Microsoft, Apple and tenant-bound SSO validate identity before signup or linking', async (context) => {
  const issuer = 'https://login.microsoftonline.com';
  const tenant = '11111111-1111-1111-1111-111111111111';
  const personal = '9188040d-6c67-4c5b-b112-36a304b66dad';
  const appleIssuer = 'https://appleid.apple.com';
  const clientId = '22222222-2222-2222-2222-222222222222';
  const orgClientId = '33333333-3333-3333-3333-333333333333';
  const appleClientId = 'test.voux.web';
  const settings = {
    MICROSOFT_OAUTH_CLIENT_ID: clientId, MICROSOFT_OAUTH_CLIENT_SECRET: 'test-only',
    MICROSOFT_OAUTH_REDIRECT_URI: ORIGIN + '/api/auth/social/microsoft/callback',
    ORGANIZATION_OIDC_TENANT_ID: tenant, ORGANIZATION_OIDC_CLIENT_ID: orgClientId,
    ORGANIZATION_OIDC_CLIENT_SECRET: 'test-only',
    ORGANIZATION_OIDC_REDIRECT_URI: ORIGIN + '/api/auth/social/organization/callback',
    APPLE_OAUTH_CLIENT_ID: appleClientId, APPLE_OAUTH_CLIENT_SECRET: 'test-only',
    APPLE_OAUTH_REDIRECT_URI: 'https://voux.example.test/api/auth/social/apple/callback',
    RESEND_API_KEY: 'test-only',
    TRANSACTIONAL_EMAIL_FROM: 'VOUX <test@example.test>',
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  Object.assign(process.env, settings);
  context.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...keys.publicKey.export({ format: 'jwk' }), kid: 'test-rsa', alg: 'RS256', use: 'sig' };
  let keyIssuer = issuer + '/{tenantid}/v2.0';
  const nonceByCode = new Map<string, string>();
  let overrides: Record<string, unknown> = {};
  let mailboxCode = '';
  const fetchLocal = globalThis.fetch;
  context.mock.method(globalThis, 'fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.href === 'https://api.resend.com/emails') {
      const { subject, text } = JSON.parse(String(init?.body));
      if (subject === 'Verify your VOUX ID email') mailboxCode = text.match(/[A-Za-z0-9_-]{22}$/)?.[0] ?? '';
      return Promise.resolve(new Response(null, { status: 200 }));
    }
    if (url.href === issuer + '/common/discovery/v2.0/keys') {
      return Promise.resolve(Response.json({ keys: [{ ...jwk, issuer: keyIssuer }] }));
    }
    if (url.href === appleIssuer + '/auth/keys') return Promise.resolve(Response.json({ keys: [jwk] }));
    if (url.origin === issuer || url.href === appleIssuer + '/auth/token') {
      const fields = new URLSearchParams(String(init?.body));
      const cid = fields.get('client_id');
      const apple = cid === appleClientId;
      const org = cid === orgClientId;
      const tid = org ? tenant : personal;
      assert.equal(url.href, apple ? appleIssuer + '/auth/token' : issuer + '/' + (org ? tenant : 'common') + '/oauth2/v2.0/token');
      if (!apple) assert.match(fields.get('code_verifier') ?? '', /^[A-Za-z0-9_-]{43}$/);
      const now = Math.floor(Date.now() / 1000);
      const claims = {
        iss: apple ? appleIssuer : issuer + '/' + tid + '/v2.0', tid, ver: '2.0',
        aud: cid, iat: now, exp: now + 600, sub: 'provider-subject',
        nonce: nonceByCode.get(fields.get('code') ?? ''),
        email: account.email, email_verified: true, ...overrides,
      };
      const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
      const content = encode({ alg: 'RS256', kid: jwk.kid }) + '.' + encode(claims);
      return Promise.resolve(Response.json({
        id_token: content + '.' + sign('RSA-SHA256', Buffer.from(content), keys.privateKey).toString('base64url'),
      }));
    }
    return fetchLocal(input, init);
  });

  const commits: Change[][] = [];
  const harness = await createHarness(':memory:', (changes) => commits.push(changes));
  try {
    const send = (path: string, body: unknown, cookie?: string) => post(harness.baseUrl, path, body, cookie);
    const available = await (await fetch(harness.baseUrl + '/api/auth/external-methods')).json();
    for (const id of ['microsoft', 'apple', 'organization']) assert.equal(available[id], true);
    assert.equal(available.chatgpt, undefined);

    async function callback(provider: string, owner?: string): Promise<Response> {
      const start = await send('social/' + provider + (owner ? '/link' : '/start'), {}, owner);
      assert.equal(start.status, 200);
      const browser = start.headers.getSetCookie()[0].split(';')[0];
      const authorize = new URL((await start.json()).url);
      assert.equal(authorize.searchParams.get('response_type'), 'code');
      assert.equal(authorize.searchParams.get('response_mode'), 'query');
      if (provider !== 'apple') assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
      const code = randomBytes(16).toString('base64url');
      nonceByCode.set(code, authorize.searchParams.get('nonce') ?? '');
      const target = harness.baseUrl + '/api/auth/social/' + provider + '/callback?' + new URLSearchParams({
        code, state: authorize.searchParams.get('state') ?? '',
      });
      assert.match((await fetch(target, { redirect: 'manual' })).headers.get('location') ?? '', /status=failed/);
      const response = await fetch(target, { redirect: 'manual', headers: { cookie: browser } });
      assert.match((await fetch(target, { redirect: 'manual', headers: { cookie: browser } })).headers.get('location') ?? '', /status=failed/);
      return response;
    }

    async function beginSignup(provider: string, email: string) {
      const result = await callback(provider);
      assert.equal(result.headers.get('location'), '/social-result?status=verify-email&provider=' + provider);
      const browser = result.headers.getSetCookie().find((cookie) => cookie.startsWith('voux_social_signup='))?.split(';')[0];
      assert.ok(browser);
      const path = 'social/' + provider + '/signup/';
      assert.equal((await send(path + 'request', { email }, browser)).status, 202);
      assert.equal((await send(path + 'request', { email }, browser)).status, 400);
      assert.equal(mailboxCode.length, 22);
      return { browser, path, code: mailboxCode };
    }

    assert.equal((await send('register', account)).status, 201);
    const owner = cookieFrom(await send('login', { email: account.email, password: TEST_PASSWORD }));
    assert.equal((await send('reauthenticate', { currentPassword: TEST_PASSWORD }, owner)).status, 204);
    overrides = { sub: 'conflicting-subject' };
    const conflict = await beginSignup('microsoft', account.email);
    assert.equal((await send(conflict.path + 'confirm', { email: account.email, code: conflict.code }, conflict.browser)).status, 409);
    assert.equal(harness.database.prepare('SELECT COUNT(*) AS count FROM social_identities').get()?.count, 0);
    assert.match((await callback('microsoft', owner)).headers.get('location') ?? '', /status=linked/);

    overrides = {};
    const email = 'new-microsoft@example.test';
    const first = await beginSignup('microsoft', email);
    const second = await beginSignup('microsoft', email);
    assert.equal((await send(first.path + 'confirm', { email, code: first.code })).status, 400);
    assert.equal((await send(first.path + 'confirm', { email: account.email, code: first.code }, first.browser)).status, 400);
    assert.equal((await send(first.path + 'confirm', { email, code: second.code }, first.browser)).status, 400);
    assert.equal(harness.database.prepare('SELECT COUNT(*) AS count FROM users').get()?.count, 1);
    const signups = await Promise.all([first, second].map(({ path, code, browser }) => send(path + 'confirm', { email, code }, browser)));
    const userIds = await Promise.all(signups.map(async (response) => {
      assert.equal(response.status, 200);
      cookieFrom(response);
      return (await response.json()).user.id as string;
    }));
    assert.equal(userIds[0], userIds[1]);
    const write = commits.find((changes) => changes.some(({ table, inserted }) =>
      table === 'users' && inserted.some(({ row }) => row.id === userIds[0])));
    assert.ok(write?.some(({ table, inserted }) => table === 'social_identities' && inserted.some(({ row }) => row.user_id === userIds[0])));
    assert.equal(harness.database.prepare('SELECT password_hash FROM users WHERE id = ?').get(userIds[0])?.password_hash, null);
    const returning = await callback('microsoft');
    assert.equal(returning.headers.get('location'), '/');
    const profile = await fetch(harness.baseUrl + '/api/auth/me', { headers: { cookie: cookieFrom(returning) } });
    assert.equal((await profile.json()).user.id, userIds[0]);

    harness.database.prepare('UPDATE users SET frozen_until = ? WHERE id = ?').run(new Date(Date.now() + 60_000).toISOString(), userIds[0]);
    assert.equal((await callback('microsoft')).status, 423);
    harness.database.prepare("UPDATE users SET frozen_until = NULL, mfa_method = 'email' WHERE id = ?").run(userIds[0]);
    assert.match((await callback('microsoft')).headers.get('location') ?? '', /status=failed/);

    // A work/school identity may use Microsoft, but organization SSO pins a separate configured tenant and client.
    overrides = { tid: tenant, iss: issuer + '/' + tenant + '/v2.0' };
    assert.match((await callback('microsoft')).headers.get('location') ?? '', /status=verify-email/);
    assert.match((await callback('organization')).headers.get('location') ?? '', /status=verify-email/);
    const otherTenant = '44444444-4444-4444-4444-444444444444';
    overrides = { tid: otherTenant, iss: issuer + '/' + otherTenant + '/v2.0' };
    assert.match((await callback('organization')).headers.get('location') ?? '', /status=failed/);
    overrides = { tid: tenant, iss: issuer + '/' + otherTenant + '/v2.0' };
    assert.match((await callback('microsoft')).headers.get('location') ?? '', /status=failed/);
    overrides = {};
    keyIssuer = issuer + '/' + otherTenant + '/v2.0';
    assert.match((await callback('microsoft')).headers.get('location') ?? '', /status=failed/);
    keyIssuer = issuer + '/{tenantid}/v2.0';
    overrides = { nonce: 'wrong' };
    assert.match((await callback('microsoft')).headers.get('location') ?? '', /status=failed/);

    overrides = {};
    const appleEmail = 'new-apple@example.test';
    const apple = await beginSignup('apple', appleEmail);
    assert.equal((await send(apple.path + 'confirm', { email: appleEmail, code: apple.code }, apple.browser)).status, 200);
    assert.equal((await callback('apple')).headers.get('location'), '/');
  } finally {
    await harness.close();
  }
});
