import { randomBytes } from 'node:crypto';
import type {
  CreateDatasetReq,
  Dataset,
  DatasetPage,
  UpdateDatasetReq,
} from '@ontology-evaluation/api/types';
import { count, desc, eq, inArray } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.js';
import {
  dataset,
  datasetDocument,
  datasetQaPair,
  datasetTable,
} from './schema.js';
import { removeDatasetStorage } from './storage.js';

type DatasetRow = typeof dataset.$inferSelect;

interface DatasetCounts {
  documentCount: number;
  tableCount: number;
  qaPairCount: number;
}

const EMPTY_COUNTS: DatasetCounts = {
  documentCount: 0,
  tableCount: 0,
  qaPairCount: 0,
};

function toPublicDataset(row: DatasetRow, counts: DatasetCounts): Dataset {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    documentCount: counts.documentCount,
    tableCount: counts.tableCount,
    qaPairCount: counts.qaPairCount,
  };
}

function loadDatasetCountsMap(
  db: AppDatabase,
  datasetIds: readonly string[],
): Map<string, DatasetCounts> {
  const result = new Map<string, DatasetCounts>();
  if (datasetIds.length === 0) {
    return result;
  }

  for (const id of datasetIds) {
    result.set(id, { documentCount: 0, tableCount: 0, qaPairCount: 0 });
  }

  const docCounts = db
    .select({
      datasetId: datasetDocument.datasetId,
      total: count(),
    })
    .from(datasetDocument)
    .where(inArray(datasetDocument.datasetId, [...datasetIds]))
    .groupBy(datasetDocument.datasetId)
    .all();

  for (const row of docCounts) {
    const entry = result.get(row.datasetId);
    if (entry) {
      entry.documentCount = row.total;
    }
  }

  const tblCounts = db
    .select({
      datasetId: datasetTable.datasetId,
      total: count(),
    })
    .from(datasetTable)
    .where(inArray(datasetTable.datasetId, [...datasetIds]))
    .groupBy(datasetTable.datasetId)
    .all();

  for (const row of tblCounts) {
    const entry = result.get(row.datasetId);
    if (entry) {
      entry.tableCount = row.total;
    }
  }

  const qaCounts = db
    .select({
      datasetId: datasetQaPair.datasetId,
      total: count(),
    })
    .from(datasetQaPair)
    .where(inArray(datasetQaPair.datasetId, [...datasetIds]))
    .groupBy(datasetQaPair.datasetId)
    .all();

  for (const row of qaCounts) {
    const entry = result.get(row.datasetId);
    if (entry) {
      entry.qaPairCount = row.total;
    }
  }

  return result;
}

export function datasetExists(db: AppDatabase, datasetId: string): boolean {
  const row = db
    .select({ id: dataset.id })
    .from(dataset)
    .where(eq(dataset.id, datasetId))
    .get();
  return Boolean(row);
}

export function listDatasets(
  db: AppDatabase,
  limit: number,
  offset: number,
  q?: string,
): DatasetPage {
  const needle = q?.trim().toLowerCase() ?? '';
  if (needle) {
    const matched = db
      .select()
      .from(dataset)
      .orderBy(desc(dataset.updatedAt), desc(dataset.id))
      .all()
      .filter(
        (row) =>
          row.name.toLowerCase().includes(needle) ||
          row.description.toLowerCase().includes(needle),
      );
    const slice = matched.slice(offset, offset + limit);
    const countsMap = loadDatasetCountsMap(
      db,
      slice.map((row) => row.id),
    );
    return {
      items: slice.map((row) =>
        toPublicDataset(
          row,
          countsMap.get(row.id) ?? EMPTY_COUNTS,
        ),
      ),
      total: matched.length,
      limit,
      offset,
    };
  }

  const totalRow = db.select({ total: count() }).from(dataset).get();
  const rows = db
    .select()
    .from(dataset)
    .orderBy(desc(dataset.updatedAt), desc(dataset.id))
    .limit(limit)
    .offset(offset)
    .all();

  const countsMap = loadDatasetCountsMap(
    db,
    rows.map((row) => row.id),
  );

  return {
    items: rows.map((row) =>
      toPublicDataset(row, countsMap.get(row.id) ?? EMPTY_COUNTS),
    ),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function getDataset(db: AppDatabase, id: string): Dataset | null {
  const row = db.select().from(dataset).where(eq(dataset.id, id)).get();
  if (!row) {
    return null;
  }
  const countsMap = loadDatasetCountsMap(db, [row.id]);
  return toPublicDataset(row, countsMap.get(row.id) ?? EMPTY_COUNTS);
}

export function createDataset(
  db: AppDatabase,
  req: CreateDatasetReq,
): Dataset {
  const id = `ds_${randomBytes(6).toString('hex')}`;
  const name = req.name.trim();
  const description = (req.description ?? '').trim();
  const now = new Date().toISOString();

  db.insert(dataset)
    .values({
      id,
      name,
      description,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return {
    id,
    name,
    description,
    documentCount: 0,
    tableCount: 0,
    qaPairCount: 0,
  };
}

export function updateDataset(
  db: AppDatabase,
  id: string,
  req: UpdateDatasetReq,
): Dataset | null {
  const updates: Partial<typeof dataset.$inferInsert> = {
    updatedAt: new Date().toISOString(),
  };
  if (req.name !== undefined) {
    updates.name = req.name.trim();
  }
  if (req.description !== undefined) {
    updates.description = req.description.trim();
  }

  const row = db
    .update(dataset)
    .set(updates)
    .where(eq(dataset.id, id))
    .returning()
    .get();

  if (!row) {
    return null;
  }

  const countsMap = loadDatasetCountsMap(db, [row.id]);
  return toPublicDataset(row, countsMap.get(row.id) ?? EMPTY_COUNTS);
}

export function deleteDataset(
  db: AppDatabase,
  storageDir: string,
  id: string,
): boolean {
  const result = db.delete(dataset).where(eq(dataset.id, id)).run();
  if (result.changes === 0) {
    return false;
  }
  removeDatasetStorage(storageDir, id);
  return true;
}
