import fastifyMultipart, { type Multipart } from '@fastify/multipart';
import Fastify, {
  type FastifyInstance,
  type FastifyServerOptions,
} from 'fastify';

declare module 'fastify' {
  interface FastifyRequest {
    isMultipart: () => boolean;
    parts: () => AsyncIterableIterator<Multipart>;
  }
}
import { registerConnectorRoutes } from './connectors/routes.js';
import { registerDatasetRoutes } from './datasets/routes.js';
import { MAX_DOCUMENT_SIZE_BYTES } from './datasets/storage.js';
import { openDatabase, openStorage, resolveDatabasePath } from './db/index.js';
import { registerPlatformRoutes } from './platforms/routes.js';
import { registerSettingsRoutes } from './settings/routes.js';

export interface BuildAppOptions {
  dbPath?: string;
  storageDir?: string;
  logger?: FastifyServerOptions['logger'];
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
  app.decorate('storageDir', storage.storageDir);
  app.addHook('onClose', async () => {
    db.$client.close();
    storage.cleanup();
  });

  await app.register(fastifyMultipart, {
    limits: {
      fileSize: MAX_DOCUMENT_SIZE_BYTES,
      files: 1,
      fields: 8,
    },
  });

  await app.register(registerSettingsRoutes);
  await app.register(registerConnectorRoutes);
  await app.register(registerPlatformRoutes);
  await app.register(registerDatasetRoutes);

  return app;
}
