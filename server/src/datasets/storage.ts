import { createHash, randomBytes } from 'node:crypto';
import {
  createReadStream,
  createWriteStream,
  existsSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { DatasetValidationError } from './errors.js';

export const MAX_DOCUMENT_SIZE_BYTES = 50 * 1024 * 1024;

const SAFE_SEGMENT_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const CONTROL_CHAR_PATTERN = /[\x00-\x1F\x7F]/;

const EXTENSION_MIME_TYPES: Readonly<Record<string, string>> = {
  '.csv': 'text/csv',
  '.ddl': 'application/sql',
  '.doc': 'application/msword',
  '.docx':
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.htm': 'text/html',
  '.html': 'text/html',
  '.json': 'application/json',
  '.jsonld': 'application/ld+json',
  '.jsonl': 'application/x-ndjson',
  '.md': 'text/markdown',
  '.markdown': 'text/markdown',
  '.n3': 'text/turtle',
  '.nt': 'application/n-triples',
  '.owl': 'application/rdf+xml',
  '.pdf': 'application/pdf',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx':
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.rdf': 'application/rdf+xml',
  '.sql': 'application/sql',
  '.tsv': 'text/tab-separated-values',
  '.ttl': 'text/turtle',
  '.turtle': 'text/turtle',
  '.txt': 'text/plain',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx':
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.xml': 'application/xml',
  '.yaml': 'application/yaml',
  '.yml': 'application/yaml',
};

function assertSafeStorageSegment(value: string, label: string): void {
  if (!SAFE_SEGMENT_PATTERN.test(value)) {
    throw new DatasetValidationError(`Invalid ${label}.`);
  }
}

export function normalizeDocumentFileName(rawFileName: string): string {
  const baseName = rawFileName
    .replace(/\\/g, '/')
    .split('/')
    .pop()
    ?.normalize('NFC')
    .trim();

  if (!baseName || baseName === '.' || baseName === '..') {
    throw new DatasetValidationError('Document file name is required.');
  }
  if (CONTROL_CHAR_PATTERN.test(baseName)) {
    throw new DatasetValidationError(
      'Document file name contains invalid control characters.',
    );
  }
  if (baseName.length > 255) {
    throw new DatasetValidationError(
      'Document file name must not exceed 255 characters.',
    );
  }

  return baseName;
}

export function inferDocumentMimeType(
  fileName: string,
  providedMimeType?: string,
): string {
  const ext = path.extname(fileName).toLowerCase();
  const mapped = EXTENSION_MIME_TYPES[ext];
  if (mapped) {
    return mapped;
  }

  const cleaned = providedMimeType?.split(';')[0]?.trim().toLowerCase();
  if (cleaned && cleaned !== 'application/octet-stream') {
    return cleaned;
  }

  return 'application/octet-stream';
}

export function resolveDatasetStorageDir(
  storageDir: string,
  datasetId: string,
): string {
  assertSafeStorageSegment(datasetId, 'datasetId');
  return path.join(storageDir, 'dataset', datasetId);
}

export function resolveDocumentFilePath(
  storageDir: string,
  datasetId: string,
  documentId: string,
): string {
  assertSafeStorageSegment(datasetId, 'datasetId');
  assertSafeStorageSegment(documentId, 'documentId');
  return path.join(storageDir, 'dataset', datasetId, 'documents', documentId);
}

export async function writeDocumentStreamToDisk(params: {
  storageDir: string;
  datasetId: string;
  documentId: string;
  stream: Readable & { truncated?: boolean };
  maxBytes?: number;
}): Promise<{ sizeBytes: number; sha256: string }> {
  const maxBytes = params.maxBytes ?? MAX_DOCUMENT_SIZE_BYTES;
  const targetPath = resolveDocumentFilePath(
    params.storageDir,
    params.datasetId,
    params.documentId,
  );
  const documentsDir = path.dirname(targetPath);
  await mkdir(documentsDir, { recursive: true });

  const tempPath = `${targetPath}.tmp.${randomBytes(6).toString('hex')}`;
  const hash = createHash('sha256');
  let sizeBytes = 0;

  try {
    await new Promise<void>((resolve, reject) => {
      const out = createWriteStream(tempPath, { flags: 'wx' });
      let settled = false;

      const fail = (err: Error) => {
        if (settled) {
          return;
        }
        settled = true;
        params.stream.destroy();
        out.destroy();
        reject(err);
      };

      params.stream.on('data', (chunk: Buffer | string) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        sizeBytes += buf.byteLength;
        if (sizeBytes > maxBytes) {
          fail(
            new DatasetValidationError(
              `Document exceeds maximum size of ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
            ),
          );
          return;
        }
        hash.update(buf);
      });

      params.stream.on('limit', () => {
        fail(
          new DatasetValidationError(
            `Document exceeds maximum size of ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
          ),
        );
      });

      params.stream.on('error', (err) => {
        fail(err instanceof Error ? err : new Error(String(err)));
      });

      out.on('error', (err) => {
        fail(err);
      });

      out.on('finish', () => {
        if (settled) {
          return;
        }
        settled = true;
        resolve();
      });

      params.stream.pipe(out);
    });

    if (params.stream.truncated || sizeBytes > maxBytes) {
      throw new DatasetValidationError(
        `Document exceeds maximum size of ${Math.floor(maxBytes / (1024 * 1024))} MB.`,
      );
    }

    await rename(tempPath, targetPath);
    return {
      sizeBytes,
      sha256: hash.digest('hex'),
    };
  } catch (error) {
    await rm(tempPath, { force: true });
    throw error;
  }
}

export function openDocumentReadStream(
  storageDir: string,
  datasetId: string,
  documentId: string,
): Readable | null {
  const filePath = resolveDocumentFilePath(storageDir, datasetId, documentId);
  if (!existsSync(filePath)) {
    return null;
  }
  return createReadStream(filePath);
}

export function removeDocumentFile(
  storageDir: string,
  datasetId: string,
  documentId: string,
): void {
  const filePath = resolveDocumentFilePath(storageDir, datasetId, documentId);
  rmSync(filePath, { force: true });
}

export function readDocumentBuffer(
  storageDir: string,
  datasetId: string,
  documentId: string,
): Buffer | null {
  const filePath = resolveDocumentFilePath(storageDir, datasetId, documentId);
  if (!existsSync(filePath)) {
    return null;
  }
  return readFileSync(filePath);
}

export function isTextDocumentBuffer(
  fileName: string,
  mimeType: string,
  buffer: Buffer,
): boolean {
  if (buffer.includes(0)) {
    return false;
  }
  const lowerMime = mimeType.toLowerCase();
  if (
    lowerMime.startsWith('text/') ||
    lowerMime.includes('json') ||
    lowerMime.includes('xml') ||
    lowerMime.includes('yaml') ||
    lowerMime.includes('sql') ||
    lowerMime.includes('turtle') ||
    lowerMime.includes('n-triples')
  ) {
    return true;
  }
  return /\.(csv|tsv|txt|md|markdown|json|jsonl|jsonld|ttl|turtle|n3|nt|owl|rdf|xml|sql|ddl|yaml|yml|html|htm)$/i.test(
    fileName,
  );
}

export function removeDatasetStorage(
  storageDir: string,
  datasetId: string,
): void {
  const datasetDir = resolveDatasetStorageDir(storageDir, datasetId);
  rmSync(datasetDir, { recursive: true, force: true });
}
