import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.ts';
import { initializeDatabase } from '../src/database/database.ts';

const ORIGIN = 'http://127.0.0.1:5173';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

test('guest links are owner-authenticated, hash-only, view-only, one-time and revocable', async () => {
  const database = initializeDatabase(':memory:');
  const ownerId = randomUUID();
  const otherId = randomUUID();
  const session = randomBytes(32).toString('base64url');
  const otherSession = randomBytes(32).toString('base64url');
  const now = new Date().toISOString();
  for (const [id, email] of [[ownerId, 'owner@example.test'], [otherId, 'other@example.test']]) {
    database.prepare('INSERT INTO users (id, normalized_email, display_name, password_hash) VALUES (?, ?, ?, ?)')
      .run(id, email, id === ownerId ? 'Owner Name' : 'Other Name', '$argon2id$' + 'x'.repeat(45));
  }
  for (const [id, raw] of [[randomUUID(), session], [randomUUID(), otherSession]]) {
    const userId = raw === session ? ownerId : otherId;
    database.prepare('INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, reauthenticated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, userId, sha256(raw), now, new Date(Date.now() + 3600000).toISOString(), now);
  }
  const server = createApp(database).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  const base = `http://127.0.0.1:${address.port}`;
  const ownerCookie = `voux_session=${session}`;
  const otherCookie = `voux_session=${otherSession}`;
  const open = (guestUrl: string, cookie?: string, origin = ORIGIN) => fetch(guestUrl, {
    method: 'POST', headers: { origin, ...(cookie ? { cookie } : {}) },
  });
  const readShare = (guestUrl: string, cookie?: string) => fetch(guestUrl + '/session', {
    headers: cookie ? { cookie } : {},
  });
  const edit = (guestUrl: string, cookie?: string, note = 'Shared note', origin = ORIGIN) => fetch(guestUrl + '/note', {
    method: 'PUT',
    headers: { origin, 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ note }),
  });
  const guestCookie = (response: Response) => {
    const header = response.headers.get('set-cookie') ?? '';
    assert.match(header, /^voux_guest=/);
    assert.match(header, /; HttpOnly; SameSite=Strict;/);
    return header.split(';', 1)[0];
  };
  const setLock = (locked: boolean, cookie = ownerCookie) => fetch(base + '/api/auth/profile-lock', {
    method: 'POST',
    headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ locked }),
  });
  try {
    const unauthenticated = await fetch(`${base}/api/guest-links`);
    assert.equal(unauthenticated.status, 401);
    const deniedOrigin = await fetch(`${base}/api/guest-links`, { method: 'POST', headers: { origin: 'https://attacker.invalid', cookie: ownerCookie, 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Share', expiresInHours: 24 }) });
    assert.equal(deniedOrigin.status, 403);
    const invalid = await fetch(`${base}/api/guest-links`, { method: 'POST', headers: { origin: ORIGIN, cookie: ownerCookie, 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Share', expiresInHours: 169 }) });
    assert.equal(invalid.status, 400);
    const createLink = (body?: Record<string, unknown>) => fetch(`${base}/api/guest-links`, {
      method: 'POST',
      headers: { origin: ORIGIN, cookie: ownerCookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.equal((await createLink()).status, 400, 'missing JSON should return a validation error');
    const app = { label: 'Channel', expiresInHours: 24, appSlug: 'youtube', appTargetUrl: 'https://www.youtube.com/@channel' };
    assert.equal((await createLink({ ...app, accessMode: 'workspace_editor' })).status, 400);
    assert.equal((await createLink({ ...app, appTargetUrl: 'https://www.youtube.com:444/@channel' })).status, 400);
    const sharedApp = await createLink(app);
    assert.equal(sharedApp.status, 201);
    const appLink = await sharedApp.json() as { id: string; token: string };
    const appGuestUrl = `${base}/api/guest/${appLink.token}`;
    database.prepare("UPDATE guest_links SET access_mode='workspace_editor' WHERE id=?").run(appLink.id);
    const appOpened = await open(appGuestUrl);
    assert.equal(appOpened.status, 200);
    const appCookie = guestCookie(appOpened);
    const legacyApp = await appOpened.json() as { accessMode: string; appTargetUrl: string; profile: object };
    assert.equal(legacyApp.accessMode, 'view_only', 'old app links retain their public destination and stay view-only');
    assert.equal(legacyApp.appTargetUrl, app.appTargetUrl);
    assert.deepEqual(legacyApp.profile, {}, 'app shares do not disclose profile fields');
    assert.equal((await edit(appGuestUrl, appCookie)).status, 403);

    const created = await fetch(`${base}/api/guest-links`, { method: 'POST', headers: { origin: ORIGIN, cookie: ownerCookie, 'content-type': 'application/json' }, body: JSON.stringify({ label: 'One view', expiresInHours: 24, oneTime: true, accessMode: 'workspace_editor' }) });
    assert.equal(created.status, 201);
    const link = await created.json() as { id: string; token: string; url: string };
    assert.equal(link.url, `/share/${link.token}`);
    assert.equal((database.prepare('SELECT token_hash FROM guest_links WHERE id=?').get(link.id) as { token_hash: string }).token_hash, sha256(link.token));
    assert.notEqual((database.prepare('SELECT token_hash FROM guest_links WHERE id=?').get(link.id) as { token_hash: string }).token_hash, link.token);
    const guestUrl = `${base}/api/guest/${link.token}`;
    assert.equal((await edit(guestUrl)).status, 404, 'the link token does not authorize edits');
    assert.equal((await fetch(guestUrl + '/profile', { method: 'PUT', headers: { origin: ORIGIN } })).status, 404);
    assert.equal((await fetch(guestUrl, { method: 'HEAD' })).status, 405);
    assert.equal((await fetch(guestUrl)).status, 405);
    assert.equal((await open(guestUrl, undefined, 'https://attacker.invalid')).status, 403);
    const claims = await Promise.all([open(guestUrl), open(guestUrl)]);
    assert.deepEqual(claims.map(({ status }) => status).sort(), [200, 404]);
    const guest = claims.find(({ status }) => status === 200)!;
    const browserCookie = guestCookie(guest);
    assert.match(guest.headers.get('set-cookie') ?? '', new RegExp(`Path=/api/guest/${link.token};`));
    assert.ok(database.prepare('SELECT 1 FROM guest_sessions WHERE token_hash = ?')
      .get(sha256(browserCookie.slice('voux_guest='.length))));
    assert.equal(guest.status, 200);
    const guestBody = await guest.json() as { profile: Record<string, unknown>; accessMode: string; permissions: { viewOnly: boolean; workspaceEditor: boolean; personalSettingsLocked: boolean } };
    assert.deepEqual(guestBody.profile, { displayName: 'Owner Name' });
    assert.equal(guestBody.accessMode, 'workspace_editor');
    assert.equal(guestBody.permissions.personalSettingsLocked, true);
    assert.equal(guestBody.permissions.viewOnly, false);
    assert.equal(guestBody.permissions.workspaceEditor, true);
    assert.equal((await open(guestUrl, browserCookie)).status, 404, 'one-time link cannot be redeemed again');
    assert.equal((await readShare(guestUrl, browserCookie)).status, 200, 'the first browser can resume its session');
    assert.equal((await readShare(guestUrl)).status, 404);
    assert.equal((await edit(guestUrl, appCookie)).status, 404);
    assert.equal((await fetch(base + '/api/guest-links', { headers: { cookie: browserCookie } })).status, 401);
    assert.equal((await edit(guestUrl, ownerCookie)).status, 404);
    const forbiddenFields = { displayName: 'Changed', name: 'Changed', email: 'new@example.test', address: 'Change',
      password: 'change-password', images: [], files: [] };
    for (const path of ['/profile', '/note']) {
      const response = await fetch(guestUrl + path, {
        method: 'PUT',
        headers: { origin: ORIGIN, cookie: browserCookie, 'content-type': 'application/json' },
        body: JSON.stringify({ ...forbiddenFields, note: 'also valid' }),
      });
      assert.equal(response.status, path === '/profile' ? 403 : 400);
    }
    const otherRevoke = await fetch(`${base}/api/guest-links/${link.id}`, { method: 'DELETE', headers: { origin: ORIGIN, cookie: otherCookie } });
    assert.equal(otherRevoke.status, 404, 'another account cannot revoke the link');

    assert.equal((await edit(guestUrl, browserCookie, 'Untrusted edit', 'https://attacker.invalid')).status, 403);
    assert.equal((await setLock(true, otherCookie)).status, 204);
    assert.equal((await edit(guestUrl, browserCookie)).status, 200, 'another owner’s Profile Lock does not affect this link');
    assert.equal((await setLock(true)).status, 204);
    const locked = await (await readShare(guestUrl, browserCookie)).json();
    assert.equal(locked.accessMode, 'view_only');
    assert.equal((await edit(guestUrl, browserCookie)).status, 403, 'Profile Lock prevents an existing editor session from writing');
    assert.equal((await setLock(false)).status, 204);
    const noteUpdate = await edit(guestUrl, browserCookie);
    assert.equal(noteUpdate.status, 200);
    assert.deepEqual(await noteUpdate.json(), { guestNote: 'Shared note' });
    const readBack = await (await readShare(guestUrl, browserCookie)).json();
    assert.deepEqual(readBack.profile, { displayName: 'Owner Name' });
    assert.equal(readBack.guestNote, 'Shared note');
    const ownerLinks = await (await fetch(base + '/api/guest-links', { headers: { cookie: ownerCookie } })).json();
    assert.equal(ownerLinks.links.find(({ id }: { id: string }) => id === link.id).guestNote, 'Shared note');
    assert.ok(database.prepare("SELECT 1 FROM guest_link_activity WHERE link_id = ? AND event = 'note_updated'").get(link.id));
    const revokeUsedEditor = await fetch(`${base}/api/guest-links/${link.id}`, {
      method: 'DELETE',
      headers: { origin: ORIGIN, cookie: ownerCookie },
    });
    assert.equal(revokeUsedEditor.status, 204, 'owner can revoke a used editor link');
    assert.equal((await edit(guestUrl, browserCookie)).status, 404, 'revocation ends editing access');
    assert.equal((await readShare(guestUrl, browserCookie)).status, 404);

    assert.equal((await createLink({ label: 'No visible fields', expiresInHours: 24, showName: false })).status, 400);
    assert.equal((await createLink({ label: 'Date-only editor', expiresInHours: 24, showName: false,
      showMemberSince: true, accessMode: 'workspace_editor' })).status, 201);
    const restricted = await (await createLink({ label: 'Date only', expiresInHours: 24,
      browserRestricted: true, showName: false, showMemberSince: true })).json() as { id: string; token: string };
    const restrictedUrl = `${base}/api/guest/${restricted.token}`;
    const claim = await open(restrictedUrl);
    const restrictedCookie = guestCookie(claim);
    const restrictedShare = await claim.json();
    assert.deepEqual(Object.keys(restrictedShare.profile), ['memberSince']);
    assert.match(restrictedShare.profile.memberSince, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal((await open(restrictedUrl)).status, 404, 'a second browser cannot claim a restricted link');
    assert.equal((await open(restrictedUrl, restrictedCookie)).status, 200);
    assert.equal((await edit(restrictedUrl, restrictedCookie)).status, 403);
    const lastSeen = new Date(Date.now() - 14 * 60_000).toISOString();
    database.prepare('UPDATE guest_sessions SET last_seen_at = ? WHERE link_id = ?').run(lastSeen, restricted.id);
    assert.equal((await readShare(restrictedUrl, restrictedCookie)).status, 200);
    assert.equal(database.prepare('SELECT last_seen_at FROM guest_sessions WHERE link_id = ?').get(restricted.id)?.last_seen_at, lastSeen);
    const heartbeat = () => fetch(restrictedUrl + '/session', {
      method: 'POST', headers: { origin: ORIGIN, cookie: restrictedCookie },
    });
    assert.equal((await heartbeat()).status, 204);
    assert.notEqual(database.prepare('SELECT last_seen_at FROM guest_sessions WHERE link_id = ?').get(restricted.id)?.last_seen_at, lastSeen);
    database.prepare('UPDATE guest_sessions SET last_seen_at = ? WHERE link_id = ?')
      .run(new Date(Date.now() - 16 * 60_000).toISOString(), restricted.id);
    assert.equal((await readShare(restrictedUrl, restrictedCookie)).status, 404);
    assert.equal((await heartbeat()).status, 404);
    assert.equal((await open(restrictedUrl, restrictedCookie)).status, 404, 'idle expiry cannot reopen a restricted link');

    const reusable = await (await createLink({ label: 'Reusable', expiresInHours: 1 })).json() as { id: string; token: string };
    const reusableUrl = `${base}/api/guest/${reusable.token}`;
    const reusableCookie = guestCookie(await open(reusableUrl));
    database.prepare('UPDATE guest_sessions SET last_seen_at = ? WHERE link_id = ?')
      .run(new Date(Date.now() - 16 * 60_000).toISOString(), reusable.id);
    assert.equal((await edit(reusableUrl, reusableCookie)).status, 404);
    const renewed = guestCookie(await open(reusableUrl, reusableCookie));
    assert.notEqual(renewed, reusableCookie);
    assert.equal((await readShare(reusableUrl, renewed)).status, 200);
    database.prepare('UPDATE guest_links SET expires_at = ? WHERE id = ?').run(new Date(0).toISOString(), reusable.id);
    assert.equal((await readShare(reusableUrl, renewed)).status, 404, 'session cannot outlast the link');

    const second = await fetch(`${base}/api/guest-links`, { method: 'POST', headers: { origin: ORIGIN, cookie: ownerCookie, 'content-type': 'application/json' }, body: JSON.stringify({ label: 'Revocable', expiresInHours: 1 }) });
    const secondLink = await second.json() as { id: string; token: string };
    const revoked = await fetch(`${base}/api/guest-links/${secondLink.id}`, { method: 'DELETE', headers: { origin: ORIGIN, cookie: ownerCookie } });
    assert.equal(revoked.status, 204);
    assert.equal((await open(`${base}/api/guest/${secondLink.token}`)).status, 404);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    database.close();
  }
});
