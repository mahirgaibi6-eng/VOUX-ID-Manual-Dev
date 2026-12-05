import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { createApp } from '../src/app.ts';
import { initializeDatabase } from '../src/database/database.ts';

async function withLocalApi(callback: (baseUrl: string) => Promise<void>, options?: Parameters<typeof createApp>[1]): Promise<void> {
  const database = initializeDatabase(':memory:');
  const server = createApp(database, options).listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const address = server.address() as AddressInfo;
    await callback(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
    database.close();
  }
}

test('SQLite database creates, migrates, closes, and reopens safely', () => {
  const testDirectory = mkdtempSync(join(tmpdir(), 'voux-id-db-test-'));
  const databasePath = join(testDirectory, 'persistent.sqlite');
  try {
    const first = initializeDatabase(databasePath);
    assert.equal(existsSync(databasePath), true);
    assert.equal((first.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys, 1);
    assert.equal((first.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get() as { count: number }).count, 21);

    const unsafeLookingKey = "owner' OR 1=1 --";
    first.prepare('INSERT INTO app_metadata (key, value) VALUES (?, ?)').run(unsafeLookingKey, 'sample value');
    assert.equal(
      (first.prepare('SELECT value FROM app_metadata WHERE key = ?').get(unsafeLookingKey) as { value: string }).value,
      'sample value',
    );
    first.close();

    const reopened = initializeDatabase(databasePath);
    assert.equal((reopened.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get() as { count: number }).count, 21);
    assert.equal((reopened.prepare('SELECT value FROM app_metadata WHERE key = ?').get(unsafeLookingKey) as { value: string }).value, 'sample value');
    reopened.close();
  } finally {
    rmSync(testDirectory, { recursive: true, force: true });
  }
});

test('GET /api/health returns a minimal healthy response and safe headers', async () => {
  await withLocalApi(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), {
      status: 'ok',
      service: 'voux-id-api',
      database: 'available',
    });
  });
});

test('invalid JSON, invalid body shape, oversized bodies, and unknown paths are handled safely', async () => {
  await withLocalApi(async (baseUrl) => {
    const malformed = await fetch(`${baseUrl}/api/health`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{',
    });
    assert.equal(malformed.status, 400);
    assert.equal((await malformed.json()).error.code, 'INVALID_JSON');

    const invalidShape = await fetch(`${baseUrl}/api/health`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '[]',
    });
    assert.equal(invalidShape.status, 400);
    assert.equal((await invalidShape.json()).error.code, 'INVALID_REQUEST_BODY');

    const tooLarge = await fetch(`${baseUrl}/api/health`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ value: 'x'.repeat(17 * 1024) }),
    });
    assert.equal(tooLarge.status, 413);
    assert.equal((await tooLarge.json()).error.code, 'REQUEST_TOO_LARGE');

    const missing = await fetch(`${baseUrl}/api/not-a-route`);
    assert.equal(missing.status, 404);
    assert.equal((await missing.json()).error.code, 'NOT_FOUND');
  });
});

test('API throttles registration by direct peer and replenishes the limit in the next window', async (context) => {
  const now = Math.floor(Date.now() / 60_000) * 60_000 + 1000;
  context.mock.timers.enable({ apis: ['Date'], now });
  await withLocalApi(async (baseUrl) => {
    const registration = (index: number) => fetch(baseUrl + '/api/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin: 'http://127.0.0.1:5173', 'x-forwarded-for': `192.0.2.${index}` },
      body: '{}',
    });
    for (let i = 1; i <= 8; i++) assert.equal((await registration(i)).status, 400);
    const blocked = await registration(9);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get('retry-after'), '59');
    assert.equal((await blocked.json()).error.code, 'API_RATE_LIMITED');
    assert.equal((await fetch(baseUrl + '/api/health')).status, 200);
    context.mock.timers.tick(60_000);
    assert.equal((await registration(10)).status, 400);
  });
});

test('production rejects plaintext even with forwarded HTTPS and serves the web build with a strict script policy', async () => {
  await withLocalApi(async (baseUrl) => {
    const response = await fetch(baseUrl + '/api/health', { headers: { 'x-forwarded-proto': 'https' } });
    assert.equal(response.status, 426);
    assert.equal((await response.json()).error.code, 'HTTPS_REQUIRED');
    assert.equal(response.headers.has('strict-transport-security'), false);
  }, { production: true });

  const webRoot = mkdtempSync(join(tmpdir(), 'voux-web-'));
  try {
    writeFileSync(join(webRoot, 'index.html'), '<!doctype html><title>VOUX ID test build</title>');
    await withLocalApi(async (baseUrl) => {
      const response = await fetch(baseUrl + '/settings', { headers: { accept: 'text/html' } });
      assert.equal(response.status, 200);
      assert.match(await response.text(), /VOUX ID test build/);
      const csp = response.headers.get('content-security-policy') ?? '';
      assert.match(csp, /(?:^|; )script-src 'self';/);
      assert.match(csp, /frame-ancestors 'none'/);
      assert.match(csp, /base-uri 'none'/);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal((await fetch(baseUrl + '/missing.js')).status, 404);
      assert.equal((await fetch(baseUrl + '/api/missing')).status, 404);
    }, { webRoot });
  } finally {
    rmSync(webRoot, { recursive: true, force: true });
  }
});

