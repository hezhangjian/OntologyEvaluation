import type { Readable } from 'node:stream';
import {
  DatasetQaPairImportMode,
  QaPairDifficulty,
  SampleDatasetTemplate,
  type BatchDeleteDatasetQaPairsReq,
  type BatchUpdateDatasetQaPairsReq,
  type CloneDatasetReq,
  type CreateDatasetQaPairReq,
  type CreateDatasetReq,
  type CreateDatasetSnapshotReq,
  type CreateDatasetTablesReq,
  type CreateSampleDatasetReq,
  type DatasetBundle,
  type DatasetDocument,
  type GenerateDatasetQaPairsReq,
  type ReorderDatasetQaPairsReq,
  type SynthesizeDatasetOntologyDraftReq,
  type UpdateDatasetQaPairReq,
  type UpdateDatasetReq,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  cloneDataset,
  exportDatasetBundle,
  importDatasetBundle,
} from './bundle.js';
import {
  createDataset,
  deleteDataset,
  getDataset,
  listDatasets,
  updateDataset,
} from './dataset-store.js';
import {
  deleteDatasetDocument,
  getDatasetDocument,
  listDatasetDocuments,
  uploadDatasetDocument,
} from './document-store.js';
import {
  DatasetConflictError,
  DatasetNotFoundError,
  DatasetValidationError,
} from './errors.js';
import { synthesizeDatasetOntologyDraft } from './ontology-draft.js';
import {
  MAX_QA_ANSWER_LENGTH,
  MAX_QA_CATEGORY_LENGTH,
  MAX_QA_IMPORT_FILE_BYTES,
  MAX_QA_QUESTION_LENGTH,
  MAX_QA_RUBRIC_LENGTH,
  parseQaPairsImportFile,
} from './qa-pair-parser.js';
import {
  batchDeleteDatasetQaPairs,
  batchUpdateDatasetQaPairs,
  createDatasetQaPair,
  deleteDatasetQaPair,
  getDatasetQaPair,
  importDatasetQaPairsBatch,
  listDatasetQaPairs,
  reorderDatasetQaPairs,
  updateDatasetQaPair,
} from './qa-pair-store.js';
import { generateDatasetQaPairs } from './question-generator.js';
import { createSampleDataset } from './samples.js';
import { ensureDatasetTables } from './schema.js';
import {
  createDatasetSnapshot,
  deleteDatasetSnapshot,
  listDatasetSnapshots,
  restoreDatasetSnapshot,
} from './snapshots.js';
import { openDocumentReadStream } from './storage.js';
import {
  createDatasetTables,
  deleteDatasetTable,
  getDatasetTable,
  listDatasetTables,
} from './table-store.js';

const paginationQuerystringSchema = {
  type: 'object',
  properties: {
    limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
    offset: { type: 'integer', minimum: 0, default: 0 },
  },
} as const;

const datasetListQuerystringSchema = {
  type: 'object',
  properties: {
    limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
    offset: { type: 'integer', minimum: 0, default: 0 },
    q: { type: 'string', maxLength: 128 },
  },
} as const;

