import {
  LlmProvider,
  type CalibrateJudgeReq,
  type ListLlmModelsReq,
  type UpdateJudgeSettingsReq,
  type UpdateLlmSettingsReq,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { handleRouteError } from '../shared/errors.js';
import { assertSafeOutboundUrl } from '../shared/url-guard.js';
import {
  calibrateJudgeCase,
  readJudgeSettings,
  saveJudgeSettings,
  testJudgeConnection,
} from './judge-store.js';
import {
  fetchLlmModels,
  isSameHttpOrigin,
  UpstreamLlmModelsError,
} from './llm-models.js';
import {
  ensureSystemSettingTable,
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
  additionalProperties: false,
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
  additionalProperties: false,
  required: ['provider', 'baseUrl'],
  properties: {
    ...llmConnectionFields,
    useStoredApiKey: { type: 'boolean' },
  },
} as const;

const updateJudgeSettingsBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['enabled'],
  properties: {
    enabled: { type: 'boolean' },
  },
} as const;

const calibrateJudgeBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['question', 'answer', 'afterAnswer'],
  properties: {
    question: { type: 'string', minLength: 1, maxLength: 4096, pattern: '\\S' },
    answer: { type: 'string', minLength: 1, maxLength: 8192, pattern: '\\S' },
    beforeAnswer: { type: 'string', maxLength: 8192 },
    afterAnswer: {
      type: 'string',
      minLength: 1,
      maxLength: 8192,
      pattern: '\\S',
    },
    gradingRubric: { type: 'string', maxLength: 2048 },
  },
} as const;

export async function registerSettingsRoutes(
  app: FastifyInstance,
): Promise<void> {
  ensureSystemSettingTable(app.db);

  app.get('/api/v1/settings/llm', async () => readLlmSettings(app.db));

  app.put<{ Body: UpdateLlmSettingsReq }>(
    '/api/v1/settings/llm',
    { schema: { body: updateLlmSettingsBodySchema } },
    async (request, reply) => {
      try {
        assertSafeOutboundUrl(request.body.baseUrl.trim(), 'baseUrl');
        return saveLlmSettings(app.db, request.body);
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.post<{ Body: ListLlmModelsReq }>(
    '/api/v1/settings/llm/list-models',
    { schema: { body: listLlmModelsBodySchema } },
    async (request, reply) => {
      const baseUrl = request.body.baseUrl.trim();
      try {
        assertSafeOutboundUrl(baseUrl, 'baseUrl');
      } catch (error) {
        return handleRouteError(error, reply);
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
      try {
        return saveJudgeSettings(app.db, request.body);
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.post('/api/v1/settings/judge/tests', async (_request, reply) => {
    try {
      return await testJudgeConnection(app.db);
    } catch (error) {
      return handleRouteError(error, reply);
    }
  });

  app.post<{ Body: CalibrateJudgeReq }>(
    '/api/v1/settings/judge/calibrations',
    { schema: { body: calibrateJudgeBodySchema } },
    async (request, reply) => {
      try {
        return await calibrateJudgeCase(app.db, request.body);
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );
}
