import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { test } from 'node:test';
import { hash } from '@node-rs/argon2';
import { createApp } from '../src/app.ts';
import { initializeDatabase } from '../src/database/database.ts';
import { readCutoverSource } from '../src/database/mongo-cutover.ts';
import { initializeMongoDatabase } from '../src/database/mongo-runtime.ts';
import { memorySchema, restore, snapshot, snapshotDigest } from '../src/database/mongo-snapshot.ts';
import type { Change, Snapshot } from '../src/database/mongo-snapshot.ts';
import { connectStore, importSnapshot } from '../src/database/mongo-store.ts';
import { durableDatabase } from '../src/database/runtime-database.ts';
import type { RuntimeDatabase } from '../src/database/runtime-database.ts';

const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const secret = () => randomBytes(32).toString('base64url');
const account = { email: 'cutover@example.test', password: 'fixture password only' };
const origin = 'http://127.0.0.1:5173';

async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'voux-cutover-'));
  const path = join(directory, 'fixture.sqlite');
  const database = initializeDatabase(path);
  const owner = randomUUID();
  const session = secret();
  const expiredSession = secret();
  const share = secret();
  const expiredShare = secret();
  const linkId = randomUUID();
  const now = new Date().toISOString();
  const future = new Date(Date.now() + 3600_000).toISOString();
  const past = new Date(Date.now() - 1000).toISOString();
  try {
    database.prepare('INSERT INTO users (id, normalized_email, display_name, password_hash) VALUES (?, ?, ?, ?)')
      .run(owner, account.email, 'Synthetic Owner', await hash(account.password));
    const insertSession = database.prepare(`INSERT INTO sessions (id, user_id, token_hash, created_at, expires_at, reauthenticated_at)
      VALUES (?, ?, ?, ?, ?, ?)`);
    insertSession.run(randomUUID(), owner, sha(session), now, future, now);
    insertSession.run(randomUUID(), owner, sha(expiredSession), now, past, now);
    const insertLink = database.prepare(`INSERT INTO guest_links (id, owner_id, token_hash, label, expires_at, one_time, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    insertLink.run(linkId, owner, sha(share), 'Fixture share', future, 1, now);
    insertLink.run(randomUUID(), owner, sha(expiredShare), 'Expired fixture share', past, 0, now);
  } finally {
    database.close();
  }
  const before = sha(readFileSync(path));
  return {
    records: readCutoverSource(path), session, expiredSession, share, expiredShare, linkId, owner,
    close() {
      try { assert.equal(sha(readFileSync(path)), before, 'source file is unchanged'); }
      finally { rmSync(directory, { recursive: true, force: true }); }
    },
  };
}

async function withApi(database: RuntimeDatabase, callback: (base: string) => Promise<void>) {
  const server = createApp(database).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    await callback('http://127.0.0.1:' + (server.address() as AddressInfo).port + '/api');
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

async function exerciseRoutes(database: RuntimeDatabase, data: Awaited<ReturnType<typeof fixture>>) {
  let authCookie = '';
  await withApi(database, async (base) => {
    const request = (path: string, method = 'GET', cookie?: string, body?: unknown) =>
      fetch(base + path, {
        method, headers: {
          origin, ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        }, body: body === undefined ? undefined : JSON.stringify(body),
      });
    const existing = await request('/auth/me', 'GET', 'voux_session=' + data.session);
    assert.equal(existing.status, 200);
    assert.equal((await existing.json()).user.id, data.owner);
    assert.equal((await request('/auth/me', 'GET', 'voux_session=' + data.expiredSession)).status, 401);

    const guest = '/guest/' + data.share;
    assert.equal((await request('/guest/' + data.expiredShare, 'POST')).status, 404);
    const claims = await Promise.all([request(guest, 'POST'), request(guest, 'POST')]);
    assert.deepEqual(claims.map(({ status }) => status).sort(), [200, 404]);
    const claim = claims.find(({ status }) => status === 200)!;
    assert.deepEqual((await claim.json()).profile, { displayName: 'Synthetic Owner' });
    const guestCookie = claim.headers.getSetCookie()[0].split(';')[0];
    assert.equal((await request(guest + '/session', 'GET', guestCookie)).status, 200);
    assert.equal((await request('/guest-links/' + data.linkId, 'DELETE', 'voux_session=' + data.session)).status, 204);
    assert.equal((await request(guest + '/session', 'GET', guestCookie)).status, 404);

    const signedIn = await request('/auth/login', 'POST', undefined, account);
    assert.equal(signedIn.status, 200);
    const cookies = signedIn.headers.getSetCookie();
    authCookie = cookies.find((cookie) => cookie.startsWith('voux_session='))!.split(';')[0];
    const refresh = cookies.find((cookie) => cookie.startsWith('voux_refresh='))!.split(';')[0];
    assert.equal((await request('/auth/me', 'GET', authCookie)).status, 200);
    const rotations = await Promise.all([request('/auth/refresh', 'POST', refresh), request('/auth/refresh', 'POST', refresh)]);
    assert.deepEqual(rotations.map(({ status }) => status).sort(), [204, 409]);
    const refreshed = rotations.find(({ status }) => status === 204)!;
    authCookie = refreshed.headers.getSetCookie().find((cookie) => cookie.startsWith('voux_session='))!.split(';')[0];
    assert.equal((await request('/auth/logout', 'POST', authCookie)).status, 204);
    assert.equal((await request('/auth/me', 'GET', authCookie)).status, 401);
  });
  return authCookie;
}

function applyChanges(records: Snapshot, changes: Change[]) {
  for (const { table, deleted, changed, inserted } of changes) {
    const rows = new Map(records[table].map((row) => [row._id, row]));
    for (const id of deleted) assert.ok(rows.delete(id));
    for (const row of changed) {
      assert.ok(rows.has(row._id));
      rows.set(row._id, row);
    }
    for (const row of inserted) {
      assert.ok(!rows.has(row._id));
      rows.set(row._id, row);
    }
    records[table] = [...rows.values()];
  }
}

test('cutover fixture round-trips and durable adapter preserves migrated auth and guest behavior', async () => {
  const source = await fixture();
  const memory = memorySchema();
  try {
    const records = structuredClone(source.records);
    restore(memory, records);
    const adapter = durableDatabase(memory, (changes, digest) => {
      applyChanges(records, changes);
      assert.equal(snapshotDigest(records), digest);
    });
    await exerciseRoutes(adapter, source);
    assert.equal(snapshotDigest(records), snapshotDigest(snapshot(memory)));
    const restored = memorySchema();
    try {
      restore(restored, records);
      assert.equal(snapshotDigest(snapshot(restored)), snapshotDigest(records));
      assert.ok(restored.prepare('SELECT revoked_at FROM guest_links WHERE id = ?').get(source.linkId)?.revoked_at);
    } finally {
      restored.close();
    }
  } finally {
    memory.close();
    source.close();
  }
});

test('durable adapter rolls back and stops reads after a failed remote commit', () => {
  const memory = memorySchema();
  try {
    const adapter = durableDatabase(memory, () => { throw new Error('synthetic outage'); });
    adapter.exec('BEGIN IMMEDIATE');
    adapter.prepare('INSERT INTO app_metadata (key, value) VALUES (?, ?)').run('fixture', 'fixture');
    assert.throws(() => adapter.exec('COMMIT'), /synthetic outage/);
    assert.equal(memory.prepare('SELECT COUNT(*) AS total FROM app_metadata').get()?.total, 0);
    assert.throws(() => adapter.prepare('SELECT 1').get(), /persistence is unavailable/);
  } finally {
    memory.close();
  }
});

async function withStartup(callback: (base: string) => Promise<void>) {
  const portProbe = createServer().listen(0, '127.0.0.1');
  await once(portProbe, 'listening');
  const { port } = portProbe.address() as AddressInfo;
  await new Promise<void>((resolve, reject) => portProbe.close((error) => error ? reject(error) : resolve()));
  const child = spawn(process.execPath, ['server/src/index.ts'], {
    env: { ...process.env, DATABASE_BACKEND: 'mongodb', PORT: String(port), NODE_ENV: 'development', DATABASE_PATH: '/invalid-fixture-path/unused.sqlite' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.resume();
  child.stderr.resume();
  const exited = once(child, 'exit');
  try {
    const base = 'http://127.0.0.1:' + port + '/api';
    for (let attempt = 0; attempt < 120; attempt++) {
      if (child.exitCode !== null || child.signalCode !== null) throw new Error('MongoDB app startup exited.');
      const health = await fetch(base + '/health').catch(() => undefined);
      if (health?.ok) {
        await health.text();
        await callback(base);
        return;
      }
      await health?.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error('MongoDB app did not become ready.');
  } finally {
    child.kill('SIGTERM');
    await exited;
  }
}

const liveUri = process.env.MONGODB_TEST_URI?.trim();
test('live MongoDB cutover import, retry, auth, guest semantics and restart', {
  skip: !liveUri ? 'Requires MONGODB_TEST_URI for a disposable replica-set database' : false,
}, async () => {
  assert.ok(liveUri);
  const databaseName = 'voux_cutover_test_' + randomUUID().replaceAll('-', '');
  const connection = await connectStore({ uri: liveUri, database: databaseName });
  const source = await fixture();
  const previousUri = process.env.MONGODB_URI;
  const previousDatabase = process.env.MONGODB_DATABASE;
  process.env.MONGODB_URI = liveUri;
  process.env.MONGODB_DATABASE = databaseName;
  try {
    const duplicate = structuredClone(source.records);
    duplicate.users.push({ _id: '9999', row: { ...duplicate.users[0].row, id: randomUUID() } });
    await assert.rejects(importSnapshot(connection.client, connection.db, duplicate, false));
    assert.equal(await connection.db.collection('users').countDocuments(), 0, 'failed import is atomic');
    assert.equal(await importSnapshot(connection.client, connection.db, source.records, false), 'imported');
    assert.equal(await importSnapshot(connection.client, connection.db, source.records, false), 'verified');
    assert.equal(await importSnapshot(connection.client, connection.db, source.records, true), 'verified');
    const conflict = structuredClone(source.records);
    conflict.users[0].row.display_name = 'Different synthetic source';
    await assert.rejects(importSnapshot(connection.client, connection.db, conflict, false), /Destination contains different data/);

    const database = initializeMongoDatabase();
    let revoked: string;
    try {
      assert.throws(() => initializeMongoDatabase(), /already has an application writer/);
      revoked = await exerciseRoutes(database, source);
    } finally {
      database.close();
    }
    await withStartup(async (base) => {
      // Verify the stored revocation directly as well as through the API, since a dev session key can change on restart.
      assert.ok(await connection.db.collection('sessions').findOne({ 'row.revoked_at': { $type: 'string' } }));
      assert.equal((await fetch(base + '/auth/me', { headers: { cookie: revoked } })).status, 401);
      assert.equal((await fetch(base + '/guest/' + source.share, { method: 'POST', headers: { origin } })).status, 404);
      const login = await fetch(base + '/auth/login', {
        method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(account),
      });
      assert.equal(login.status, 200);
      assert.equal((await login.json()).user.id, source.owner);
    });
  } finally {
    if (previousUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = previousUri;
    if (previousDatabase === undefined) delete process.env.MONGODB_DATABASE;
    else process.env.MONGODB_DATABASE = previousDatabase;
    source.close();
    try { await connection.db.dropDatabase(); }
    finally { await connection.client.close(); }
  }
});
