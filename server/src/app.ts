import express, { type ErrorRequestHandler } from 'express';
import { join } from 'node:path';
import type { RuntimeDatabase } from './database/runtime-database.ts';
import { frontendSecurityHeaders } from '../../shared/frontend-security.ts';
import { errorHandler } from './middleware/error-handler.ts';
import { createOperations } from './middleware/operations.ts';
import { apiRateLimits, type RateLimitStore } from './middleware/rate-limit.ts';
import { securityHeaders } from './middleware/security-headers.ts';
import { validateRequestShape } from './middleware/request-shape.ts';
import { validateJsonObject } from './middleware/validate-json.ts';
import { createAuthRouter } from './routes/auth.ts';
import { createHealthRouter } from './routes/health.ts';
import { createGuestRouter } from './routes/guests.ts';

export function createApp(database: RuntimeDatabase, options: { production?: boolean; webRoot?: string; rateLimitStore?: RateLimitStore } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', false);
  if (options.production) {
    app.use((request, response, next) => {
      if (!request.secure) {
        securityHeaders(request, response, () => {
          response.status(426).json({ error: { code: 'HTTPS_REQUIRED', message: 'This deployment requires HTTPS.' } });
        });
        return;
      }
      response.setHeader('Strict-Transport-Security', 'max-age=31536000');
      next();
    });
  }

  const limit = apiRateLimits(database, options.rateLimitStore);
  const operations = createOperations(database, Boolean(options.production));
  app.use('/api', securityHeaders, operations.track, limit('api', 360));
  app.get('/api/ops/metrics', operations.metrics);
  app.use('/api/auth/register', limit('registration', 8, 'POST'));
  app.use('/api/auth/refresh', limit('refresh', 30, 'POST'));
  app.use('/api/auth/login', limit('sign-in', 60, 'POST'));
  app.use(['/api/auth/mfa', '/api/auth/magic', '/api/auth/email-change', '/api/auth/phone', '/api/auth/social'], limit('verification', 30, 'POST'));
  app.use('/api/auth/password-reset', limit('recovery', 30, 'POST'));
  app.use(['/api/guest', '/api/guest-links'], limit('guest', 120));
  app.use('/api', express.json({ limit: '16kb', strict: true }), validateJsonObject, validateRequestShape);
  app.use('/api/auth', createAuthRouter(database, Boolean(options.production)));
  app.use('/api', createGuestRouter(database));
  app.use('/api', createHealthRouter(database));

  const webRoot = options.webRoot;
  if (webRoot) {
    app.use('/api', (_request, response) => {
      response.status(404).json({ error: { code: 'NOT_FOUND', message: 'The requested API route was not found.' } });
    });
    const headers = frontendSecurityHeaders(false, Boolean(process.env.TURNSTILE_SITE_KEY?.trim()));
    app.use((_request, response, next) => {
      response.set(headers);
      next();
    });
    app.use(express.static(webRoot, { index: false, redirect: false }));
    app.get(/^(?:\/(?:[^./]+\/)*[^./]*)$/, (request, response, next) => {
      if (!request.accepts('html')) return next();
      response.sendFile(join(webRoot, 'index.html'), { cacheControl: false, headers: { 'Cache-Control': 'no-store' } });
    });
  }

  app.use(securityHeaders, (_request, response) => {
    response.status(404).json({ error: { code: 'NOT_FOUND', message: 'The requested route was not found.' } });
  });
  app.use(errorHandler as ErrorRequestHandler);
  return app;
}
