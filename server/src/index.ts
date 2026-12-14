import Fastify from 'fastify';
import { registerConnectorRoutes } from './connectors/routes.js';
import { registerDatasetRoutes } from './datasets/routes.js';
import { openDatabase } from './db/index.js';
import { registerPlatformRoutes } from './platforms/routes.js';
import { registerSettingsRoutes } from './settings/routes.js';

const db = openDatabase();

const app = Fastify({
  logger: {
    level: 'info',
    transport: {
      target: 'pino-pretty',
      options: {
        translateTime: 'yyyy-mm-dd HH:MM:ss,l',
        ignore: 'pid,hostname',
        colorize: true
      }
    }
  }
});

app.decorate('db', db);
app.addHook('onClose', async () => {
  db.$client.close();
});

const start = async () => {
  try {
    await app.register(registerSettingsRoutes);
    await app.register(registerConnectorRoutes);
    await app.register(registerPlatformRoutes);
    await app.register(registerDatasetRoutes);
    await app.listen({port: 15052, host: '0.0.0.0'});
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

void start();
