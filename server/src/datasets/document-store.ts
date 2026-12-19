import { randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';
import type {
  DatasetDocument,
  DatasetDocumentPage,
} from '@ontology-evaluation/api/types';
import { and, asc, count, eq } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.js';
import { datasetExists } from './dataset-store.js';
import {
  DatasetConflictError,
  DatasetNotFoundError,
} from './errors.js';
import { dataset, datasetDocument } from './schema.js';
import {
  inferDocumentMimeType,
  isTextDocumentBuffer,
  normalizeDocumentFileName,
  readDocumentBuffer,
  removeDocumentFile,
  writeDocumentStreamToDisk,
} from './storage.js';

export interface LoadedDatasetDocument {
  document: DatasetDocument;
  buffer: Buffer;
  contentText?: string;
}

type DatasetDocumentRow = typeof datasetDocument.$inferSelect;

function toPublicDatasetDocument(row: DatasetDocumentRow): DatasetDocument {
  return {
    id: row.id,
    datasetId: row.datasetId,
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    sha256: row.sha256,
    createdAt: row.createdAt,
  };
}

export function listDatasetDocuments(
  db: AppDatabase,
  datasetId: string,
  limit: number,
  offset: number,
): DatasetDocumentPage | null {
  if (!datasetExists(db, datasetId)) {
    return null;
  }

  const totalRow = db
    .select({ total: count() })
    .from(datasetDocument)
    .where(eq(datasetDocument.datasetId, datasetId))
    .get();

  const rows = db
    .select()
    .from(datasetDocument)
    .where(eq(datasetDocument.datasetId, datasetId))
    .orderBy(asc(datasetDocument.createdAt), asc(datasetDocument.id))
    .limit(limit)
    .offset(offset)
    .all();

  return {
    items: rows.map(toPublicDatasetDocument),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function listAllDatasetDocuments(
  db: AppDatabase,
  datasetId: string,
): DatasetDocument[] {
  const rows = db
    .select()
    .from(datasetDocument)
    .where(eq(datasetDocument.datasetId, datasetId))
    .orderBy(asc(datasetDocument.createdAt), asc(datasetDocument.id))
    .all();
  return rows.map(toPublicDatasetDocument);
}

export function loadDatasetDocumentsWithContent(
  db: AppDatabase,
  storageDir: string,
  datasetId: string,
  maxTextBytes = 2 * 1024 * 1024,
): LoadedDatasetDocument[] {
  const docs = listAllDatasetDocuments(db, datasetId);
  const out: LoadedDatasetDocument[] = [];
  for (const doc of docs) {
    if (!doc.id) {
      continue;
    }
    const buffer = readDocumentBuffer(storageDir, datasetId, doc.id);
    if (!buffer) {
      continue;
    }
    const canDecodeText =
      buffer.byteLength <= maxTextBytes &&
      isTextDocumentBuffer(doc.fileName ?? '', doc.mimeType ?? '', buffer);
    out.push({
      document: doc,
      buffer,
      ...(canDecodeText ? { contentText: buffer.toString('utf8') } : {}),
    });
  }
  return out;
}

export function getDatasetDocument(
  db: AppDatabase,
  datasetId: string,
  documentId: string,
): DatasetDocument | null {
  const row = db
    .select()
    .from(datasetDocument)
    .where(
      and(
        eq(datasetDocument.datasetId, datasetId),
        eq(datasetDocument.id, documentId),
      ),
    )
    .get();

  return row ? toPublicDatasetDocument(row) : null;
}

function documentFileNameExists(
  db: AppDatabase,
  datasetId: string,
  fileName: string,
): boolean {
  const existing = db
    .select({ id: datasetDocument.id })
    .from(datasetDocument)
    .where(
      and(
        eq(datasetDocument.datasetId, datasetId),
        eq(datasetDocument.fileName, fileName),
      ),
    )
    .get();
  return Boolean(existing);
}

export async function uploadDatasetDocument(
  db: AppDatabase,
  storageDir: string,
  datasetId: string,
  upload: {
    fileName: string;
    mimeType?: string;
    stream: Readable & { truncated?: boolean };
    maxBytes?: number;
  },
): Promise<DatasetDocument> {
  const fileName = normalizeDocumentFileName(upload.fileName);
  const mimeType = inferDocumentMimeType(fileName, upload.mimeType);

  if (!datasetExists(db, datasetId)) {
    upload.stream.resume();
    throw new DatasetNotFoundError();
  }

  if (documentFileNameExists(db, datasetId, fileName)) {
    upload.stream.resume();
    throw new DatasetConflictError(
      `Document '${fileName}' already exists in this dataset.`,
    );
  }

  const documentId = `doc_${randomBytes(6).toString('hex')}`;
  const { sizeBytes, sha256 } = await writeDocumentStreamToDisk({
    storageDir,
    datasetId,
    documentId,
    stream: upload.stream,
    maxBytes: upload.maxBytes,
  });

  const createdAt = new Date().toISOString();

  try {
    return db.transaction((tx) => {
      const parent = tx
        .select({ id: dataset.id })
        .from(dataset)
        .where(eq(dataset.id, datasetId))
        .get();
      if (!parent) {
        throw new DatasetNotFoundError();
      }

      const duplicate = tx
        .select({ id: datasetDocument.id })
        .from(datasetDocument)
        .where(
          and(
            eq(datasetDocument.datasetId, datasetId),
            eq(datasetDocument.fileName, fileName),
          ),
        )
        .get();
      if (duplicate) {
        throw new DatasetConflictError(
          `Document '${fileName}' already exists in this dataset.`,
        );
      }

      tx.insert(datasetDocument)
        .values({
          id: documentId,
          datasetId,
          fileName,
          mimeType,
          sizeBytes,
          sha256,
          createdAt,
        })
        .run();

      tx.update(dataset)
        .set({ updatedAt: createdAt })
        .where(eq(dataset.id, datasetId))
        .run();

      return {
        id: documentId,
        datasetId,
        fileName,
        mimeType,
        sizeBytes,
        sha256,
        createdAt,
      };
    });
  } catch (error) {
    removeDocumentFile(storageDir, datasetId, documentId);
    throw error;
  }
}

export function deleteDatasetDocument(
  db: AppDatabase,
  storageDir: string,
  datasetId: string,
  documentId: string,
): boolean {
  const deleted = db.transaction((tx) => {
    const result = tx
      .delete(datasetDocument)
      .where(
        and(
          eq(datasetDocument.datasetId, datasetId),
          eq(datasetDocument.id, documentId),
        ),
      )
      .run();

    if (result.changes === 0) {
      return false;
    }

    tx.update(dataset)
      .set({ updatedAt: new Date().toISOString() })
      .where(eq(dataset.id, datasetId))
      .run();

    return true;
  });

  if (deleted) {
    removeDocumentFile(storageDir, datasetId, documentId);
  }

  return deleted;
}
