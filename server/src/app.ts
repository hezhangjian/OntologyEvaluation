import Fastify, { type FastifyInstance } from "fastify";
import { closeDb, getDb } from "./db/index.js";
import { registerApiRoutes } from "./routes/api-routes.js";
import { MAX_BODY_BYTES } from "./routes/http-helpers.js";
import { registerMcpRoutes } from "./routes/mcp-routes.js";
import { registerMockPlatformRoutes } from "./routes/mock-platform-routes.js";
import { registerSettingsRoutes } from "./settings/routes.js";

export async function buildApp(options?: {
  logger?: boolean;
}): Promise<FastifyInstance> {
  const app = Fastify({
    bodyLimit: MAX_BODY_BYTES,
    logger:
      options?.logger === false
        ? false
        : {
            level: "info",
            transport: {
              target: "pino-pretty",
              options: {
                translateTime: "yyyy-mm-dd HH:MM:ss,l",
                ignore: "pid,hostname",
                colorize: true,
              },
            },
          },
  });

  // Allow empty JSON bodies on POST endpoints with optional request payloads
  app.addContentTypeParser(
    "application/json",
    { parseAs: "string", bodyLimit: MAX_BODY_BYTES },
    (_req, body, done) => {
      const text = typeof body === "string" ? body.trim() : "";
      if (!text) {
        done(null, undefined);
        return;
      }
      try {
        done(null, JSON.parse(text));
      } catch (err) {
        done(err as Error, undefined);
      }
    },
  );

  // Accept raw multipart/form-data buffers for built-in Web FormData parsing
  app.addContentTypeParser(
    "multipart/form-data",
    { parseAs: "buffer", bodyLimit: MAX_BODY_BYTES },
    (_req, body, done) => {
      done(null, body);
    },
  );

  const db = getDb();
  app.decorate("db", db);
  app.addHook("onClose", async () => {
    closeDb();
  });

  app.get("/api/v1/health", async () => ({ ok: true }));

  await registerApiRoutes(app);
  await registerSettingsRoutes(app);
  await registerMcpRoutes(app);
  await registerMockPlatformRoutes(app);

  return app;
}
