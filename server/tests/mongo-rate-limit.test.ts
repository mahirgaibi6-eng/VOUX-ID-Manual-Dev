import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { connectMongoRateLimits } from '../src/database/mongo-rate-limit.ts';

const uri = process.env.MONGODB_TEST_URI?.trim();
const database = process.env.MONGODB_TEST_DATABASE?.trim();

test('live MongoDB shares a fixed-window budget across connections', {
  skip: !uri || !database ? 'Requires MONGODB_TEST_URI and MONGODB_TEST_DATABASE' : false,
}, async () => {
  assert.ok(uri && database);
  const first = await connectMongoRateLimits(uri, database);
  try {
    const second = await connectMongoRateLimits(uri, database);
    try {
      const scope = 'smoke-' + randomUUID();
      const source = 'synthetic-source';
      const window = Math.floor(Date.now() / 60_000) * 60_000;
      const expiresAt = window + 60_000;
      const requests = Array.from({ length: 12 }, (_, index) => {
        const store = index % 2 === 0 ? first : second;
        return store.consume(scope, source, window, 3, expiresAt);
      });
      const outcomes = await Promise.all(requests);
      assert.equal(outcomes.filter(Boolean).length, 3);
      assert.equal(await second.consume(scope, source, window, 3, expiresAt), false);
      assert.equal(await second.consume(scope, source, expiresAt, 3, expiresAt + 60_000), true);
    } finally {
      await second.close();
    }
  } finally {
    await first.close();
  }
});
