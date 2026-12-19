import type { Readable } from 'node:stream';
import {
  ReportExportFormat,
  type BatchDeleteReportsReq,
  type CompareReportsReq,
  type CreateFailureDatasetReq,
  type CreateReportReq,
  type ExportReportBundleReq,
  type RegradeReportReq,
  type UpdateReportItemReviewReq,
  type UpdateReportReq,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { handleRouteError, ValidationError } from '../shared/errors.js';
import { sendFileDownload } from '../shared/http-utils.js';
import { getAnalyticsOverview } from './analytics.js';
import { createFailureDatasetFromReport } from './failure-dataset.js';
import { compareReports } from './report-compare.js';
import {
  buildReportBundle,
  exportSingleReportFile,
  importReportsFromUploadedFile,
} from './report-io.js';
import {
  regradeReport,
  updateReportItemReview,
  updateReportMetadata,
} from './report-review.js';
import {
  batchDeleteReports,
  createDirectReport,
  deleteReport,
  getReport,
  listReports,
} from './report-store.js';
import { ensureReportTable } from './schema.js';

const MAX_REPORT_IMPORT_BYTES = 10 * 1024 * 1024;
const VALID_EXPORT_FORMATS = new Set<string>(Object.values(ReportExportFormat));

const reportListQuerystringSchema = {
  type: 'object',
  properties: {
    limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
    offset: { type: 'integer', minimum: 0, default: 0 },
    q: { type: 'string', maxLength: 128 },
  },
} as const;

const reportIdParamsSchema = {
  type: 'object',
  required: ['reportId'],
  properties: {
    reportId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

const reportItemParamsSchema = {
  type: 'object',
  required: ['reportId', 'qaPairId'],
  properties: {
    reportId: { type: 'string', minLength: 1, maxLength: 32 },
    qaPairId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

async function readBoundedStreamBuffer(
  stream: Readable & { truncated?: boolean },
  maxBytes: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > maxBytes) {
      stream.destroy();
      throw new ValidationError('Uploaded report file exceeds 10 MB limit.');
    }
    chunks.push(buf);
  }
  if (stream.truncated || totalBytes > maxBytes) {
    throw new ValidationError('Uploaded report file exceeds 10 MB limit.');
  }
  return Buffer.concat(chunks, totalBytes);
}

export async function registerReportRoutes(
  app: FastifyInstance,
): Promise<void> {
  ensureReportTable(app.db);

  app.get('/api/v1/analytics/overview', async (_request, reply) => {
    try {
      return getAnalyticsOverview(app.db);
    } catch (error) {
      return handleRouteError(error, reply);
    }
  });

  app.get<{ Querystring: { limit: number; offset: number; q?: string } }>(
    '/api/v1/reports',
    { schema: { querystring: reportListQuerystringSchema } },
    async (request, reply) => {
      try {
        return listReports(
          app.db,
          request.query.limit,
          request.query.offset,
          request.query.q,
        );
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.post<{ Body: CreateReportReq }>(
    '/api/v1/reports',
    {
      schema: {
        body: {
          type: 'object',
          required: ['name'],
          properties: {
            name: {
              type: 'string',
              minLength: 1,
              maxLength: 128,
              pattern: '\\S',
            },
            evaluationName: { type: 'string', maxLength: 128 },
            datasetId: { type: 'string', maxLength: 32 },
            datasetName: { type: 'string', maxLength: 64 },
            platformId: { type: 'string', maxLength: 32 },
            platformName: { type: 'string', maxLength: 64 },
            connectorId: { type: ['string', 'null'] },
            modelingSummary: { type: 'string', maxLength: 4000 },
            ontologyFileName: { type: 'string', maxLength: 128 },
            ontologyText: { type: 'string', maxLength: 524288 },
            sourceDocumentNames: {
              type: 'array',
              maxItems: 100,
              items: { type: 'string', maxLength: 255 },
            },
            qualityGate: { type: ['object', 'null'] },
            items: { type: 'array', maxItems: 1000 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const created = await createDirectReport(app.db, request.body);
        return reply.code(201).send(created);
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.post<{ Body: BatchDeleteReportsReq }>(
    '/api/v1/reports/batch-delete',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['reportIds'],
          properties: {
            reportIds: {
              type: 'array',
              minItems: 1,
              maxItems: 200,
              items: { type: 'string', minLength: 1, maxLength: 32 },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return batchDeleteReports(app.db, request.body);
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.post('/api/v1/reports/imports', async (request, reply) => {
    if (!request.isMultipart()) {
      return reply
        .code(400)
        .send({ message: 'Expected multipart/form-data request.' });
    }
    try {
      let fileBuffer: Buffer | null = null;
      let fileName = '';
      const fields: Record<string, string> = {};

      for await (const part of request.parts()) {
        if (part.type === 'file') {
          if (part.fieldname !== 'file' || fileBuffer !== null) {
            part.file.resume();
            throw new ValidationError(
              "Multipart import must provide a single 'file' field.",
            );
          }
          fileName = part.filename;
          fileBuffer = await readBoundedStreamBuffer(
            part.file,
            MAX_REPORT_IMPORT_BYTES,
          );
        } else {
          fields[part.fieldname] = String(part.value ?? '').trim();
        }
      }

      if (!fileBuffer) {
        throw new ValidationError("Multipart field 'file' is required.");
      }

      const imported = await importReportsFromUploadedFile(app.db, {
        fileName,
        content: fileBuffer,
        name: fields.name || undefined,
        platformName: fields.platformName || undefined,
        datasetId: fields.datasetId || undefined,
        datasetName: fields.datasetName || undefined,
        regrade: fields.regrade === 'true',
      });
      return reply.code(201).send(imported);
    } catch (error) {
      return handleRouteError(error, reply);
    }
  });

  app.post<{ Body: CompareReportsReq }>(
    '/api/v1/reports/comparisons',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['reportIds'],
          properties: {
            reportIds: {
              type: 'array',
              minItems: 2,
              maxItems: 6,
              items: { type: 'string', minLength: 1, maxLength: 32 },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return compareReports(app.db, request.body.reportIds);
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.post<{ Body: ExportReportBundleReq }>(
    '/api/v1/reports/bundle-exports',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['reportIds'],
          properties: {
            reportIds: {
              type: 'array',
              minItems: 1,
              maxItems: 50,
              items: { type: 'string', minLength: 1, maxLength: 32 },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return buildReportBundle(app.db, request.body.reportIds);
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.get<{ Params: { reportId: string } }>(
    '/api/v1/reports/:reportId',
    { schema: { params: reportIdParamsSchema } },
    async (request, reply) => {
      try {
        return getReport(app.db, request.params.reportId);
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.get<{
    Params: { reportId: string };
    Querystring: { format?: string };
  }>(
    '/api/v1/reports/:reportId/exports',
    { schema: { params: reportIdParamsSchema } },
    async (request, reply) => {
      try {
        const rawFmt = (request.query.format ?? 'json').trim().toLowerCase();
        if (!VALID_EXPORT_FORMATS.has(rawFmt)) {
          throw new ValidationError(
            "Query parameter 'format' must be one of: json, markdown, csv, html.",
          );
        }
        const file = exportSingleReportFile(
          app.db,
          request.params.reportId,
          rawFmt as ReportExportFormat,
        );
        return sendFileDownload(reply, file);
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.patch<{ Params: { reportId: string }; Body: UpdateReportReq }>(
    '/api/v1/reports/:reportId',
    {
      schema: {
        params: reportIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: {
              type: 'string',
              minLength: 1,
              maxLength: 128,
              pattern: '\\S',
            },
            notes: { type: 'string', maxLength: 4000 },
            tags: {
              type: 'array',
              maxItems: 20,
              items: { type: 'string', maxLength: 32 },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return updateReportMetadata(
          app.db,
          request.params.reportId,
          request.body,
        );
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.patch<{
    Params: { reportId: string; qaPairId: string };
    Body: UpdateReportItemReviewReq;
  }>(
    '/api/v1/reports/:reportId/items/:qaPairId',
    {
      schema: {
        params: reportItemParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            beforeStatus: { type: 'string' },
            beforeScore: { type: 'number', minimum: 0, maximum: 1 },
            afterStatus: { type: 'string' },
            afterScore: { type: 'number', minimum: 0, maximum: 1 },
            reviewNote: { type: 'string', maxLength: 2000 },
            humanReviewed: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return updateReportItemReview(
          app.db,
          request.params.reportId,
          request.params.qaPairId,
          request.body,
        );
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.delete<{ Params: { reportId: string } }>(
    '/api/v1/reports/:reportId',
    { schema: { params: reportIdParamsSchema } },
    async (request, reply) => {
      try {
        deleteReport(app.db, request.params.reportId);
        return reply.code(204).send();
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.post<{ Params: { reportId: string }; Body?: RegradeReportReq }>(
    '/api/v1/reports/:reportId/regrades',
    {
      schema: {
        params: reportIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            onlyFallback: { type: 'boolean' },
            preserveHumanReviewed: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await regradeReport(
          app.db,
          request.params.reportId,
          request.body,
        );
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.post<{ Params: { reportId: string }; Body?: CreateFailureDatasetReq }>(
    '/api/v1/reports/:reportId/failure-datasets',
    {
      schema: {
        params: reportIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: {
              type: 'string',
              minLength: 1,
              maxLength: 32,
              pattern: '\\S',
            },
            mode: { type: 'string' },
            includeSourceDocuments: { type: 'boolean' },
            qaPairIds: {
              type: 'array',
              maxItems: 500,
              items: { type: 'string', maxLength: 32 },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const created = await createFailureDatasetFromReport(
          app.db,
          app.storageDir,
          request.params.reportId,
          request.body,
        );
        return reply.code(201).send(created);
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );
}
