import {
  ConnectorId,
  LlmProvider,
  type ClonePlatformReq,
  type CreatePlatformReq,
  type PlatformConnectionResult,
  type ProbePlatformConnectionReq,
  type UpdatePlatformReq,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { probeConnectorBinding } from '../connectors/registry.js';
import {
  buildProbeConnectorBinding,
  PlatformConfigValidationError,
} from './platform-config.js';
import {
  clonePlatform,
  createPlatform,
  deletePlatform,
  ensurePlatformTable,
  getPlatform,
  getStoredPlatform,
  listPlatforms,
  updatePlatform,
} from './platform-store.js';

const platformIdParamsSchema = {
  type: 'object',
  required: ['platformId'],
  properties: {
    platformId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

const platformIdentityFields = {
  name: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
  description: { type: 'string', maxLength: 1024 },
} as const;

const baseUrlAndApiKeyFields = {
  baseUrl: { type: 'string', minLength: 1, maxLength: 512, pattern: '\\S' },
  apiKey: { type: 'string', maxLength: 512 },
} as const;

const createUrlApiKeyConfigSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['baseUrl'],
  properties: baseUrlAndApiKeyFields,
} as const;

const updateUrlApiKeyConfigSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ...baseUrlAndApiKeyFields,
    clearApiKey: { type: 'boolean' },
  },
} as const;

const dataArtsConfigFields = {
  endpoint: { type: 'string', minLength: 1, maxLength: 512, pattern: '\\S' },
  projectId: { type: 'string', minLength: 1, maxLength: 64, pattern: '\\S' },
  workspaceId: { type: 'string', minLength: 1, maxLength: 64, pattern: '\\S' },
} as const;

const createDataArtsConfigSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['endpoint', 'projectId', 'workspaceId'],
  properties: dataArtsConfigFields,
} as const;

const updateDataArtsConfigSchema = {
  type: 'object',
  additionalProperties: false,
  properties: dataArtsConfigFields,
} as const;

const llmPromptConfigFields = {
  provider: { type: 'string', enum: Object.values(LlmProvider) },
  baseUrl: { type: 'string', minLength: 1, maxLength: 512, pattern: '\\S' },
  model: { type: 'string', minLength: 1, maxLength: 128, pattern: '\\S' },
  apiKey: { type: 'string', maxLength: 512 },
  temperature: { type: 'number', minimum: 0, maximum: 2 },
  timeoutSeconds: { type: 'integer', minimum: 5, maximum: 600 },
  systemPrompt: { type: 'string', maxLength: 16384 },
} as const;

const createLlmPromptConfigSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['baseUrl', 'model'],
  properties: llmPromptConfigFields,
} as const;

const updateLlmPromptConfigSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ...llmPromptConfigFields,
    clearApiKey: { type: 'boolean' },
  },
} as const;

const createPlatformBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name'],
  properties: {
    ...platformIdentityFields,
    connectorId: { type: 'string', enum: Object.values(ConnectorId) },
    autoOntologyConfig: createUrlApiKeyConfigSchema,
    dataArtsConfig: createDataArtsConfigSchema,
    semanticaConfig: createUrlApiKeyConfigSchema,
    llmPromptConfig: createLlmPromptConfigSchema,
  },
} as const;

const updatePlatformBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ...platformIdentityFields,
    connectorId: { type: 'string', enum: Object.values(ConnectorId) },
    clearConnector: { type: 'boolean' },
    autoOntologyConfig: updateUrlApiKeyConfigSchema,
    dataArtsConfig: updateDataArtsConfigSchema,
    semanticaConfig: updateUrlApiKeyConfigSchema,
    llmPromptConfig: updateLlmPromptConfigSchema,
  },
} as const;

const probePlatformBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['connectorId'],
  properties: {
    platformId: { type: 'string', maxLength: 32 },
    connectorId: { type: 'string', enum: Object.values(ConnectorId) },
    autoOntologyConfig: createUrlApiKeyConfigSchema,
    dataArtsConfig: createDataArtsConfigSchema,
    semanticaConfig: createUrlApiKeyConfigSchema,
    llmPromptConfig: createLlmPromptConfigSchema,
  },
} as const;

const clonePlatformBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
  },
} as const;

