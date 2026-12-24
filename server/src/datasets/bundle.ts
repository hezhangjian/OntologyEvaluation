import { Readable } from 'node:stream';
import {
  DatasetBundleEncoding,
  DatasetQaPairImportMode,
  QaPairDifficulty,
  type CloneDatasetReq,
  type CreateDatasetQaPairReq,
  type Dataset,
  type DatasetBundle,
} from '@ontology-evaluation/api/types';
import type { AppDatabase } from '../db/index.js';
import { createDataset, deleteDataset, getDataset } from './dataset-store.js';
import {
  loadDatasetDocumentsWithContent,
  uploadDatasetDocument,
} from './document-store.js';
import { DatasetNotFoundError, DatasetValidationError } from './errors.js';
import {
  importDatasetQaPairsBatch,
  listAllDatasetQaPairs,
} from './qa-pair-store.js';

const MAX_BUNDLE_DOCUMENTS = 50;
const MAX_BUNDLE_QA_PAIRS = 2000;
const MAX_BUNDLE_DOCUMENT_BYTES = 10 * 1024 * 1024;
const VALID_DIFFICULTIES = new Set<string>(Object.values(QaPairDifficulty));

export function exportDatasetBundle(
  db: AppDatabase,
  storageDir: string,
  datasetId: string,
): DatasetBundle {
  const found = getDataset(db, datasetId);
  if (!found) {
    throw new DatasetNotFoundError();
  }

  const loadedDocs = loadDatasetDocumentsWithContent(
    db,
    storageDir,
    datasetId,
    MAX_BUNDLE_DOCUMENT_BYTES,
  );
  const qaPairs = listAllDatasetQaPairs(db, datasetId);

  return {
    schemaVersion: '1.0',
    exportedAt: new Date().toISOString(),
    name: found.name ?? '',
    description: found.description ?? '',
    documents: loadedDocs.map(({ document, buffer, contentText }) => ({
      fileName: document.fileName ?? 'document',
      mimeType: document.mimeType ?? 'application/octet-stream',
      encoding:
        contentText !== undefined
          ? DatasetBundleEncoding.utf8
          : DatasetBundleEncoding.base64,
      content:
        contentText !== undefined ? contentText : buffer.toString('base64'),
    })),
    qaPairs: qaPairs.map((qa) => ({
      question: qa.question ?? '',
      answer: qa.answer ?? '',
      category: qa.category ?? '',
      difficulty: qa.difficulty ?? null,
      tags: qa.tags ?? [],
      gradingRubric: qa.gradingRubric ?? '',
    })),
  };
}