test('encryption upgrades legacy values on reopen and fails closed with a missing or incorrect key', () => {
  const directory = mkdtempSync(join(tmpdir(), 'voux-encryption-'));
  const path = join(directory, 'accounts.sqlite');
  const previous = process.env.DATA_ENCRYPTION_KEY;
  try {
    delete process.env.DATA_ENCRYPTION_KEY;
    const original = initializeDatabase(path);
    const id = 'legacy-owner';
    original.prepare('INSERT INTO users (id, normalized_email, display_name, password_hash) VALUES (?, ?, ?, ?)')
      .run(id, 'legacy@example.test', 'Legacy Account', '$argon2id$' + 'x'.repeat(45));
    original.prepare('INSERT INTO guest_links (id, owner_id, token_hash, label, expires_at, created_at, guest_note) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run('legacy-link', id, 'a'.repeat(64), 'Legacy link', new Date(Date.now() + 60_000).toISOString(), new Date().toISOString(), 'Legacy private note');
    original.close();

    process.env.DATA_ENCRYPTION_KEY = Buffer.alloc(32, 31).toString('base64url');
    const upgraded = initializeDatabase(path);
    const profile = upgraded.prepare(`SELECT normalized_email AS indexValue,
      voux_open(normalized_email, email_envelope, 'email:' || id) AS email,
      voux_open(display_name, display_name_envelope, 'name:' || id) AS name FROM users`).get();
    assert.equal(profile?.email, 'legacy@example.test');
    assert.equal(profile?.name, 'Legacy Account');
    assert.notEqual(profile?.indexValue, profile?.email);
    const note = upgraded.prepare(`SELECT guest_note AS stored,
      voux_open(guest_note, guest_note_envelope, 'note:' || id) AS note FROM guest_links`).get();
    assert.equal(note?.stored, '');
    assert.equal(note?.note, 'Legacy private note');
    upgraded.close();

    delete process.env.DATA_ENCRYPTION_KEY;
    assert.throws(() => initializeDatabase(path), /DATA_ENCRYPTION_KEY is required/);
    process.env.DATA_ENCRYPTION_KEY = Buffer.alloc(32, 32).toString('base64url');
    assert.throws(() => initializeDatabase(path));
  } finally {
    if (previous === undefined) delete process.env.DATA_ENCRYPTION_KEY;
    else process.env.DATA_ENCRYPTION_KEY = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});

test('operations metrics require a bearer token and track API status counts', async () => {
  const token = 'local-test-operations-token-value';
  const previousToken = process.env.OPERATIONS_TOKEN;
  process.env.OPERATIONS_TOKEN = token;
  try {
    await withLocalApi(async (baseUrl) => {
      const health = await fetch(baseUrl + '/api/health');
      assert.equal(health.status, 200);
      assert.match(health.headers.get('x-request-id') ?? '', /^[a-f0-9-]{36}$/);
      await health.text();

      const denied = await fetch(baseUrl + '/api/ops/metrics');
      assert.equal(denied.status, 404);
      await denied.text();

      const metrics = await fetch(baseUrl + '/api/ops/metrics', {
        headers: { Authorization: 'Bearer ' + token },
      });
      assert.equal(metrics.status, 200);
      const body = await metrics.json();
      assert.equal(body.status, 'ready');
      assert.equal(body.totalResponses, 2);
      assert.equal(body.responses2xx, 1);
      assert.equal(body.responses4xx, 1);
    });
  } finally {
    if (previousToken === undefined) delete process.env.OPERATIONS_TOKEN;
    else process.env.OPERATIONS_TOKEN = previousToken;
  }
});

test('shared rate-limit store is awaited and a store failure stops API requests', async () => {
  let outcome: 'allow' | 'deny' | 'error' = 'allow';
  let calls = 0;
  await withLocalApi(async (baseUrl) => {
    const allowed = await fetch(baseUrl + '/api/health');
    assert.equal(allowed.status, 200);
    await allowed.text();

    outcome = 'deny';
    const denied = await fetch(baseUrl + '/api/health');
    assert.equal(denied.status, 429);
    assert.match(denied.headers.get('retry-after') ?? '', /^\d+$/);
    await denied.text();

    outcome = 'error';
    const unavailable = await fetch(baseUrl + '/api/health');
    assert.equal(unavailable.status, 503);
    assert.equal((await unavailable.json()).error.code, 'RATE_LIMIT_UNAVAILABLE');
    assert.equal(calls, 3);
  }, {
    rateLimitStore: async (scope, source, window, limit, expiresAt) => {
      calls++;
      assert.equal(scope, 'api');
      assert.match(source, /^[a-f0-9]{64}$/);
      assert.equal(limit, 360);
      assert.equal(expiresAt - window, 60_000);
      if (outcome === 'error') throw new Error('Mock store outage');
      return outcome === 'allow';
    },
  });
});
