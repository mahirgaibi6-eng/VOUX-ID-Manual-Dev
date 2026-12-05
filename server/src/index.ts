import { once } from 'node:events';
import { readFileSync, statSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { resolve } from 'node:path';
import type { RuntimeDatabase } from './database/runtime-database.ts';
import { dataKey } from './auth/account-encryption.ts';
import { totpConfigured } from './auth/challenges.ts';
import { validateSessionKey } from './auth/jwt.ts';
import { createApp } from './app.ts';
import { initializeDatabase } from './database/database.ts';
import { initializeMongoDatabase } from './database/mongo-runtime.ts';
import { databaseBackend } from './database/mongo-store.ts';
import { connectMongoRateLimits } from './database/mongo-rate-limit.ts';

function readPort(): number {
  const rawPort = process.env.PORT?.trim() || '3000';
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be a valid TCP port number.');
  }
  return port;
}

function readTlsOptions() {
  const keyPath = process.env.TLS_KEY_PATH?.trim();
  const certPath = process.env.TLS_CERT_PATH?.trim();
  const origins = process.env.WEB_ORIGINS?.split(',').map((origin) => origin.trim()).filter(Boolean);
  if (!keyPath || !certPath || !origins?.length || origins.some((origin) => {
    const url = URL.parse(origin);
    return url?.protocol !== 'https:' || url.origin !== origin;
  })) {
    throw new Error('Production requires TLS_KEY_PATH, TLS_CERT_PATH, and exact HTTPS WEB_ORIGINS.');
  }
  return { key: readFileSync(keyPath), cert: readFileSync(certPath), minVersion: 'TLSv1.2' as const };
}

let database: RuntimeDatabase | undefined;
let mongoRateLimits: Awaited<ReturnType<typeof connectMongoRateLimits>> | undefined;
try {
  validateSessionKey();
  const production = process.env.NODE_ENV === 'production';
  if (production && !dataKey()) {
    throw new Error('Production requires a stable DATA_ENCRYPTION_KEY for stored account data.');
  }
  if (production && !totpConfigured()) {
    throw new Error('Production requires a stable MFA_ENCRYPTION_KEY for authenticator secrets.');
  }
  const webRoot = production ? resolve(process.env.WEB_BUILD_DIR || 'dist') : undefined;
  if (webRoot && !statSync(resolve(webRoot, 'index.html')).isFile()) {
    throw new Error('Build the frontend before starting production.');
  }
  const tls = production ? readTlsOptions() : null;
  const port = readPort();
  const backend = databaseBackend();
  database = backend === 'mongodb' ? initializeMongoDatabase() : initializeDatabase();
  const rateLimitDatabase = process.env.MONGODB_RATE_LIMIT_DATABASE?.trim();
  if (rateLimitDatabase) {
    const uri = process.env.MONGODB_URI?.trim();
    if (!uri) throw new Error('MONGODB_URI is required when MONGODB_RATE_LIMIT_DATABASE is set.');
    mongoRateLimits = await connectMongoRateLimits(uri, rateLimitDatabase);
  }
  const app = createApp(database, { production, webRoot, rateLimitStore: mongoRateLimits?.consume });
  const server = tls ? createHttpsServer(tls, app) : createHttpServer(app);
  const host = production ? process.env.HOST?.trim() || '127.0.0.1' : '127.0.0.1';
  server.listen(port, host);
  await once(server, 'listening');
  console.log(`VOUX ID listening on ${tls ? 'https' : 'http'}://${host}:${port} (${backend})`);

  const shutdown = () => {
    const drain = setTimeout(() => server.closeAllConnections(), 1500);
    drain.unref();
    server.close(async () => {
      clearTimeout(drain);
      try {
        database?.close();
      } catch {
        console.error('Database shutdown could not confirm release of the MongoDB writer.');
        process.exitCode = 1;
      } finally {
        await mongoRateLimits?.close().catch(() => {});
        process.exit(process.exitCode ?? 0);
      }
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
} catch (error) {
  await mongoRateLimits?.close().catch(() => {});
  try { database?.close(); } catch { /* Preserve the startup error. */ }
  console.error('VOUX ID could not start.', error instanceof Error ? error.message : 'Check configuration and database migrations.');
  process.exitCode = 1;
}
