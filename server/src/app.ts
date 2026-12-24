import fastifyMultipart from '@fastify/multipart';
import Fastify, {
  type FastifyInstance,
  type FastifyServerOptions,
} from 'fastify';
import { registerConnectorRoutes } from './connectors/routes.js';
import type { DataSourceInspector } from './data-sources/data-source-inspector.js';
import { registerDataSourceRoutes } from './data-sources/routes.js';
import { registerDatasetRoutes } from './datasets/routes.js';
import { MAX_DOCUMENT_SIZE_BYTES } from './datasets/storage.js';
import { openDatabase, openStorage, resolveDatabasePath } from './db/index.js';
import { registerMcpRoutes } from './mcp/routes.js';
import { registerPlatformRoutes } from './platforms/routes.js';
import { registerReportRoutes } from './reports/routes.js';
import { registerScheduleRoutes } from './schedules/routes.js';
import { TaskScheduler } from './schedules/scheduler.js';
import { ensureScheduleTables } from './schedules/schema.js';
import { registerSettingsRoutes } from './settings/routes.js';
import type { ConnectorLifecycleOverrides } from './tasks/executor.js';
import { registerTaskRoutes } from './tasks/routes.js';

export interface BuildAppOptions {
  dbPath?: string;
  storageDir?: string;
  logger?: FastifyServerOptions['logger'];
  dataSourceInspector?: DataSourceInspector;
  connectorLifecycles?: ConnectorLifecycleOverrides;
  enableScheduler?: boolean;
  schedulerTickMs?: number;
  maxConcurrentScheduledTasks?: number;
  clock?: () => Date;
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

  const clock = options.clock ?? (() => new Date());
  const scheduler = new TaskScheduler({
    db,
    storageDir: storage.storageDir,
    dataSourceInspector: options.dataSourceInspector,
    logger: app.log,
    connectorLifecycles: options.connectorLifecycles,
    tickIntervalMs: options.schedulerTickMs,
    maxConcurrentTasks: options.maxConcurrentScheduledTasks,
    clock,
  });

  app.decorate('db', db);
  app.decorate('storageDir', storage.storageDir);
  app.decorate('scheduler', scheduler);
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
  await app.register(registerReportRoutes);
  await app.register(registerTaskRoutes, {
    connectorLifecycles: options.connectorLifecycles,
    dataSourceInspector: options.dataSourceInspector,
  });
  ensureScheduleTables(db);
  await app.register(registerScheduleRoutes, {
    scheduler,
    clock,
  });

  app.addHook('onClose', async () => {
    await scheduler.stop();
  });

  if (options.enableScheduler) {
    scheduler.start();
  }

  await app.register(registerMcpRoutes);

  return app;
}
