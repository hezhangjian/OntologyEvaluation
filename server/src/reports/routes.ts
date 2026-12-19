import {
  ConnectorId,
  type CreateReportReq,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import {
  createReport,
  deleteReport,
  getReport,
  listReports,
} from './report-store.js';
import { ensureReportTable } from './schema.js';

const paginationQuerystringSchema = {
  type: 'object',
  properties: {
    limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
    offset: { type: 'integer', minimum: 0, default: 0 },
  },
} as const;

const reportIdParamsSchema = {
  type: 'object',
  required: ['reportId'],
  properties: {
    reportId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

const createReportBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: [
    'name',
    'platformId',
    'platformName',
    'datasetId',
    'datasetName',
  ],
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 128, pattern: '\\S' },
    evaluationName: { type: 'string', maxLength: 128 },
    platformId: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
    platformName: {
      type: 'string',
      minLength: 1,
      maxLength: 64,
      pattern: '\\S',
    },
    connectorId: { type: 'string', enum: Object.values(ConnectorId) },
    datasetId: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
    datasetName: {
      type: 'string',
      minLength: 1,
      maxLength: 64,
      pattern: '\\S',
    },
  },
} as const;

export async function registerReportRoutes(
  app: FastifyInstance,
): Promise<void> {
  ensureReportTable(app.db);

  app.get<{ Querystring: { limit: number; offset: number } }>(
    '/api/v1/reports',
    { schema: { querystring: paginationQuerystringSchema } },
    async (request) =>
      listReports(app.db, request.query.limit, request.query.offset),
  );

  app.post<{ Body: CreateReportReq }>(
    '/api/v1/reports',
    { schema: { body: createReportBodySchema } },
    async (request, reply) => {
      const created = createReport(app.db, request.body);
      return reply.code(201).send(created);
    },
  );

  app.get<{ Params: { reportId: string } }>(
    '/api/v1/reports/:reportId',
    { schema: { params: reportIdParamsSchema } },
    async (request, reply) => {
      const found = getReport(app.db, request.params.reportId);
      if (!found) {
        return reply.code(404).send({ message: 'Report not found.' });
      }
      return found;
    },
  );

  app.delete<{ Params: { reportId: string } }>(
    '/api/v1/reports/:reportId',
    { schema: { params: reportIdParamsSchema } },
    async (request, reply) => {
      if (!deleteReport(app.db, request.params.reportId)) {
        return reply.code(404).send({ message: 'Report not found.' });
      }
      return reply.code(204).send();
    },
  );
}
