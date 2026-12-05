import { MongoClient, MongoServerError } from 'mongodb';
import type { RateLimitStore } from '../middleware/rate-limit.ts';

type RateWindow = { _id: string; count: number; expiresAt: Date };

export async function connectMongoRateLimits(uri: string, databaseName: string) {
  if (!/^[a-zA-Z][a-zA-Z0-9_-]{0,62}$/.test(databaseName)) {
    throw new Error('MONGODB_RATE_LIMIT_DATABASE must be a valid MongoDB database name.');
  }
  let client: MongoClient | undefined;
  try {
    const connection = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5000,
      writeConcern: { w: 'majority', wtimeoutMS: 3000 },
    });
    client = connection;
    await connection.connect();
    const windows = connection.db(databaseName).collection<RateWindow>('api_rate_windows');
    await windows.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    const consume: RateLimitStore = async (scope, source, window, limit, expiresAt) => {
      const filter = { _id: scope + ':' + source + ':' + window };
      // Retain old windows briefly so minor clock differences cannot reset an active budget.
      const cleanupAt = new Date(expiresAt + 60_000);
      // Retain one count above the limit to distinguish a denied request from the last allowed one.
      const increment = [{ $set: {
        count: { $min: [limit + 1, { $add: [{ $ifNull: ['$count', 0] }, 1] }] },
        expiresAt: { $literal: cleanupAt },
      } }];
      const options = { returnDocument: 'after' as const, timeoutMS: 3000 };
      let result: RateWindow | null;
      try {
        result = await windows.findOneAndUpdate(filter, increment, { ...options, upsert: true });
      } catch (error) {
        // A concurrent process may create the same fixed-window row first.
        if (!(error instanceof MongoServerError) || error.code !== 11000) throw error;
        result = await windows.findOneAndUpdate(filter, increment, options);
      }
      if (!result || !Number.isSafeInteger(result.count) || result.count < 1) {
        throw new Error('Invalid MongoDB rate-limit window.');
      }
      return result.count <= limit;
    };
    return { consume, close: () => connection.close() };
  } catch {
    await client?.close().catch(() => {});
    throw new Error('Could not initialize the MongoDB rate-limit store.');
  }
}
