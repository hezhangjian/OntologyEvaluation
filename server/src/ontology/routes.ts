import { readFile } from 'node:fs/promises';
import {
  OntologyFormat,
  type AnalyzeOntologyReq,
  type DiffOntologiesReq,
  type SynthesizeOntologyFromCsvReq,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { getDatasetDocument } from '../datasets/document-store.js';
import { resolveDocumentFilePath } from '../datasets/storage.js';
import {
  handleRouteError,
  NotFoundError,
  ValidationError,
} from '../shared/errors.js';
import { analyzeOntologyContent } from './analyzer.js';
import { computeOntologyDiff } from './diff.js';
import { synthesizeOntologyFromCsvFiles } from './synthesize-from-csv.js';

const MAX_ANALYZABLE_DOCUMENT_BYTES = 2 * 1024 * 1024;

const datasetDocumentParamsSchema = {
  type: 'object',
  required: ['datasetId', 'documentId'],
  properties: {
    datasetId: { type: 'string', minLength: 1, maxLength: 32 },
    documentId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

const analyzeOntologyBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['content'],
  properties: {
    content: { type: 'string', minLength: 1, maxLength: 524288 },
    fileName: { type: 'string', maxLength: 255 },
    format: { type: 'string', enum: Object.values(OntologyFormat) },
  },
} as const;

const diffOntologiesBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    datasetId: { type: 'string', maxLength: 32 },
    baseDocumentId: { type: 'string', maxLength: 32 },
    candidateDocumentId: { type: 'string', maxLength: 32 },
    baseContent: { type: 'string', maxLength: 524288 },
    baseFileName: { type: 'string', maxLength: 255 },
    candidateContent: { type: 'string', maxLength: 524288 },
    candidateFileName: { type: 'string', maxLength: 255 },
  },
} as const;

const synthesizeFromCsvBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['tables'],
  properties: {
    tables: {
      type: 'array',
      minItems: 1,
      maxItems: 32,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['fileName', 'content'],
        properties: {
          fileName: { type: 'string', minLength: 1, maxLength: 255 },
          content: { type: 'string', minLength: 1, maxLength: 524288 },
        },
      },
    },
  },
} as const;

async function readDatasetDocumentText(
  app: FastifyInstance,
  datasetId: string,
  documentId: string,
): Promise<{ fileName: string; content: string }> {
  const doc = getDatasetDocument(app.db, datasetId, documentId);
  if (!doc) {
    throw new NotFoundError('Dataset document not found.');
  }
  if ((doc.sizeBytes ?? 0) > MAX_ANALYZABLE_DOCUMENT_BYTES) {
    throw new ValidationError(
      'Document exceeds maximum size of 2 MB for ontology analysis.',
    );
  }

  const diskPath = resolveDocumentFilePath(app.storageDir, datasetId, documentId);
  let bytes: Buffer;
  try {
    bytes = await readFile(diskPath);
  } catch {
    throw new NotFoundError('Dataset document content not found.');
  }
  if (bytes.includes(0)) {
    throw new ValidationError(
      'Binary document cannot be parsed as a text ontology or schema.',
    );
  }
  return {
    fileName: doc.fileName ?? 'ontology.ttl',
    content: bytes.toString('utf8'),
  };
}

export async function registerOntologyRoutes(
  app: FastifyInstance,
): Promise<void> {
  app.get<{ Params: { datasetId: string; documentId: string } }>(
    '/api/v1/datasets/:datasetId/documents/:documentId/analysis',
    { schema: { params: datasetDocumentParamsSchema } },
    async (request, reply) => {
      try {
        const { fileName, content } = await readDatasetDocumentText(
          app,
          request.params.datasetId,
          request.params.documentId,
        );
        return analyzeOntologyContent({ content, fileName });
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.post<{ Body: AnalyzeOntologyReq }>(
    '/api/v1/ontology-analyses',
    { schema: { body: analyzeOntologyBodySchema } },
    async (request, reply) => {
      try {
        return analyzeOntologyContent({
          content: request.body.content,
          fileName: request.body.fileName,
          format: request.body.format,
        });
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.post<{ Body: DiffOntologiesReq }>(
    '/api/v1/ontology-diffs',
    { schema: { body: diffOntologiesBodySchema } },
    async (request, reply) => {
      try {
        const body = request.body;
        let baseInput: { fileName: string; content: string };
        let candidateInput: { fileName: string; content: string };

        if (body.baseDocumentId) {
          if (!body.datasetId) {
            throw new ValidationError(
              'datasetId is required when baseDocumentId is specified.',
            );
          }
          baseInput = await readDatasetDocumentText(
            app,
            body.datasetId,
            body.baseDocumentId,
          );
        } else if (body.baseContent?.trim()) {
          baseInput = {
            fileName: body.baseFileName?.trim() || 'base.ttl',
            content: body.baseContent,
          };
        } else {
          throw new ValidationError(
            'Either baseContent or baseDocumentId is required.',
          );
        }

        if (body.candidateDocumentId) {
          if (!body.datasetId) {
            throw new ValidationError(
              'datasetId is required when candidateDocumentId is specified.',
            );
          }
          candidateInput = await readDatasetDocumentText(
            app,
            body.datasetId,
            body.candidateDocumentId,
          );
        } else if (body.candidateContent?.trim()) {
          candidateInput = {
            fileName: body.candidateFileName?.trim() || 'candidate.ttl',
            content: body.candidateContent,
          };
        } else {
          throw new ValidationError(
            'Either candidateContent or candidateDocumentId is required.',
          );
        }

        const base = analyzeOntologyContent(baseInput);
        const candidate = analyzeOntologyContent(candidateInput);
        return computeOntologyDiff(base, candidate);
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );

  app.post<{ Body: SynthesizeOntologyFromCsvReq }>(
    '/api/v1/ontology-syntheses',
    { schema: { body: synthesizeFromCsvBodySchema } },
    async (request, reply) => {
      try {
        const synthesized = synthesizeOntologyFromCsvFiles(request.body.tables);
        if (synthesized.classCount === 0) {
          throw new ValidationError(
            'No non-empty CSV tables with column headers were found.',
          );
        }
        const analysis = analyzeOntologyContent({
          content: synthesized.turtle,
          fileName: 'synthesized.ttl',
          format: OntologyFormat.turtle,
        });
        return {
          ...synthesized,
          analysis,
        };
      } catch (error) {
        return handleRouteError(error, reply);
      }
    },
  );
}
