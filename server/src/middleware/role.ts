import type { RequestHandler } from 'express';

export type Role = 'owner' | 'guest_viewer' | 'guest_editor';

export function requireRole(...allowed: Role[]): RequestHandler {
  return (_request, response, next) => {
    if (allowed.includes(response.locals.role)) return next();
    response.status(403).json({ error: { code: 'FORBIDDEN', message: 'This session does not have permission for that action.' } });
  };
}