export async function importDatasetBundle(
  db: AppDatabase,
  storageDir: string,
  bundle: DatasetBundle,
): Promise<Dataset> {
  const rawName = (bundle.name ?? '').trim();
  if (!rawName) {
    throw new DatasetValidationError(
      "Dataset bundle requires a non-empty 'name'.",
    );
  }
  const name = rawName.slice(0, 32);
  const description = (bundle.description ?? '').trim().slice(0, 1024);
  const documents = Array.isArray(bundle.documents) ? bundle.documents : [];
  const qaPairs = Array.isArray(bundle.qaPairs) ? bundle.qaPairs : [];

  if (documents.length > MAX_BUNDLE_DOCUMENTS) {
    throw new DatasetValidationError(
      `Dataset bundle cannot contain more than ${MAX_BUNDLE_DOCUMENTS} documents.`,
    );
  }
  if (qaPairs.length > MAX_BUNDLE_QA_PAIRS) {
    throw new DatasetValidationError(
      `Dataset bundle cannot contain more than ${MAX_BUNDLE_QA_PAIRS} QA pairs.`,
    );
  }

  const preparedDocs: Array<{
    fileName: string;
    mimeType: string;
    buffer: Buffer;
  }> = [];
  for (const doc of documents) {
    const fileName = String(doc?.fileName ?? '').trim();
    if (!fileName) {
      continue;
    }
    const encoding =
      doc.encoding === DatasetBundleEncoding.base64 ? 'base64' : 'utf8';
    const buffer = Buffer.from(String(doc.content ?? ''), encoding);
    if (buffer.byteLength > MAX_BUNDLE_DOCUMENT_BYTES) {
      throw new DatasetValidationError(
        `Bundle document '${fileName}' exceeds the 10 MB per-document limit.`,
      );
    }
    preparedDocs.push({
      fileName,
      mimeType: String(doc.mimeType ?? 'application/octet-stream'),
      buffer,
    });
  }

  const preparedQaPairs: CreateDatasetQaPairReq[] = [];
  for (const qa of qaPairs) {
    const question = String(qa?.question ?? '').trim();
    const answer = String(qa?.answer ?? '').trim();
    if (!question || !answer) {
      continue;
    }
    const rawDiff =
      typeof qa.difficulty === 'string' ? qa.difficulty.trim().toLowerCase() : '';
    const difficulty = VALID_DIFFICULTIES.has(rawDiff)
      ? (rawDiff as QaPairDifficulty)
      : undefined;
    preparedQaPairs.push({
      question: question.slice(0, 4096),
      answer: answer.slice(0, 8192),
      category: qa.category ? String(qa.category).trim().slice(0, 64) : undefined,
      difficulty,
      tags: Array.isArray(qa.tags) ? qa.tags.map(String) : undefined,
      gradingRubric: qa.gradingRubric
        ? String(qa.gradingRubric).trim().slice(0, 2048)
        : undefined,
    });
  }

  const created = createDataset(db, { name, description });
  const createdId = created.id!;

  try {
    for (const doc of preparedDocs) {
      await uploadDatasetDocument(db, storageDir, createdId, {
        fileName: doc.fileName,
        mimeType: doc.mimeType,
        stream: Readable.from(doc.buffer),
      });
    }

    if (preparedQaPairs.length > 0) {
      importDatasetQaPairsBatch(
        db,
        createdId,
        preparedQaPairs,
        DatasetQaPairImportMode.append,
      );
    }
    return getDataset(db, createdId)!;
  } catch (error) {
    deleteDataset(db, storageDir, createdId);
    throw error;
  }
}

export async function cloneDataset(
  db: AppDatabase,
  storageDir: string,
  datasetId: string,
  req?: CloneDatasetReq,
): Promise<Dataset> {
  const source = getDataset(db, datasetId);
  if (!source) {
    throw new DatasetNotFoundError();
  }

  const requestedName = req?.name?.trim();
  const defaultName = `${(source.name ?? 'Dataset').slice(0, 25).trim()} (Copy)`;
  const cloneName = requestedName || defaultName;
  if (cloneName.length > 32) {
    throw new DatasetValidationError(
      'Dataset name must not exceed 32 characters.',
    );
  }

  const loadedDocs = loadDatasetDocumentsWithContent(db, storageDir, datasetId);
  const qaPairs = listAllDatasetQaPairs(db, datasetId);

  const created = createDataset(db, {
    name: cloneName,
    description: source.description ?? '',
  });
  const newId = created.id!;

  try {
    for (const { document, buffer } of loadedDocs) {
      await uploadDatasetDocument(db, storageDir, newId, {
        fileName: document.fileName ?? 'document',
        mimeType: document.mimeType,
        stream: Readable.from(buffer),
      });
    }

    if (qaPairs.length > 0) {
      importDatasetQaPairsBatch(
        db,
        newId,
        qaPairs.map((qa) => ({
          question: qa.question ?? '',
          answer: qa.answer ?? '',
          category: qa.category,
          difficulty: qa.difficulty,
          tags: qa.tags,
          gradingRubric: qa.gradingRubric,
        })),
        DatasetQaPairImportMode.append,
      );
    }
    return getDataset(db, newId)!;
  } catch (error) {
    deleteDataset(db, storageDir, newId);
    throw error;
  }
}
