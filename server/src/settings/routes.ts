import type { FastifyInstance } from 'fastify';
import {
  ensureSystemSettingsTable,
  readLlmSettings,
  saveLlmSettings,
  validateUpdateLlmSettingsReq,
} from './llm-store.js';

export async function registerSettingsRoutes(
  app: FastifyInstance,
): Promise<void> {
  ensureSystemSettingsTable(app.db);

  app.get('/api/v1/settings/llm', async () => {
    return readLlmSettings(app.db);
  });

  app.put('/api/v1/settings/llm', async (request, reply) => {
    const validation = validateUpdateLlmSettingsReq(request.body);
    if (!validation.ok) {
      return reply.code(400).send({ message: validation.message });
    }

    return saveLlmSettings(app.db, validation.value);
  });
}
