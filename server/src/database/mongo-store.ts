import { MongoClient } from 'mongodb';
import type { ClientSession, Db, Document } from 'mongodb';
import { randomUUID } from 'node:crypto';
import { snapshotDigest } from './mongo-snapshot.ts';
import type { Change, Row, Snapshot } from './mongo-snapshot.ts';

const controlName = 'voux_database_control';
const controlId = 'database';

type Control = {
  _id: string;
  format: 1;
  sourceDigest: string;
  currentDigest: string;
  revision: number;
  owner?: string;
};

export function mongoSettings(env = process.env) {
  const uri = env.MONGODB_URI?.trim();
  const database = env.MONGODB_DATABASE?.trim();
  if (!uri || !/^mongodb(?:\+srv)?:\/\//.test(uri)) {
    throw new Error('MongoDB mode requires a valid MONGODB_URI.');
  }
  if (!database || !/^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/.test(database) || ['admin', 'local', 'config'].includes(database)) {
    throw new Error('MongoDB mode requires a valid application MONGODB_DATABASE.');
  }
  if (database === env.MONGODB_RATE_LIMIT_DATABASE?.trim()) {
    throw new Error('MONGODB_DATABASE and MONGODB_RATE_LIMIT_DATABASE must be different.');
  }
  return { uri, database };
}

export function databaseBackend(value = process.env.DATABASE_BACKEND?.trim()) {
  if (!value || value === 'sqlite') return 'sqlite';
  if (value === 'mongodb') return value;
  throw new Error('DATABASE_BACKEND must be sqlite or mongodb.');
}

export async function connectStore(settings: ReturnType<typeof mongoSettings>) {
  let client: MongoClient | undefined;
  try {
    const connection = new MongoClient(settings.uri, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
      socketTimeoutMS: 10_000,
      useBigInt64: true,
      readPreference: 'primary',
      writeConcern: { w: 'majority' },
    });
    client = connection;
    await connection.connect();
    const db = connection.db(settings.database);
    const hello = await db.command({ hello: 1 });
    if (!hello.setName && hello.msg !== 'isdbgrid') throw new Error('Transactions unavailable.');
    return { client: connection, db };
  } catch {
    await client?.close().catch(() => {});
    throw new Error('Could not connect to MongoDB. Check the URI, permissions, network access and replica-set configuration.');
  }
}

const indexes: Record<string, Array<{ name: string; key: Record<string, 1>; partialFilterExpression?: Document }>> = {
  app_metadata: [{ name: 'key', key: { 'row.key': 1 } }],
  schema_migrations: [{ name: 'name', key: { 'row.name': 1 } }],
  users: [{ name: 'id', key: { 'row.id': 1 } }, { name: 'email', key: { 'row.normalized_email': 1 } }],
  sessions: [{ name: 'id', key: { 'row.id': 1 } }, { name: 'token', key: { 'row.token_hash': 1 } }],
  guest_links: [{ name: 'id', key: { 'row.id': 1 } }, { name: 'token', key: { 'row.token_hash': 1 } }],
  guest_sessions: [{ name: 'token', key: { 'row.token_hash': 1 } }],
  password_reset_tokens: [{ name: 'token', key: { 'row.token_hash': 1 } }],
  security_score_history: [{ name: 'user_day', key: { 'row.user_id': 1, 'row.day': 1 } }],
  known_login_browsers: [{ name: 'user_browser', key: { 'row.user_id': 1, 'row.browser_hash': 1 } }],
  security_events: [{ name: 'dedupe', key: { 'row.dedupe_key': 1 }, partialFilterExpression: { 'row.dedupe_key': { $type: 'string' } } }],
  api_rate_windows: [{ name: 'scope_source_window', key: { 'row.scope': 1, 'row.source_hash': 1, 'row.window_start': 1 } }],
  backup_recovery_codes: [{ name: 'user_code', key: { 'row.user_id': 1, 'row.code_hash': 1 } }],
  refresh_tokens: [
    { name: 'token', key: { 'row.token_hash': 1 } },
    { name: 'current_session', key: { 'row.session_id': 1 }, partialFilterExpression: { 'row.used_at': { $type: 'null' } } },
  ],
  auth_challenges: [{ name: 'token', key: { 'row.token_hash': 1 } }],
  mail_notifications: [{ name: 'user_kind_slot', key: { 'row.user_id': 1, 'row.kind': 1, 'row.slot': 1 } }],
  captcha_redemptions: [{ name: 'token', key: { 'row.token_hash': 1 } }],
  account_phone_numbers: [{ name: 'user', key: { 'row.user_id': 1 } }, { name: 'phone', key: { 'row.phone_index': 1 } }],
  phone_verifications: [{ name: 'id_hash', key: { 'row.id_hash': 1 } }],
  social_flows: [{ name: 'state', key: { 'row.state_hash': 1 } }],
  social_identities: [
    { name: 'provider_subject', key: { 'row.provider': 1, 'row.subject_hash': 1 } },
    { name: 'user_provider', key: { 'row.user_id': 1, 'row.provider': 1 } },
  ],
};

