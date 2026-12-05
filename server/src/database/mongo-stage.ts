import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { BSON, MongoClient, ObjectId } from 'mongodb';
import type { Collection } from 'mongodb';
import { getDatabasePath } from './database.ts';

type StagedRow = { _id: ObjectId; row: Record<string, unknown> };

async function copyBatch(destination: Collection<StagedRow>, batch: StagedRow[]): Promise<void> {
  await destination.insertMany(batch);
  const received = await destination.find(
    { _id: { $in: batch.map(({ _id }) => _id) } },
    { promoteValues: false },
  ).toArray();
  const rowsById = new Map(received.map(({ _id, row }) => [_id.toHexString(), row]));
  for (const { _id, row } of batch) {
    const copied = rowsById.get(_id.toHexString());
    if (!copied || !Buffer.from(BSON.serialize(row)).equals(BSON.serialize(copied))) {
      throw new Error('Staged row verification failed for ' + destination.collectionName);
    }
  }
}

const dryRun = process.argv.length === 3 && process.argv[2] === '--dry-run';
if (process.argv.length > (dryRun ? 3 : 2)) {
  throw new Error('Usage: npm run db:mongo-stage -- [--dry-run]');
}
const uri = process.env.MONGODB_URI?.trim();
if (!dryRun && !uri) throw new Error('Set MONGODB_URI or use --dry-run.');
const prefix = process.env.MONGODB_STAGE_PREFIX?.trim() || 'voux_stage';
if (!/^[a-z][a-z0-9_]{0,23}$/.test(prefix)) throw new Error('Invalid MongoDB staging database prefix.');
const stageName = prefix + '_' + Date.now() + '_' + randomBytes(6).toString('hex');

const source = new DatabaseSync(getDatabasePath(), { readOnly: true, timeout: 5000 });

try {
  source.exec('BEGIN');
  const migrations = source.prepare('SELECT name FROM schema_migrations ORDER BY name').all().map(({ name }) => name);
  const tables = source.prepare(
    "SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*' ORDER BY name",
  ).all().map(({ name }) => {
    if (typeof name !== 'string' || !/^[a-z][a-z0-9_]*$/.test(name)) throw new Error('Unexpected SQLite table name.');
    return name;
  });
  const counts = Object.fromEntries(tables.map((name) => [
    name, Number(source.prepare('SELECT COUNT(*) AS count FROM "' + name + '"').get()?.count),
  ]));
  if (dryRun) {
    console.log(JSON.stringify({ migrations, counts }));
  } else {
    const client = new MongoClient(uri!, { serverSelectionTimeoutMS: 5000, writeConcern: { w: 'majority' } });
    try {
      await client.connect();
      const stage = client.db(stageName);
      const manifest = await stage.createCollection('migration_manifest');
      await manifest.insertOne({ state: 'copying', startedAt: new Date(), migrations, counts });
      for (const name of tables) {
        const destination = await stage.createCollection<StagedRow>(name);
        const rows = source.prepare('SELECT * FROM "' + name + '"');
        rows.setReadBigInts(true);
        let batch: StagedRow[] = [];
        for (const row of rows.iterate()) {
          batch.push({ _id: new ObjectId(), row });
          if (batch.length === 250) {
            await copyBatch(destination, batch);
            batch = [];
          }
        }
        if (batch.length) await copyBatch(destination, batch);
        if (await destination.countDocuments() !== counts[name]) throw new Error('Row count mismatch for ' + name);
      }
      await manifest.updateOne({ state: 'copying' }, { $set: { state: 'verified', finishedAt: new Date() } });
      console.log(JSON.stringify({ database: stageName, counts }));
    } finally {
      await client.close();
    }
  }
} catch (error) {
  console.error('MongoDB staging could not finish. Inspect the staging manifest before using the copy.');
  if (!dryRun) console.error('Staging database name ' + stageName);
  console.error(error instanceof Error ? error.name : 'Unknown error');
  process.exitCode = 1;
} finally {
  source.close();
}
