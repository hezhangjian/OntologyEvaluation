import { buildApp } from './app.js';

const start = async () => {
  const app = await buildApp({
    enableScheduler: true,
    logger: {
      level: 'info',
      transport: {
        target: 'pino-pretty',
        options: {
          translateTime: 'yyyy-mm-dd HH:MM:ss,l',
          ignore: 'pid,hostname',
          colorize: true,
        },
      },
    },
  });

  try {
    await app.listen({ port: 15052, host: '0.0.0.0' });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

void start();
