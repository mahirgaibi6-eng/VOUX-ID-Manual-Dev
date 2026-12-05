import { DatabaseSync } from 'node:sqlite';
import { getDatabasePath } from './database.ts';
import { assertReferences, memorySchema, restore, snapshot, snapshotCounts, snapshotDigest } from './mongo-snapshot.ts';
import { connectStore, importSnapshot, mongoSettings } from './mongo-store.ts';

export function readCutoverSource(path: string) {
  if (path === ':memory:') throw new Error('Set DATABASE_PATH to an existing SQLite file.');
  const source = new DatabaseSync(path, { readOnly: true, timeout: 5000 });
  try {
    source.exec('BEGIN');
    const check = source.prepare('PRAGMA quick_check').all();
    if (check.length !== 1 || check[0].quick_check !== 'ok') throw new Error('SQLite integrity check failed.');
    assertReferences(source);
    const records = snapshot(source);
    const fixture = memorySchema();
    try {
      restore(fixture, records);
      if (snapshotDigest(snapshot(fixture)) !== snapshotDigest(records)) {
        throw new Error('SQLite round-trip verification failed.');
      }
    } finally {
      fixture.close();
    }
    return records;
  } finally {
    source.close();
  }
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    if (args.length > 1 || (args.length && !['--dry-run', '--verify'].includes(args[0]))) {
      throw new Error('Usage: npm run db:mongo-cutover -- [--dry-run|--verify]');
    }
    const records = readCutoverSource(getDatabasePath());
    const counts = snapshotCounts(records);
    if (args[0] === '--dry-run') {
      console.log(JSON.stringify({ status: 'dry-run', counts, references: 'verified' }));
    } else {
      const connection = await connectStore(mongoSettings());
      try {
        const status = await importSnapshot(connection.client, connection.db, records, args[0] === '--verify');
        console.log(JSON.stringify({ status, counts, references: 'verified' }));
      } finally {
        await connection.client.close();
      }
    }
  } catch (error) {
    const safe = error instanceof Error &&
      /^(Usage:|Set DATABASE_PATH|SQLite (integrity check|round-trip verification) failed|Unresolved foreign key in table|Database schema differs|MongoDB mode requires|MONGODB_DATABASE and|Could not connect to MongoDB|Destination (contains|data differs|has no|already contains|verification failed))/.test(error.message);
    console.error('MongoDB cutover failed.', safe ? (error as Error).message : 'Check the source database, destination permissions, connectivity, and uniqueness conflicts.');
    process.exitCode = 1;
  }
}
