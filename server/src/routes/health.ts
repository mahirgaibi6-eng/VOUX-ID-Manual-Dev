import { Router } from 'express';
import type { RuntimeDatabase } from '../database/runtime-database.ts';

export function createHealthRouter(database: RuntimeDatabase): Router {
  const router = Router();

  router.get('/health', (_request, response) => {
    database.prepare('SELECT 1').get();
    response.status(200).json({
      status: 'ok',
      service: 'voux-id-api',
      database: 'available',
    });
  });

  return router;
}
