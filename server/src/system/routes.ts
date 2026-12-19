import type { WorkspaceBackup } from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { handleRouteError } from '../shared/errors.js';
import { installHttpAuditHook, listAuditEvents } from './audit-store.js';
import { getLivenessHealth, getSystemHealth } from './health.js';
import { ensureSystemTables } from './schema.js';
import {
  exportWorkspaceBackup,
  restoreWorkspaceBackup,
} from './workspace-backup.js';

export async function registerSystemRoutes(
  app: FastifyInstance,
): Promise<void> {
  ensureSystemTables(app.db);

  app.get('/api/v1/health', async () => getLivenessHealth());

  app.get('/api/v1/system/health', async () =>
    getSystemHealth(app.db, app.dbPath),
  );

  app.get<{
    Querystring: { limit: number; offset: number; entityType?: string };
  }>(
    '/api/v1/system/audit-events',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
            offset: { type: 'integer', minimum: 0, default: 0 },
            entityType: { type: 'string', maxLength: 32 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return listAuditEvents(app.db, {
          limit: request.query.limit,
          offset: request.query.offset,
          entityType: request.query.entityType,
        });
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.get('/api/v1/system/backup', async (_request, reply) => {
    try {
      return exportWorkspaceBackup(app.db, app.storageDir);
    } catch (error) {
      return handleRouteError(error, reply);
    }
  });

  app.post<{ Body: WorkspaceBackup }>(
    '/api/v1/system/restore',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: true,
          required: ['format'],
          properties: {
            format: { type: 'string', minLength: 1, maxLength: 128 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await restoreWorkspaceBackup(
          app.db,
          app.storageDir,
          request.body,
        );
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );
}

export { installHttpAuditHook };
