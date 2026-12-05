import { createHash } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { RuntimeDatabase } from '../database/runtime-database.ts';

const WINDOW_MS = 60_000;

export type RateLimitStore = (
  scope: string, source: string, window: number, limit: number, expiresAt: number,
) => boolean | Promise<boolean>;

function sqliteRateLimits(database: RuntimeDatabase): RateLimitStore {
  const consume = database.prepare(`INSERT INTO api_rate_windows (scope, source_hash, window_start, request_count)
    VALUES (?, ?, ?, 1)
    ON CONFLICT (scope, source_hash, window_start) DO UPDATE SET request_count = request_count + 1
    WHERE request_count < ?`);
  const purge = database.prepare('DELETE FROM api_rate_windows WHERE window_start < ?');
  let nextCleanup = 0;

  return (scope, source, window, limit, expiresAt) => {
    if (window >= nextCleanup) {
      purge.run(window - WINDOW_MS);
      nextCleanup = expiresAt;
    }
    return Boolean(consume.run(scope, source, window, limit).changes);
  };
}

export function apiRateLimits(database: RuntimeDatabase, store = sqliteRateLimits(database)) {
  return (scope: string, limit: number, method?: string): RequestHandler => async (request, response, next) => {
    if (method && request.method !== method) return next();
    const now = Date.now();
    const window = Math.floor(now / WINDOW_MS) * WINDOW_MS;
    const expiresAt = window + WINDOW_MS;
    const source = createHash('sha256').update(request.ip || request.socket.remoteAddress || 'unknown').digest('hex');
    let allowed: boolean;
    try {
      allowed = await store(scope, source, window, limit, expiresAt);
    } catch {
      response.status(503).json({ error: { code: 'RATE_LIMIT_UNAVAILABLE', message: 'The API is temporarily unavailable.' } });
      return;
    }
    if (allowed) return next();

    response.setHeader('Retry-After', Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000)));
    response.status(429).json({ error: { code: 'API_RATE_LIMITED', message: 'Too many requests. Try again shortly.' } });
  };
}
