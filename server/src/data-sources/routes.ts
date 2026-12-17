import {
  DataSourceType,
  type CreateDataSourceReq,
  type TestDataSourceReq,
  type UpdateDataSourceReq,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import {
  buildTestDataSourceBinding,
  DataSourceConfigValidationError,
} from './data-source-config.js';
import {
  DataSourceConnectionError,
  defaultDataSourceInspector,
  type DataSourceInspector,
} from './data-source-inspector.js';
import {
  createDataSource,
  DataSourceInUseError,
  deleteDataSource,
  ensureDataSourceTable,
  getDataSource,
  getStoredDataSource,
  listDataSources,
  updateDataSource,
} from './data-source-store.js';

const dataSourceIdParamsSchema = {
  type: 'object',
  required: ['dataSourceId'],
  properties: {
    dataSourceId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

const dataSourceIdentityFields = {
  name: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
  description: { type: 'string', maxLength: 1024 },
} as const;

const relationalConfigFields = {
  host: { type: 'string', minLength: 1, maxLength: 255, pattern: '\\S' },
  port: { type: 'integer', minimum: 1, maximum: 65535 },
  database: { type: 'string', minLength: 1, maxLength: 128, pattern: '\\S' },
  username: { type: 'string', minLength: 1, maxLength: 128, pattern: '\\S' },
  password: { type: 'string', maxLength: 512 },
} as const;

const createRelationalConfigSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['host', 'database', 'username'],
  properties: relationalConfigFields,
} as const;

const updateRelationalConfigSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ...relationalConfigFields,
    clearPassword: { type: 'boolean' },
  },
} as const;

const createDataSourceBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'type'],
  properties: {
    ...dataSourceIdentityFields,
    type: { type: 'string', enum: Object.values(DataSourceType) },
    postgresqlConfig: createRelationalConfigSchema,
    mysqlConfig: createRelationalConfigSchema,
  },
} as const;

const updateDataSourceBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ...dataSourceIdentityFields,
    type: { type: 'string', enum: Object.values(DataSourceType) },
    postgresqlConfig: updateRelationalConfigSchema,
    mysqlConfig: updateRelationalConfigSchema,
  },
} as const;

const testDataSourceBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['type'],
  properties: {
    dataSourceId: { type: 'string', minLength: 1, maxLength: 32 },
    useStoredPassword: { type: 'boolean' },
    type: { type: 'string', enum: Object.values(DataSourceType) },
    postgresqlConfig: createRelationalConfigSchema,
    mysqlConfig: createRelationalConfigSchema,
  },
} as const;

export interface RegisterDataSourceRoutesOptions {
  inspector?: DataSourceInspector;
}

export async function registerDataSourceRoutes(
  app: FastifyInstance,
  options: RegisterDataSourceRoutesOptions = {},
): Promise<void> {
  ensureDataSourceTable(app.db);
  const inspector = options.inspector ?? defaultDataSourceInspector;

  app.get<{ Querystring: { limit: number; offset: number } }>(
    '/api/v1/data-sources',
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
      listDataSources(app.db, request.query.limit, request.query.offset),
  );

  app.post<{ Body: CreateDataSourceReq }>(
    '/api/v1/data-sources',
    { schema: { body: createDataSourceBodySchema } },
    async (request, reply) => {
      try {
        return reply.code(201).send(createDataSource(app.db, request.body));
      } catch (error) {
        if (error instanceof DataSourceConfigValidationError) {
          return reply.code(400).send({ message: error.message });
        }
        throw error;
      }
    },
  );

  app.post<{ Body: TestDataSourceReq }>(
    '/api/v1/data-sources/test',
    { schema: { body: testDataSourceBodySchema } },
    async (request, reply) => {
      try {
        const stored = request.body.dataSourceId
          ? getStoredDataSource(app.db, request.body.dataSourceId)
          : null;
        const binding = buildTestDataSourceBinding(request.body, stored);
        await inspector.testConnection(binding);
        return { ok: true };
      } catch (error) {
        if (error instanceof DataSourceConfigValidationError) {
          return reply.code(400).send({ message: error.message });
        }
        if (error instanceof DataSourceConnectionError) {
          return reply.code(502).send({ message: error.message });
        }
        return reply
          .code(502)
          .send({ message: 'Failed to connect to data source.' });
      }
    },
  );

  app.get<{ Params: { dataSourceId: string } }>(
    '/api/v1/data-sources/:dataSourceId',
    { schema: { params: dataSourceIdParamsSchema } },
    async (request, reply) => {
      const found = getDataSource(app.db, request.params.dataSourceId);
      return (
        found ?? reply.code(404).send({ message: 'Data source not found.' })
      );
    },
  );

  app.patch<{ Params: { dataSourceId: string }; Body: UpdateDataSourceReq }>(
    '/api/v1/data-sources/:dataSourceId',
    {
      schema: {
        params: dataSourceIdParamsSchema,
        body: updateDataSourceBodySchema,
      },
    },
    async (request, reply) => {
      try {
        const updated = updateDataSource(
          app.db,
          request.params.dataSourceId,
          request.body,
        );
        return (
          updated ?? reply.code(404).send({ message: 'Data source not found.' })
        );
      } catch (error) {
        if (error instanceof DataSourceConfigValidationError) {
          return reply.code(400).send({ message: error.message });
        }
        throw error;
      }
    },
  );

  app.delete<{ Params: { dataSourceId: string } }>(
    '/api/v1/data-sources/:dataSourceId',
    { schema: { params: dataSourceIdParamsSchema } },
    async (request, reply) => {
      try {
        if (!deleteDataSource(app.db, request.params.dataSourceId)) {
          return reply.code(404).send({ message: 'Data source not found.' });
        }
        return reply.code(204).send();
      } catch (error) {
        if (error instanceof DataSourceInUseError) {
          return reply.code(409).send({ message: error.message });
        }
        throw error;
      }
    },
  );

  app.get<{ Params: { dataSourceId: string } }>(
    '/api/v1/data-sources/:dataSourceId/tables',
    { schema: { params: dataSourceIdParamsSchema } },
    async (request, reply) => {
      const stored = getStoredDataSource(app.db, request.params.dataSourceId);
      if (!stored) {
        return reply.code(404).send({ message: 'Data source not found.' });
      }

      try {
        const items = await inspector.listTables(stored);
        return { items };
      } catch (error) {
        if (error instanceof DataSourceConnectionError) {
          return reply.code(502).send({ message: error.message });
        }
        return reply
          .code(502)
          .send({ message: 'Failed to list tables from data source.' });
      }
    },
  );
}
