import {
  DatasetQaPairImportMode,
  type CreateDatasetSnapshotReq,
  type Dataset,
  type DatasetSnapshot,
  type DatasetSnapshotPage,
  type QaPairDifficulty,
} from '@ontology-evaluation/api/types';
import { and, count, desc, eq } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.js';
import { generateId } from '../shared/errors.js';
import { datasetExists, getDataset } from './dataset-store.js';
import { listAllDatasetDocuments } from './document-store.js';
import { DatasetNotFoundError } from './errors.js';
import {
  importDatasetQaPairsBatch,
  listAllDatasetQaPairs,
} from './qa-pair-store.js';
import { datasetSnapshot, type StoredSnapshotQaPair } from './schema.js';

type DatasetSnapshotRow = typeof datasetSnapshot.$inferSelect;

function toPublicSnapshot(row: DatasetSnapshotRow): DatasetSnapshot {
  return {
    id: row.id,
    datasetId: row.datasetId,
    label: row.label,
    notes: row.notes,
    documentCount: row.documentCount,
    qaPairCount: row.qaPairCount,
    documentManifest: Array.isArray(row.documentManifest)
      ? row.documentManifest
      : [],
    createdAt: row.createdAt,
  };
}

export function listDatasetSnapshots(
  db: AppDatabase,
  datasetId: string,
  limit: number,
  offset: number,
): DatasetSnapshotPage {
  if (!datasetExists(db, datasetId)) {
    throw new DatasetNotFoundError();
  }

  const totalRow = db
    .select({ total: count() })
    .from(datasetSnapshot)
    .where(eq(datasetSnapshot.datasetId, datasetId))
    .get();

  const rows = db
    .select()
    .from(datasetSnapshot)
    .where(eq(datasetSnapshot.datasetId, datasetId))
    .orderBy(desc(datasetSnapshot.createdAt), desc(datasetSnapshot.id))
    .limit(limit)
    .offset(offset)
    .all();

  return {
    items: rows.map(toPublicSnapshot),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function createDatasetSnapshot(
  db: AppDatabase,
  datasetId: string,
  req: CreateDatasetSnapshotReq,
): DatasetSnapshot {
  if (!datasetExists(db, datasetId)) {
    throw new DatasetNotFoundError();
  }

  const docs = listAllDatasetDocuments(db, datasetId);
  const qaPairs = listAllDatasetQaPairs(db, datasetId);

  const storedQaPairs: StoredSnapshotQaPair[] = qaPairs.map((qa) => ({
    question: qa.question ?? '',
    answer: qa.answer ?? '',
    category: qa.category ?? '',
    difficulty: qa.difficulty ?? '',
    tags: qa.tags ?? [],
    gradingRubric: qa.gradingRubric ?? '',
  }));
  const documentManifest = docs
    .map((doc) => doc.fileName ?? '')
    .filter(Boolean);

  const id = generateId('snap');
  const createdAt = new Date().toISOString();
  const label = req.label.trim();
  const notes = (req.notes ?? '').trim();

  db.insert(datasetSnapshot)
    .values({
      id,
      datasetId,
      label,
      notes,
      documentCount: docs.length,
      qaPairCount: storedQaPairs.length,
      qaPairs: storedQaPairs,
      documentManifest,
      createdAt,
    })
    .run();

  return {
    id,
    datasetId,
    label,
    notes,
    documentCount: docs.length,
    qaPairCount: storedQaPairs.length,
    documentManifest,
    createdAt,
  };
}

export function restoreDatasetSnapshot(
  db: AppDatabase,
  datasetId: string,
  snapshotId: string,
): Dataset {
  if (!datasetExists(db, datasetId)) {
    throw new DatasetNotFoundError();
  }

  const snap = db
    .select()
    .from(datasetSnapshot)
    .where(
      and(
        eq(datasetSnapshot.id, snapshotId),
        eq(datasetSnapshot.datasetId, datasetId),
      ),
    )
    .get();

  if (!snap) {
    throw new DatasetNotFoundError('Dataset snapshot not found.');
  }

  const savedItems = Array.isArray(snap.qaPairs) ? snap.qaPairs : [];
  if (savedItems.length === 0) {
    db.transaction((tx) => {
      db.$client
        .prepare('DELETE FROM dataset_qa_pair WHERE dataset_id = ?')
        .run(datasetId);
      db.$client
        .prepare('UPDATE dataset SET updated_at = ? WHERE id = ?')
        .run(new Date().toISOString(), datasetId);
      void tx;
    });
  } else {
    importDatasetQaPairsBatch(
      db,
      datasetId,
      savedItems.map((item) => ({
        question: item.question,
        answer: item.answer,
        category: item.category || undefined,
        difficulty: (item.difficulty || undefined) as
          | QaPairDifficulty
          | undefined,
        tags: item.tags,
        gradingRubric: item.gradingRubric || undefined,
      })),
      DatasetQaPairImportMode.replace,
    );
  }

  return getDataset(db, datasetId)!;
}

export function deleteDatasetSnapshot(
  db: AppDatabase,
  datasetId: string,
  snapshotId: string,
): boolean {
  if (!datasetExists(db, datasetId)) {
    throw new DatasetNotFoundError();
  }
  const result = db
    .delete(datasetSnapshot)
    .where(
      and(
        eq(datasetSnapshot.id, snapshotId),
        eq(datasetSnapshot.datasetId, datasetId),
      ),
    )
    .run();
  return result.changes > 0;
}