export async function registerPlatformRoutes(
  app: FastifyInstance,
): Promise<void> {
  ensurePlatformTable(app.db);

  app.get<{ Querystring: { limit: number; offset: number; q?: string } }>(
    '/api/v1/platforms',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
            offset: { type: 'integer', minimum: 0, default: 0 },
            q: { type: 'string', maxLength: 128 },
          },
        },
      },
    },
    async (request) =>
      listPlatforms(
        app.db,
        request.query.limit,
        request.query.offset,
        request.query.q,
      ),
  );

  app.post<{ Body: CreatePlatformReq }>(
    '/api/v1/platforms',
    { schema: { body: createPlatformBodySchema } },
    async (request, reply) => {
      try {
        return reply.code(201).send(createPlatform(app.db, request.body));
      } catch (error) {
        if (error instanceof PlatformConfigValidationError) {
          return reply.code(400).send({ message: error.message });
        }
        throw error;
      }
    },
  );

  app.post<{ Body: ProbePlatformConnectionReq }>(
    '/api/v1/platforms/connection-probes',
    { schema: { body: probePlatformBodySchema } },
    async (request, reply) => {
      try {
        const existing = request.body.platformId
          ? getStoredPlatform(app.db, request.body.platformId)
          : null;
        const binding = buildProbeConnectorBinding(request.body, existing);
        return await probeConnectorBinding(binding.connectorId, binding.config);
      } catch (error) {
        if (error instanceof PlatformConfigValidationError) {
          return reply.code(400).send({ message: error.message });
        }
        throw error;
      }
    },
  );

  app.get<{ Params: { platformId: string } }>(
    '/api/v1/platforms/:platformId',
    { schema: { params: platformIdParamsSchema } },
    async (request, reply) => {
      const found = getPlatform(app.db, request.params.platformId);
      return (
        found ?? reply.code(404).send({ message: 'Platform not found.' })
      );
    },
  );

  app.patch<{ Params: { platformId: string }; Body: UpdatePlatformReq }>(
    '/api/v1/platforms/:platformId',
    {
      schema: {
        params: platformIdParamsSchema,
        body: updatePlatformBodySchema,
      },
    },
    async (request, reply) => {
      try {
        const updated = updatePlatform(
          app.db,
          request.params.platformId,
          request.body,
        );
        return (
          updated ?? reply.code(404).send({ message: 'Platform not found.' })
        );
      } catch (error) {
        if (error instanceof PlatformConfigValidationError) {
          return reply.code(400).send({ message: error.message });
        }
        throw error;
      }
    },
  );

  app.delete<{ Params: { platformId: string } }>(
    '/api/v1/platforms/:platformId',
    { schema: { params: platformIdParamsSchema } },
    async (request, reply) => {
      if (!deletePlatform(app.db, request.params.platformId)) {
        return reply.code(404).send({ message: 'Platform not found.' });
      }
      return reply.code(204).send();
    },
  );

  app.post<{ Params: { platformId: string } }>(
    '/api/v1/platforms/:platformId/connection-tests',
    { schema: { params: platformIdParamsSchema } },
    async (request, reply) => {
      const stored = getStoredPlatform(app.db, request.params.platformId);
      if (!stored) {
        return reply.code(404).send({ message: 'Platform not found.' });
      }
      if (!stored.connectorId) {
        const result: PlatformConnectionResult = {
          ok: true,
          latencyMs: null,
          message:
            'No connector bound. Submit evaluation results via file upload, REST API, or MCP.',
        };
        return result;
      }
      return probeConnectorBinding(stored.connectorId, stored.config);
    },
  );

  app.post<{ Params: { platformId: string }; Body?: ClonePlatformReq }>(
    '/api/v1/platforms/:platformId/clones',
    {
      schema: {
        params: platformIdParamsSchema,
        body: clonePlatformBodySchema,
      },
    },
    async (request, reply) => {
      try {
        const cloned = clonePlatform(
          app.db,
          request.params.platformId,
          request.body,
        );
        if (!cloned) {
          return reply.code(404).send({ message: 'Platform not found.' });
        }
        return reply.code(201).send(cloned);
      } catch (error) {
        if (error instanceof PlatformConfigValidationError) {
          return reply.code(400).send({ message: error.message });
        }
        throw error;
      }
    },
  );
}
