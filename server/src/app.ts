import fastifyMultipart from '@fastify/multipart';
import Fastify, {
  type FastifyInstance,
  type FastifyServerOptions,
} from 'fastify';
import { registerMockConnectorRoutes } from './connectors/mock/mock-routes.js';
import { registerConnectorRoutes } from './connectors/routes.js';
import type { DataSourceInspector } from './data-sources/data-source-inspector.js';
import { registerDataSourceRoutes } from './data-sources/routes.js';
import { registerDatasetRoutes } from './datasets/routes.js';
import { MAX_DOCUMENT_SIZE_BYTES } from './datasets/storage.js';
import { openDatabase, openStorage, resolveDatabasePath } from './db/index.js';
import { registerMcpRoutes } from './mcp/routes.js';
import { registerOntologyRoutes } from './ontology/routes.js';
import { registerPlatformRoutes } from './platforms/routes.js';
import { registerReportRoutes } from './reports/routes.js';
import { registerSettingsRoutes } from './settings/routes.js';
import {
  installHttpAuditHook,
  registerSystemRoutes,
} from './system/routes.js';
import type { ConnectorLifecycleOverrides } from './tasks/executor.js';
import { registerTaskRoutes } from './tasks/routes.js';

export interface BuildAppOptions {
  dbPath?: string;
  storageDir?: string;
  logger?: FastifyServerOptions['logger'];
  dataSourceInspector?: DataSourceInspector;
  connectorLifecycles?: ConnectorLifecycleOverrides;
}

export async function buildApp(
  options: BuildAppOptions = {},
): Promise<FastifyInstance> {
  const dbPath = options.dbPath ?? resolveDatabasePath();
  const db = openDatabase(dbPath);
  const storage = openStorage(dbPath, options.storageDir);

  const app = Fastify({
    logger: options.logger ?? false,
  });

  app.decorate('db', db);
  app.decorate('dbPath', dbPath);
  app.decorate('storageDir', storage.storageDir);
  installHttpAuditHook(app);
  app.addHook('onClose', async () => {
    db.$client.close();
    storage.cleanup();
  });

  await app.register(fastifyMultipart, {
    limits: {
      fileSize: MAX_DOCUMENT_SIZE_BYTES,
      files: 2,
      fields: 12,
    },
  });

  await app.register(registerSettingsRoutes);
  await app.register(registerConnectorRoutes);
  await app.register(registerDataSourceRoutes, {
    inspector: options.dataSourceInspector,
  });
  await app.register(registerPlatformRoutes);
  await app.register(registerDatasetRoutes);
  await app.register(registerOntologyRoutes);
  await app.register(registerReportRoutes);
  await app.register(registerTaskRoutes, {
    connectorLifecycles: options.connectorLifecycles,
  });
  await app.register(registerSystemRoutes);
  await app.register(registerMcpRoutes);
  if (process.env.OE_ENABLE_MOCK_PLATFORMS !== 'false') {
    await app.register(registerMockConnectorRoutes);
  }

  return app;
}
