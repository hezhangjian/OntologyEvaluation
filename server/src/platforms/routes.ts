import type {
  CreatePlatformReq,
  UpdatePlatformReq,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { ConnectorConfigValidationError } from '../connectors/config-schema.js';
import {
  createPlatform,
  deletePlatform,
  ensurePlatformsTable,
  getPlatform,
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

const platformConfigSchema = {
  type: 'object',
  additionalProperties: { type: 'string', maxLength: 512 },
} as const;

const createPlatformBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'connectorId'],
  properties: {
    ...platformIdentityFields,
    connectorId: {
      type: 'string',
      minLength: 1,
      maxLength: 32,
      pattern: '\\S',
    },
    config: platformConfigSchema,
  },
} as const;

const updatePlatformBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ...platformIdentityFields,
    config: platformConfigSchema,
    clearSecrets: {
      type: 'array',
      maxItems: 32,
      items: { type: 'string', minLength: 1, maxLength: 64 },
    },
  },
} as const;

export async function registerPlatformRoutes(
  app: FastifyInstance,
): Promise<void> {
  ensurePlatformsTable(app.db);

  app.get<{ Querystring: { limit: number; offset: number } }>(
    '/api/v1/platforms',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: {
            limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
            offset: { type: 'integer', minimum: 0, default: 0 },
          },
        },
      },
    },
    async (request) =>
      listPlatforms(app.db, request.query.limit, request.query.offset),
  );

  app.post<{ Body: CreatePlatformReq }>(
    '/api/v1/platforms',
    { schema: { body: createPlatformBodySchema } },
    async (request, reply) => {
      try {
        return reply.code(201).send(createPlatform(app.db, request.body));
      } catch (error) {
        if (error instanceof ConnectorConfigValidationError) {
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
      const platform = getPlatform(app.db, request.params.platformId);
      return (
        platform ?? reply.code(404).send({ message: 'Platform not found.' })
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
        if (error instanceof ConnectorConfigValidationError) {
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
}
