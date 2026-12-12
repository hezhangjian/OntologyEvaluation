import {
  LlmProvider,
  type ListLlmModelsReq,
  type UpdateJudgeSettingsReq,
  type UpdateLlmSettingsReq,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import {
  readJudgeSettings,
  saveJudgeSettings,
  testJudgeSettings,
  validateUpdateJudgeSettingsReq,
} from './judge-store.js';
import {
  fetchLlmModels,
  isSameHttpOrigin,
  UpstreamLlmModelsError,
} from './llm-models.js';
import {
  ensureSystemSettingsTable,
  isValidHttpUrl,
  readLlmSettings,
  readStoredLlmSettings,
  saveLlmSettings,
} from './llm-store.js';

const llmConnectionFields = {
  provider: { type: 'string', enum: Object.values(LlmProvider) },
  baseUrl: { type: 'string', minLength: 1, maxLength: 512, pattern: '\\S' },
  apiKey: { type: 'string', maxLength: 512 },
} as const;

const updateLlmSettingsBodySchema = {
  type: 'object',
  required: ['provider', 'baseUrl', 'model'],
  properties: {
    ...llmConnectionFields,
    model: { type: 'string', minLength: 1, maxLength: 128, pattern: '\\S' },
    clearApiKey: { type: 'boolean' },
    temperature: { type: 'number', minimum: 0, maximum: 2 },
    timeoutSeconds: { type: 'integer', minimum: 1, maximum: 600 },
  },
} as const;

const listLlmModelsBodySchema = {
  type: 'object',
  required: ['provider', 'baseUrl'],
  properties: {
    ...llmConnectionFields,
    useStoredApiKey: { type: 'boolean' },
  },
} as const;

const updateJudgeSettingsBodySchema = {
  type: 'object',
  required: ['enabled'],
  properties: {
    enabled: { type: 'boolean' },
  },
} as const;

export async function registerSettingsRoutes(
  app: FastifyInstance,
): Promise<void> {
  ensureSystemSettingsTable(app.db);

  app.get('/api/v1/settings/llm', async () => readLlmSettings(app.db));

  app.put<{ Body: UpdateLlmSettingsReq }>(
    '/api/v1/settings/llm',
    { schema: { body: updateLlmSettingsBodySchema } },
    async (request, reply) => {
      if (!isValidHttpUrl(request.body.baseUrl.trim())) {
        return reply
          .code(400)
          .send({ message: 'baseUrl must be a valid HTTP or HTTPS URL.' });
      }
      return saveLlmSettings(app.db, request.body);
    },
  );

  app.post<{ Body: ListLlmModelsReq }>(
    '/api/v1/settings/llm/list-models',
    { schema: { body: listLlmModelsBodySchema } },
    async (request, reply) => {
      const baseUrl = request.body.baseUrl.trim();
      if (!isValidHttpUrl(baseUrl)) {
        return reply
          .code(400)
          .send({ message: 'baseUrl must be a valid HTTP or HTTPS URL.' });
      }

      const trimmedApiKey = request.body.apiKey?.trim() ?? '';
      let resolvedApiKey = '';
      if (trimmedApiKey.length > 0) {
        resolvedApiKey = trimmedApiKey;
      } else if (request.body.useStoredApiKey !== false) {
        const stored = readStoredLlmSettings(app.db);
        if (stored.apiKey && isSameHttpOrigin(baseUrl, stored.baseUrl)) {
          resolvedApiKey = stored.apiKey;
        }
      }

      try {
        const items = await fetchLlmModels({
          provider: request.body.provider,
          baseUrl,
          apiKey: resolvedApiKey,
        });
        return { items };
      } catch (error) {
        if (error instanceof UpstreamLlmModelsError) {
          return reply.code(502).send({ message: error.message });
        }
        return reply
          .code(502)
          .send({ message: 'Failed to fetch available models.' });
      }
    },
  );

  app.get('/api/v1/settings/judge', async () => readJudgeSettings(app.db));

  app.put<{ Body: UpdateJudgeSettingsReq }>(
    '/api/v1/settings/judge',
    { schema: { body: updateJudgeSettingsBodySchema } },
    async (request, reply) => {
      const validation = validateUpdateJudgeSettingsReq(app.db, request.body);
      if (!validation.ok) {
        return reply.code(400).send({ message: validation.message });
      }
      return saveJudgeSettings(app.db, validation.value);
    },
  );

  app.post('/api/v1/settings/judge/tests', async (_request, reply) => {
    const result = await testJudgeSettings(app.db);
    if (!result.ok) {
      return reply.code(400).send({ message: result.message });
    }
    return result.value;
  });
}
