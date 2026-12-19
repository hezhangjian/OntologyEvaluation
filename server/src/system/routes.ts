import type { FastifyInstance } from 'fastify';
import { getLivenessHealth, getSystemHealth } from './health.js';

export async function registerSystemRoutes(
  app: FastifyInstance,
): Promise<void> {
  app.get('/api/v1/health', async () => getLivenessHealth());

  app.get('/api/v1/system/health', async () =>
    getSystemHealth(app.db, app.dbPath),
  );
}
