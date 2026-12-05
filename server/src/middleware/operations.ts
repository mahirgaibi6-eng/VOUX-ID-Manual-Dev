import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { RuntimeDatabase } from '../database/runtime-database.ts';

export function createOperations(database: RuntimeDatabase, production: boolean) {
  const token = process.env.OPERATIONS_TOKEN?.trim();
  if (token && token.length < 32) throw new Error('OPERATIONS_TOKEN must have at least 32 characters.');
  const digest = (value: string) => createHash('sha256').update(value).digest();
  const expected = token ? digest('Bearer ' + token) : undefined;
  const statuses = { responses2xx: 0, responses3xx: 0, responses4xx: 0, responses5xx: 0 };
  let total = 0;
  let durationMs = 0;
  const ping = database.prepare('SELECT 1 AS ready');

  const track: RequestHandler = (_request, response, next) => {
    const start = performance.now();
    const requestId = randomUUID();
    response.setHeader('X-Request-Id', requestId);
    response.once('finish', () => {
      const elapsed = performance.now() - start;
      total += 1;
      durationMs += elapsed;
      if (response.statusCode >= 500) {
        statuses.responses5xx += 1;
        if (production) console.error(JSON.stringify({ level: 'error', event: 'api_response', requestId, status: response.statusCode, durationMs: Math.round(elapsed) }));
      } else if (response.statusCode >= 400) statuses.responses4xx += 1;
      else if (response.statusCode >= 300) statuses.responses3xx += 1;
      else if (response.statusCode >= 200) statuses.responses2xx += 1;
    });
    next();
  };

  const metrics: RequestHandler = (request, response) => {
    const credential = request.get('authorization');
    if (!expected || !credential || credential.length > 1024 || !timingSafeEqual(expected, digest(credential))) {
      response.status(404).json({ error: { code: 'NOT_FOUND', message: 'The requested API route was not found.' } });
      return;
    }
    try {
      ping.get();
      response.json({
        status: 'ready', uptimeSeconds: Math.floor(process.uptime()), totalResponses: total,
        meanResponseMs: total ? Math.round(durationMs / total) : 0, ...statuses,
      });
    } catch {
      response.status(503).json({ status: 'unready' });
    }
  };

  return { track, metrics };
}