const datasetIdParamsSchema = {
  type: 'object',
  required: ['datasetId'],
  properties: {
    datasetId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

const datasetDocumentParamsSchema = {
  type: 'object',
  required: ['datasetId', 'documentId'],
  properties: {
    datasetId: { type: 'string', minLength: 1, maxLength: 32 },
    documentId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

const datasetTableParamsSchema = {
  type: 'object',
  required: ['datasetId', 'tableId'],
  properties: {
    datasetId: { type: 'string', minLength: 1, maxLength: 32 },
    tableId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

const createDatasetTablesBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['dataSourceId', 'tables'],
  properties: {
    dataSourceId: {
      type: 'string',
      minLength: 1,
      maxLength: 32,
      pattern: '\\S',
    },
    tables: {
      type: 'array',
      minItems: 1,
      maxItems: 200,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['schemaName', 'tableName'],
        properties: {
          schemaName: {
            type: 'string',
            minLength: 1,
            maxLength: 128,
            pattern: '\\S',
          },
          tableName: {
            type: 'string',
            minLength: 1,
            maxLength: 128,
            pattern: '\\S',
          },
        },
      },
    },
  },
} as const;

const datasetQaPairParamsSchema = {
  type: 'object',
  required: ['datasetId', 'qaPairId'],
  properties: {
    datasetId: { type: 'string', minLength: 1, maxLength: 32 },
    qaPairId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

const datasetSnapshotParamsSchema = {
  type: 'object',
  required: ['datasetId', 'snapshotId'],
  properties: {
    datasetId: { type: 'string', minLength: 1, maxLength: 32 },
    snapshotId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

const datasetFields = {
  name: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
  description: { type: 'string', maxLength: 1024 },
} as const;

const qaPairMetadataFields = {
  category: { type: 'string', maxLength: MAX_QA_CATEGORY_LENGTH },
  difficulty: { type: 'string', enum: Object.values(QaPairDifficulty) },
  tags: {
    type: 'array',
    maxItems: 16,
    items: { type: 'string', maxLength: 32 },
  },
  gradingRubric: { type: 'string', maxLength: MAX_QA_RUBRIC_LENGTH },
} as const;

const qaPairFields = {
  question: {
    type: 'string',
    minLength: 1,
    maxLength: MAX_QA_QUESTION_LENGTH,
    pattern: '\\S',
  },
  answer: {
    type: 'string',
    minLength: 1,
    maxLength: MAX_QA_ANSWER_LENGTH,
    pattern: '\\S',
  },
  ...qaPairMetadataFields,
} as const;

const VALID_IMPORT_MODES = new Set<string>(
  Object.values(DatasetQaPairImportMode),
);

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

function handleDatasetRouteError(error: unknown, reply: FastifyReply) {
  if (error instanceof DatasetNotFoundError) {
    return reply.code(404).send({ message: error.message });
  }
  if (error instanceof DatasetConflictError) {
    return reply.code(409).send({ message: error.message });
  }
  if (error instanceof DatasetValidationError) {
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
      throw new DatasetValidationError(exceedMessage);
    }
    chunks.push(buf);
  }

  if (stream.truncated || totalBytes > maxBytes) {
    throw new DatasetValidationError(exceedMessage);
  }

  return Buffer.concat(chunks, totalBytes);
}

function buildContentDisposition(fileName: string): string {
  const asciiFallback =
    fileName
      .replace(/[^\x20-\x7E]+/g, '_')
      .replace(/["\\;]/g, '_')
      .trim() || 'document';
  const utf8Name = encodeURIComponent(fileName);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Name}`;
}

export async function registerDatasetRoutes(
  app: FastifyInstance,
): Promise<void> {
  ensureDatasetTables(app.db);

  app.get<{ Querystring: { limit: number; offset: number; q?: string } }>(
    '/api/v1/datasets',
    { schema: { querystring: datasetListQuerystringSchema } },
    async (request) =>
      listDatasets(
        app.db,
        request.query.limit,
        request.query.offset,
        request.query.q,
      ),
  );

  app.post<{ Body: CreateDatasetReq }>(
    '/api/v1/datasets',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['name'],
          properties: datasetFields,
        },
      },
    },
    async (request, reply) =>
      reply.code(201).send(createDataset(app.db, request.body)),
  );

  app.post<{ Body: CreateSampleDatasetReq }>(
    '/api/v1/datasets/samples',
    {
      schema: {
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['template'],
          properties: {
            template: {
              type: 'string',
              enum: Object.values(SampleDatasetTemplate),
            },
            name: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const created = await createSampleDataset(
          app.db,
          app.storageDir,
          request.body,
        );
        return reply.code(201).send(created);
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.post<{ Body: DatasetBundle }>(
    '/api/v1/datasets/imports',
    {
      schema: {
        body: {
          type: 'object',
          properties: {
            schemaVersion: { type: 'string' },
            exportedAt: { type: 'string' },
            name: { type: 'string' },
            description: { type: 'string' },
            documents: { type: 'array' },
            qaPairs: { type: 'array' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const imported = await importDatasetBundle(
          app.db,
          app.storageDir,
          request.body,
        );
        return reply.code(201).send(imported);
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.get<{ Params: { datasetId: string } }>(
    '/api/v1/datasets/:datasetId',
    { schema: { params: datasetIdParamsSchema } },
    async (request, reply) => {
      const found = getDataset(app.db, request.params.datasetId);
      return found ?? reply.code(404).send({ message: 'Dataset not found.' });
    },
  );

  app.patch<{ Params: { datasetId: string }; Body: UpdateDatasetReq }>(
    '/api/v1/datasets/:datasetId',
    {
      schema: {
        params: datasetIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: datasetFields,
        },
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
      if (!deleteDataset(app.db, app.storageDir, request.params.datasetId)) {
        return reply.code(404).send({ message: 'Dataset not found.' });
      }
      return reply.code(204).send();
    },
  );

  app.get<{ Params: { datasetId: string } }>(
    '/api/v1/datasets/:datasetId/bundle',
    { schema: { params: datasetIdParamsSchema } },
    async (request, reply) => {
      try {
        return exportDatasetBundle(
          app.db,
          app.storageDir,
          request.params.datasetId,
        );
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.post<{ Params: { datasetId: string }; Body?: CloneDatasetReq }>(
    '/api/v1/datasets/:datasetId/clones',
    {
      schema: {
        params: datasetIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const cloned = await cloneDataset(
          app.db,
          app.storageDir,
          request.params.datasetId,
          request.body,
        );
        return reply.code(201).send(cloned);
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.get<{
    Params: { datasetId: string };
    Querystring: { limit: number; offset: number };
  }>(
    '/api/v1/datasets/:datasetId/documents',
    {
      schema: {
        params: datasetIdParamsSchema,
        querystring: paginationQuerystringSchema,
      },
    },
    async (request, reply) => {
      const page = listDatasetDocuments(
        app.db,
        request.params.datasetId,
        request.query.limit,
        request.query.offset,
      );
      return page ?? reply.code(404).send({ message: 'Dataset not found.' });
    },
  );

  app.post<{ Params: { datasetId: string } }>(
    '/api/v1/datasets/:datasetId/documents',
    { schema: { params: datasetIdParamsSchema } },
    async (request, reply) => {
      if (!request.isMultipart()) {
        return reply
          .code(400)
          .send({ message: 'Expected multipart/form-data request.' });
      }

      try {
        let uploadedDoc: DatasetDocument | null = null;
        for await (const part of request.parts()) {
          if (part.type === 'file') {
            if (part.fieldname !== 'file' || uploadedDoc !== null) {
              part.file.resume();
              throw new DatasetValidationError(
                "Multipart upload must provide a single 'file' field.",
              );
            }
            uploadedDoc = await uploadDatasetDocument(
              app.db,
              app.storageDir,
              request.params.datasetId,
              {
                fileName: part.filename,
                mimeType: part.mimetype,
                stream: part.file,
              },
            );
          }
        }

        if (!uploadedDoc) {
          return reply
            .code(400)
            .send({ message: "Multipart field 'file' is required." });
        }

        return reply.code(201).send(uploadedDoc);
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.get<{ Params: { datasetId: string; documentId: string } }>(
    '/api/v1/datasets/:datasetId/documents/:documentId',
    { schema: { params: datasetDocumentParamsSchema } },
    async (request, reply) => {
      const doc = getDatasetDocument(
        app.db,
        request.params.datasetId,
        request.params.documentId,
      );
      return (
        doc ?? reply.code(404).send({ message: 'Dataset document not found.' })
      );
    },
  );

  app.get<{ Params: { datasetId: string; documentId: string } }>(
    '/api/v1/datasets/:datasetId/documents/:documentId/content',
    { schema: { params: datasetDocumentParamsSchema } },
    async (request, reply) => {
      const doc = getDatasetDocument(
        app.db,
        request.params.datasetId,
        request.params.documentId,
      );
      if (!doc) {
        return reply
          .code(404)
          .send({ message: 'Dataset document not found.' });
      }

      const stream = openDocumentReadStream(
        app.storageDir,
        request.params.datasetId,
        request.params.documentId,
      );
      if (!stream) {
        return reply
          .code(404)
          .send({ message: 'Dataset document content not found.' });
      }

      return reply
        .code(200)
        .header('Content-Type', 'application/octet-stream')
        .header('Content-Length', String(doc.sizeBytes ?? 0))
        .header('X-Content-Type-Options', 'nosniff')
        .header(
          'Content-Disposition',
          buildContentDisposition(doc.fileName ?? 'document'),
        )
        .send(stream);
    },
  );

  app.delete<{ Params: { datasetId: string; documentId: string } }>(
    '/api/v1/datasets/:datasetId/documents/:documentId',
    { schema: { params: datasetDocumentParamsSchema } },
    async (request, reply) => {
      if (
        !deleteDatasetDocument(
          app.db,
          app.storageDir,
          request.params.datasetId,
          request.params.documentId,
        )
      ) {
        return reply
          .code(404)
          .send({ message: 'Dataset document not found.' });
      }
      return reply.code(204).send();
    },
  );

  app.get<{
    Params: { datasetId: string };
    Querystring: { limit: number; offset: number };
  }>(
    '/api/v1/datasets/:datasetId/tables',
    {
      schema: {
        params: datasetIdParamsSchema,
        querystring: paginationQuerystringSchema,
      },
    },
    async (request, reply) => {
      const page = listDatasetTables(
        app.db,
        request.params.datasetId,
        request.query.limit,
        request.query.offset,
      );
      return page ?? reply.code(404).send({ message: 'Dataset not found.' });
    },
  );

  app.post<{
    Params: { datasetId: string };
    Body: CreateDatasetTablesReq;
  }>(
    '/api/v1/datasets/:datasetId/tables',
    {
      schema: {
        params: datasetIdParamsSchema,
        body: createDatasetTablesBodySchema,
      },
    },
    async (request, reply) => {
      try {
        const created = createDatasetTables(
          app.db,
          request.params.datasetId,
          request.body,
        );
        return reply.code(201).send(created);
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.get<{ Params: { datasetId: string; tableId: string } }>(
    '/api/v1/datasets/:datasetId/tables/:tableId',
    { schema: { params: datasetTableParamsSchema } },
    async (request, reply) => {
      const found = getDatasetTable(
        app.db,
        request.params.datasetId,
        request.params.tableId,
      );
      return (
        found ?? reply.code(404).send({ message: 'Dataset table not found.' })
      );
    },
  );

  app.delete<{ Params: { datasetId: string; tableId: string } }>(
    '/api/v1/datasets/:datasetId/tables/:tableId',
    { schema: { params: datasetTableParamsSchema } },
    async (request, reply) => {
      if (
        !deleteDatasetTable(
          app.db,
          request.params.datasetId,
          request.params.tableId,
        )
      ) {
        return reply
          .code(404)
          .send({ message: 'Dataset table not found.' });
      }
      return reply.code(204).send();
    },
  );

  app.get<{
    Params: { datasetId: string };
    Querystring: { limit: number; offset: number };
  }>(
    '/api/v1/datasets/:datasetId/qa-pairs',
    {
      schema: {
        params: datasetIdParamsSchema,
        querystring: paginationQuerystringSchema,
      },
    },
    async (request, reply) => {
      const page = listDatasetQaPairs(
        app.db,
        request.params.datasetId,
        request.query.limit,
        request.query.offset,
      );
      return page ?? reply.code(404).send({ message: 'Dataset not found.' });
    },
  );

  app.post<{
    Params: { datasetId: string };
    Body: CreateDatasetQaPairReq;
  }>(
    '/api/v1/datasets/:datasetId/qa-pairs',
    {
      schema: {
        params: datasetIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['question', 'answer'],
          properties: qaPairFields,
        },
      },
    },
    async (request, reply) => {
      const created = createDatasetQaPair(
        app.db,
        request.params.datasetId,
        request.body,
      );
      if (!created) {
        return reply.code(404).send({ message: 'Dataset not found.' });
      }
      return reply.code(201).send(created);
    },
  );

  app.post<{ Params: { datasetId: string } }>(
    '/api/v1/datasets/:datasetId/qa-pairs/import',
    { schema: { params: datasetIdParamsSchema } },
    async (request, reply) => {
      if (!request.isMultipart()) {
        return reply
          .code(400)
          .send({ message: 'Expected multipart/form-data request.' });
      }

      try {
        let fileBuffer: Buffer | null = null;
        let fileName = '';
        let rawMode: string | undefined;

        for await (const part of request.parts()) {
          if (part.type === 'file') {
            if (part.fieldname !== 'file' || fileBuffer !== null) {
              part.file.resume();
              throw new DatasetValidationError(
                "Multipart import must provide a single 'file' field.",
              );
            }
            fileName = part.filename;
            fileBuffer = await readBoundedStreamBuffer(
              part.file,
              MAX_QA_IMPORT_FILE_BYTES,
              'Import file exceeds maximum size of 10 MB.',
            );
          } else if (part.fieldname === 'mode') {
            rawMode = String(part.value).trim();
          }
        }

        if (!fileBuffer) {
          return reply
            .code(400)
            .send({ message: "Multipart field 'file' is required." });
        }

        if (
          rawMode !== undefined &&
          rawMode !== '' &&
          !VALID_IMPORT_MODES.has(rawMode)
        ) {
          return reply.code(400).send({
            message: "Field 'mode' must be either 'append' or 'replace'.",
          });
        }

        const mode: DatasetQaPairImportMode =
          rawMode === DatasetQaPairImportMode.replace
            ? DatasetQaPairImportMode.replace
            : DatasetQaPairImportMode.append;

        const parsedItems = parseQaPairsImportFile(fileName, fileBuffer);
        const imported = importDatasetQaPairsBatch(
          app.db,
          request.params.datasetId,
          parsedItems,
          mode,
        );
        return reply.code(200).send(imported);
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.post<{
    Params: { datasetId: string };
    Body: BatchDeleteDatasetQaPairsReq;
  }>(
    '/api/v1/datasets/:datasetId/qa-pairs/batch-delete',
    {
      schema: {
        params: datasetIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['qaPairIds'],
          properties: {
            qaPairIds: {
              type: 'array',
              minItems: 1,
              maxItems: 500,
              items: { type: 'string', minLength: 1, maxLength: 32 },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const result = batchDeleteDatasetQaPairs(
          app.db,
          request.params.datasetId,
          request.body,
        );
        return (
          result ?? reply.code(404).send({ message: 'Dataset not found.' })
        );
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.post<{
    Params: { datasetId: string };
    Body: BatchUpdateDatasetQaPairsReq;
  }>(
    '/api/v1/datasets/:datasetId/qa-pairs/batch-update',
    {
      schema: {
        params: datasetIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['qaPairIds'],
          properties: {
            qaPairIds: {
              type: 'array',
              minItems: 1,
              maxItems: 500,
              items: { type: 'string', minLength: 1, maxLength: 32 },
            },
            ...qaPairMetadataFields,
            clearDifficulty: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const result = batchUpdateDatasetQaPairs(
          app.db,
          request.params.datasetId,
          request.body,
        );
        return (
          result ?? reply.code(404).send({ message: 'Dataset not found.' })
        );
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.put<{
    Params: { datasetId: string };
    Body: ReorderDatasetQaPairsReq;
  }>(
    '/api/v1/datasets/:datasetId/qa-pairs/order',
    {
      schema: {
        params: datasetIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['qaPairIds'],
          properties: {
            qaPairIds: {
              type: 'array',
              minItems: 1,
              maxItems: 500,
              items: { type: 'string', minLength: 1, maxLength: 32 },
            },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const ok = reorderDatasetQaPairs(
          app.db,
          request.params.datasetId,
          request.body,
        );
        if (!ok) {
          return reply.code(404).send({ message: 'Dataset not found.' });
        }
        return reply.code(204).send();
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.get<{ Params: { datasetId: string; qaPairId: string } }>(
    '/api/v1/datasets/:datasetId/qa-pairs/:qaPairId',
    { schema: { params: datasetQaPairParamsSchema } },
    async (request, reply) => {
      const qaPair = getDatasetQaPair(
        app.db,
        request.params.datasetId,
        request.params.qaPairId,
      );
      return (
        qaPair ?? reply.code(404).send({ message: 'Dataset QA pair not found.' })
      );
    },
  );

  app.patch<{
    Params: { datasetId: string; qaPairId: string };
    Body: UpdateDatasetQaPairReq;
  }>(
    '/api/v1/datasets/:datasetId/qa-pairs/:qaPairId',
    {
      schema: {
        params: datasetQaPairParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            ...qaPairFields,
            clearDifficulty: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const updated = updateDatasetQaPair(
          app.db,
          request.params.datasetId,
          request.params.qaPairId,
          request.body,
        );
        return (
          updated ??
          reply.code(404).send({ message: 'Dataset QA pair not found.' })
        );
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.delete<{ Params: { datasetId: string; qaPairId: string } }>(
    '/api/v1/datasets/:datasetId/qa-pairs/:qaPairId',
    { schema: { params: datasetQaPairParamsSchema } },
    async (request, reply) => {
      if (
        !deleteDatasetQaPair(
          app.db,
          request.params.datasetId,
          request.params.qaPairId,
        )
      ) {
        return reply
          .code(404)
          .send({ message: 'Dataset QA pair not found.' });
      }
      return reply.code(204).send();
    },
  );

  app.post<{
    Params: { datasetId: string };
    Body?: GenerateDatasetQaPairsReq;
  }>(
    '/api/v1/datasets/:datasetId/generated-qa-pairs',
    {
      schema: {
        params: datasetIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            maxCount: { type: 'integer', minimum: 1, maximum: 30 },
            dryRun: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return generateDatasetQaPairs(
          app.db,
          app.storageDir,
          request.params.datasetId,
          request.body,
        );
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.post<{
    Params: { datasetId: string };
    Body?: SynthesizeDatasetOntologyDraftReq;
  }>(
    '/api/v1/datasets/:datasetId/ontology-drafts',
    {
      schema: {
        params: datasetIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            fileName: { type: 'string', maxLength: 128 },
            saveToDataset: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        return await synthesizeDatasetOntologyDraft(
          app.db,
          app.storageDir,
          request.params.datasetId,
          request.body,
        );
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.get<{
    Params: { datasetId: string };
    Querystring: { limit: number; offset: number };
  }>(
    '/api/v1/datasets/:datasetId/snapshots',
    {
      schema: {
        params: datasetIdParamsSchema,
        querystring: paginationQuerystringSchema,
      },
    },
    async (request, reply) => {
      try {
        return listDatasetSnapshots(
          app.db,
          request.params.datasetId,
          request.query.limit,
          request.query.offset,
        );
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.post<{
    Params: { datasetId: string };
    Body: CreateDatasetSnapshotReq;
  }>(
    '/api/v1/datasets/:datasetId/snapshots',
    {
      schema: {
        params: datasetIdParamsSchema,
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['label'],
          properties: {
            label: { type: 'string', minLength: 1, maxLength: 48, pattern: '\\S' },
            notes: { type: 'string', maxLength: 512 },
          },
        },
      },
    },
    async (request, reply) => {
      try {
        const snap = createDatasetSnapshot(
          app.db,
          request.params.datasetId,
          request.body,
        );
        return reply.code(201).send(snap);
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.delete<{ Params: { datasetId: string; snapshotId: string } }>(
    '/api/v1/datasets/:datasetId/snapshots/:snapshotId',
    { schema: { params: datasetSnapshotParamsSchema } },
    async (request, reply) => {
      try {
        const deleted = deleteDatasetSnapshot(
          app.db,
          request.params.datasetId,
          request.params.snapshotId,
        );
        if (!deleted) {
          return reply
            .code(404)
            .send({ message: 'Dataset snapshot not found.' });
        }
        return reply.code(204).send();
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );

  app.post<{ Params: { datasetId: string; snapshotId: string } }>(
    '/api/v1/datasets/:datasetId/snapshots/:snapshotId/restores',
    { schema: { params: datasetSnapshotParamsSchema } },
    async (request, reply) => {
      try {
        return restoreDatasetSnapshot(
          app.db,
          request.params.datasetId,
          request.params.snapshotId,
        );
      } catch (error) {
        return handleDatasetRouteError(error, reply);
      }
    },
  );
}
