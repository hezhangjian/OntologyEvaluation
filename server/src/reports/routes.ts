import type { Readable } from 'node:stream';
import {
  ConnectorId,
  type CreateReportReq,
  type ExportReportsReq,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { ReportNotFoundError, ReportValidationError } from './errors.js';
import {
  MAX_REPORT_IMPORT_COUNT,
  MAX_REPORT_IMPORT_FILE_BYTES,
  buildReportJsonFileName,
  buildReportSnapshot,
  exportReportsZip,
  parseReportImportFile,
} from './report-io.js';
import {
  createReport,
  deleteReport,
  getReport,
  importReportsBatch,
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
  throw error;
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
      const found = getReport(app.db, request.params.reportId);
      if (!found) {
        return reply.code(404).send({ message: 'Report not found.' });
      }
      return found;
    },
  );

  app.get<{ Params: { reportId: string } }>(
    '/api/v1/reports/:reportId/export',
    { schema: { params: reportIdParamsSchema } },
    async (request, reply) => {
      const found = getReport(app.db, request.params.reportId);
      if (!found) {
        return reply.code(404).send({ message: 'Report not found.' });
      }
      const snapshot = buildReportSnapshot(found);
      const fileName = buildReportJsonFileName(found);
      const body = `${JSON.stringify(snapshot, null, 2)}\n`;

      return reply
        .code(200)
        .header('Content-Type', 'application/json; charset=utf-8')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Disposition', buildContentDisposition(fileName))
        .send(body);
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
