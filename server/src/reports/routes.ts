import type { Readable } from 'node:stream';
import {
  ReportExportFormat,
  type BatchDeleteReportsReq,
  type CreateFailureDatasetReq,
  type CreateReportReq,
  type ExportReportsReq,
  type RegradeReportReq,
  type UpdateReportItemReviewReq,
  type UpdateReportReq,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { handleRouteError, ValidationError } from '../shared/errors.js';
import { sendFileDownload } from '../shared/http-utils.js';
import { getAnalyticsOverview } from './analytics.js';
import { ReportNotFoundError, ReportValidationError } from './errors.js';
import { createFailureDatasetFromReport } from './failure-dataset.js';
import {
  MAX_REPORT_IMPORT_COUNT,
  MAX_REPORT_IMPORT_FILE_BYTES,
  buildReportJsonFileName,
  buildReportSnapshot,
  exportReportsZip,
  exportSingleReportFile,
  parseReportImportFile,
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
  importReportsBatch,
  listReports,
} from './report-store.js';
import { ensureReportTable } from './schema.js';

const reportListQuerystringSchema = {
  type: 'object',
  properties: {
    limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
    offset: { type: 'integer', minimum: 0, default: 0 },
    q: { type: 'string', maxLength: 120 },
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

const exportReportsBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['reportIds'],
  properties: {
    reportIds: {
      type: 'array',
      minItems: 1,
      maxItems: MAX_REPORT_IMPORT_COUNT,
      items: {
        type: 'string',
        minLength: 1,
        maxLength: 32,
        pattern: '\\S',
      },
    },
  },
} as const;

const VALID_EXPORT_FORMATS = new Set<string>(Object.values(ReportExportFormat));

function isMultipartLimitError(
  error: unknown,
): error is Error & { code: string } {
  return (
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string' &&
    error.code.startsWith('FST_REQ_FILE_TOO_LARGE')
  );
}

function isMultipartProtocolError(
  error: unknown,
): error is Error & { code: string } {
  return (
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string' &&
    (error.code.startsWith('FST_FILES_LIMIT') ||
      error.code.startsWith('FST_PARTS_LIMIT') ||
      error.code.startsWith('FST_FIELDS_LIMIT') ||
      error.code.startsWith('FST_INVALID_MULTIPART_CONTENT_TYPE'))
  );
}

function handleReportRouteError(error: unknown, reply: FastifyReply) {
  if (error instanceof ReportNotFoundError) {
    return reply.code(404).send({ message: error.message });
  }
  if (error instanceof ReportValidationError) {
    return reply.code(400).send({ message: error.message });
  }
  if (isMultipartLimitError(error)) {
    return reply
      .code(400)
      .send({ message: 'Uploaded file exceeds maximum allowed size.' });
  }
  if (isMultipartProtocolError(error)) {
    return reply.code(400).send({ message: error.message });
  }
  return handleRouteError(error, reply);
}

async function readBoundedStreamBuffer(
  stream: Readable & { truncated?: boolean },
  maxBytes: number,
  exceedMessage: string,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > maxBytes) {
      stream.destroy();
      throw new ReportValidationError(exceedMessage);
    }
    chunks.push(buf);
  }

  if (stream.truncated || totalBytes > maxBytes) {
    throw new ReportValidationError(exceedMessage);
  }

  return Buffer.concat(chunks, totalBytes);
}

function buildContentDisposition(fileName: string): string {
  const asciiFallback =
    fileName
      .replace(/[^\x20-\x7E]+/g, '_')
      .replace(/["\\;]/g, '_')
      .trim() || 'report';
  const utf8Name = encodeURIComponent(fileName);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Name}`;
}

export async function registerReportRoutes(
  app: FastifyInstance,
): Promise<void> {
  ensureReportTable(app.db);

  app.get('/api/v1/analytics/overview', async (_request, reply) => {
    try {
      return getAnalyticsOverview(app.db);
    } catch (error) {
      return handleReportRouteError(error, reply);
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
        return handleReportRouteError(error, reply);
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
        return handleReportRouteError(error, reply);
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
        return handleReportRouteError(error, reply);
      }
    },
  );

  app.post<{ Body: ExportReportsReq }>(
    '/api/v1/reports/export',
    { schema: { body: exportReportsBodySchema } },
    async (request, reply) => {
      try {
        const { fileName, buffer } = exportReportsZip(
          app.db,
          request.body.reportIds,
        );
        return reply
          .code(200)
          .header('Content-Type', 'application/zip')
          .header('Content-Length', String(buffer.byteLength))
          .header('X-Content-Type-Options', 'nosniff')
          .header('Content-Disposition', buildContentDisposition(fileName))
          .send(buffer);
      } catch (error) {
        return handleReportRouteError(error, reply);
      }
    },
  );

  app.post('/api/v1/reports/import', async (request, reply) => {
    if (!request.isMultipart()) {
      return reply
        .code(400)
        .send({ message: 'Expected multipart/form-data request.' });
    }

    try {
      let fileBuffer: Buffer | null = null;
      let fileName = '';

      for await (const part of request.parts()) {
        if (part.type === 'file') {
          if (part.fieldname !== 'file' || fileBuffer !== null) {
            part.file.resume();
            throw new ReportValidationError(
              "Multipart import must provide a single 'file' field.",
            );
          }
          fileName = part.filename;
          fileBuffer = await readBoundedStreamBuffer(
            part.file,
            MAX_REPORT_IMPORT_FILE_BYTES,
            'Import file exceeds maximum size of 20 MB.',
          );
        }
      }

      if (!fileBuffer) {
        return reply
          .code(400)
          .send({ message: "Multipart field 'file' is required." });
      }

      const seeds = parseReportImportFile(fileName, fileBuffer);
      const items = importReportsBatch(app.db, seeds);
      return reply.code(201).send({
        importedCount: items.length,
        items,
      });
    } catch (error) {
      return handleReportRouteError(error, reply);
    }
  });

  app.get<{ Params: { reportId: string } }>(
    '/api/v1/reports/:reportId',
    { schema: { params: reportIdParamsSchema } },
    async (request, reply) => {
      try {
        return getReport(app.db, request.params.reportId);
      } catch (error) {
        return handleReportRouteError(error, reply);
      }
    },
  );

  app.get<{ Params: { reportId: string } }>(
    '/api/v1/reports/:reportId/export',
    { schema: { params: reportIdParamsSchema } },
    async (request, reply) => {
      try {
        const found = getReport(app.db, request.params.reportId);
        const snapshot = buildReportSnapshot(found);
        const fileName = buildReportJsonFileName(found);
        const body = `${JSON.stringify(snapshot, null, 2)}\n`;

        return reply
          .code(200)
          .header('Content-Type', 'application/json; charset=utf-8')
          .header('X-Content-Type-Options', 'nosniff')
          .header('Content-Disposition', buildContentDisposition(fileName))
          .send(body);
      } catch (error) {
        return handleReportRouteError(error, reply);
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
        return handleReportRouteError(error, reply);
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
        return handleReportRouteError(error, reply);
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
        return handleReportRouteError(error, reply);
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
        return handleReportRouteError(error, reply);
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
        return handleReportRouteError(error, reply);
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
        return handleReportRouteError(error, reply);
      }
    },
  );
}
