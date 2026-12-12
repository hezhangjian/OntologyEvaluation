import type {
  CreateDatasetReq,
  UpdateDatasetReq,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import {
  createDataset,
  deleteDataset,
  ensureDatasetsTable,
  getDataset,
  listDatasets,
  updateDataset,
} from './dataset-store.js';

const datasetIdParamsSchema = {
  type: 'object',
  required: ['datasetId'],
  properties: {
    datasetId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

const datasetFields = {
  name: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
  description: { type: 'string', maxLength: 1024 },
} as const;

export async function registerDatasetRoutes(
  app: FastifyInstance,
): Promise<void> {
  ensureDatasetsTable(app.db);

  app.get<{ Querystring: { limit: number; offset: number } }>(
    '/api/v1/datasets',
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
      listDatasets(app.db, request.query.limit, request.query.offset),
  );

  app.post<{ Body: CreateDatasetReq }>(
    '/api/v1/datasets',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name'],
          properties: datasetFields,
        },
      },
    },
    async (request, reply) =>
      reply.code(201).send(createDataset(app.db, request.body)),
  );

  app.get<{ Params: { datasetId: string } }>(
    '/api/v1/datasets/:datasetId',
    { schema: { params: datasetIdParamsSchema } },
    async (request, reply) => {
      const dataset = getDataset(app.db, request.params.datasetId);
      return dataset ?? reply.code(404).send({ message: 'Dataset not found.' });
    },
  );

  app.patch<{ Params: { datasetId: string }; Body: UpdateDatasetReq }>(
    '/api/v1/datasets/:datasetId',
    {
      schema: {
        params: datasetIdParamsSchema,
        body: { type: 'object', properties: datasetFields },
      },
    },
    async (request, reply) => {
      const updated = updateDataset(
        app.db,
        request.params.datasetId,
        request.body,
      );
      return updated ?? reply.code(404).send({ message: 'Dataset not found.' });
    },
  );

  app.delete<{ Params: { datasetId: string } }>(
    '/api/v1/datasets/:datasetId',
    { schema: { params: datasetIdParamsSchema } },
    async (request, reply) => {
      if (!deleteDataset(app.db, request.params.datasetId)) {
        return reply.code(404).send({ message: 'Dataset not found.' });
      }
      return reply.code(204).send();
    },
  );
}
