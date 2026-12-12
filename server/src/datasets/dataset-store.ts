import { randomBytes } from 'node:crypto';
import type {
  CreateDatasetReq,
  Dataset,
  DatasetPage,
  UpdateDatasetReq,
} from '@ontology-evaluation/api/types';
import { count, desc, eq } from 'drizzle-orm';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { AppDatabase } from '../db/index.js';

interface StoredDataset {
  name: string;
  description: string;
}

export const datasets = sqliteTable('datasets', {
  id: text('id').primaryKey(),
  data: text('data', { mode: 'json' }).$type<StoredDataset>().notNull(),
  updatedAt: text('updated_at').notNull(),
});

export function ensureDatasetsTable(db: AppDatabase): void {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS datasets (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

export function listDatasets(
  db: AppDatabase,
  limit: number,
  offset: number,
): DatasetPage {
  const totalRow = db.select({ total: count() }).from(datasets).get();
  const rows = db
    .select()
    .from(datasets)
    .orderBy(desc(datasets.updatedAt))
    .limit(limit)
    .offset(offset)
    .all();

  return {
    items: rows.map((row) => ({ id: row.id, ...row.data })),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function getDataset(db: AppDatabase, id: string): Dataset | null {
  const row = db.select().from(datasets).where(eq(datasets.id, id)).get();
  return row ? { id: row.id, ...row.data } : null;
}

export function createDataset(
  db: AppDatabase,
  req: CreateDatasetReq,
): Dataset {
  const id = `ds_${randomBytes(6).toString('hex')}`;
  const data: StoredDataset = {
    name: req.name.trim(),
    description: (req.description ?? '').trim(),
  };

  db.insert(datasets)
    .values({ id, data, updatedAt: new Date().toISOString() })
    .run();

  return { id, ...data };
}

export function updateDataset(
  db: AppDatabase,
  id: string,
  req: UpdateDatasetReq,
): Dataset | null {
  const current = getDataset(db, id);
  if (!current) {
    return null;
  }

  const data: StoredDataset = {
    name: req.name !== undefined ? req.name.trim() : (current.name ?? ''),
    description:
      req.description !== undefined
        ? req.description.trim()
        : (current.description ?? ''),
  };

  db.update(datasets)
    .set({ data, updatedAt: new Date().toISOString() })
    .where(eq(datasets.id, id))
    .run();

  return { id, ...data };
}

export function deleteDataset(db: AppDatabase, id: string): boolean {
  const result = db.delete(datasets).where(eq(datasets.id, id)).run();
  return result.changes > 0;
}