export async function prepareCollections(db: Db, tables: string[]) {
  for (const table of [controlName, ...tables]) {
    try {
      await db.createCollection(table);
    } catch (error) {
      if ((error as { code?: number }).code !== 48) throw error;
    }
    const definitions = indexes[table];
    if (definitions) await db.collection(table).createIndexes(definitions.map((index) => ({ ...index, unique: true })));
  }
}

export async function readSnapshot(db: Db, tables: string[], session?: ClientSession): Promise<Snapshot> {
  const result: Snapshot = {};
  for (const table of tables) {
    result[table] = await db.collection<Row>(table).find({}, { session, projection: { _id: 1, row: 1 } }).toArray();
  }
  return result;
}

export async function importSnapshot(
  client: MongoClient, db: Db, records: Snapshot, verifyOnly: boolean,
): Promise<'imported' | 'verified'> {
  const tables = Object.keys(records);
  const digest = snapshotDigest(records);
  if (!verifyOnly) await prepareCollections(db, tables);
  const control = db.collection<Control>(controlName);
  return client.withSession((session) => session.withTransaction(async () => {
    const existing = await control.findOne({ _id: controlId }, { session });
    if (existing) {
      if (existing.owner || existing.format !== 1 || existing.sourceDigest !== digest || existing.revision !== 0) {
        throw new Error('Destination contains different data, an active writer, or application writes.');
      }
      if (snapshotDigest(await readSnapshot(db, tables, session)) !== digest) {
        throw new Error('Destination data differs from the SQLite snapshot.');
      }
      return 'verified';
    }
    if (verifyOnly) throw new Error('Destination has no committed import.');
    for (const table of tables) {
      if (await db.collection<Row>(table).findOne({}, { session, projection: { _id: 1 } })) {
        throw new Error('Destination already contains rows in table ' + table + '.');
      }
    }
    await control.insertOne({ _id: controlId, format: 1, sourceDigest: digest, currentDigest: digest, revision: 0 }, { session });
    for (const table of tables) {
      const rows = records[table];
      for (let start = 0; start < rows.length; start += 250) {
        await db.collection<Row>(table).insertMany(rows.slice(start, start + 250), { session });
      }
    }
    if (snapshotDigest(await readSnapshot(db, tables, session)) !== digest) {
      throw new Error('Destination verification failed before commit.');
    }
    return 'imported';
  }, { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }));
}

export async function openWriter(client: MongoClient, db: Db, tables: string[]) {
  const control = db.collection<Control>(controlName);
  const owner = randomUUID();
  const acquired = await control.findOneAndUpdate(
    { _id: controlId, format: 1, owner: { $exists: false } },
    { $set: { owner } }, { returnDocument: 'after' },
  );
  if (!acquired) throw new Error('MongoDB destination has no verified import or already has an application writer.');
  let revision = acquired.revision;
  const close = async () => {
    await control.updateOne({ _id: controlId, owner }, { $unset: { owner: '' } });
  };
  try {
    const records = await readSnapshot(db, tables);
    if (snapshotDigest(records) !== acquired.currentDigest) throw new Error('MongoDB stored rows failed integrity verification.');
    async function persist(changes: Change[], digest: string) {
      if (!changes.length) return;
      await client.withSession(async (session) => {
        session.startTransaction({ readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } });
        try {
          const live = await control.updateOne(
            { _id: controlId, owner, revision }, { $inc: { revision: 1 }, $set: { currentDigest: digest } }, { session },
          );
          if (live.matchedCount !== 1) throw new Error('MongoDB writer ownership changed.');
          for (const { table, deleted } of changes) {
            if (deleted.length) {
              const result = await db.collection<Row>(table).deleteMany({ _id: { $in: deleted } }, { session });
              if (result.deletedCount !== deleted.length) throw new Error('MongoDB rows changed outside the application.');
            }
          }
          for (const { table, changed, inserted } of changes) {
            const collection = db.collection<Row>(table);
            for (const row of changed) {
              const result = await collection.replaceOne({ _id: row._id }, row, { session });
              if (result.matchedCount !== 1) throw new Error('MongoDB rows changed outside the application.');
            }
            if (inserted.length) await collection.insertMany(inserted, { session });
          }
          await session.commitTransaction();
        } catch (error) {
          if (session.inTransaction()) await session.abortTransaction().catch(() => {});
          throw error;
        }
      });
      revision++;
    }
    return { records, persist, close };
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
}
