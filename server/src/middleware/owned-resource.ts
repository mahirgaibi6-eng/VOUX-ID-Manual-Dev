import type { RequestHandler } from 'express';
import type { RuntimeDatabase } from '../database/runtime-database.ts';

export function requireOwnedResource(database: RuntimeDatabase, resource: 'guest-link' | 'session'): RequestHandler {
  const query = resource === 'guest-link'
    ? 'SELECT 1 FROM guest_links WHERE id = ? AND owner_id = ?'
    : 'SELECT 1 FROM sessions WHERE id = ? AND user_id = ?';
  const owned = database.prepare(query);
  return (request, response, next) => {
    const id = resource === 'guest-link' ? request.params.id : request.body?.id;
    if (typeof id !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id) ||
        !owned.get(id, response.locals.userId)) {
      response.status(404).json({ error: {
        code: resource === 'guest-link' ? 'GUEST_LINK_NOT_FOUND' : 'SESSION_NOT_FOUND',
        message: 'This resource is unavailable.',
      } });
      return;
    }
    next();
  };
}
