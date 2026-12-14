import { randomBytes } from 'node:crypto';
import type {
  CreateDatasetReq,
  Dataset,
  DatasetPage,
  UpdateDatasetReq,
} from '@ontology-evaluation/api/types';
import { count, desc, eq } from 'drizzle-orm';
import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { AppDatabase } from '../db/index.js';

export const datasets = sqliteTable(
  'datasets',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('idx_datasets_updated_at').on(table.updatedAt)],
);

type DatasetRow = typeof datasets.$inferSelect;

export function ensureDatasetsTable(db: AppDatabase): void {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS datasets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_datasets_updated_at
      ON datasets (updated_at DESC);
  `);
}

function toPublicDataset(row: DatasetRow): Dataset {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
  };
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
    .orderBy(desc(datasets.updatedAt), desc(datasets.id))
    .limit(limit)
    .offset(offset)
    .all();

  return {
    items: rows.map(toPublicDataset),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function getDataset(db: AppDatabase, id: string): Dataset | null {
  const row = db.select().from(datasets).where(eq(datasets.id, id)).get();
  return row ? toPublicDataset(row) : null;
}

export function createDataset(
  db: AppDatabase,
  req: CreateDatasetReq,
): Dataset {
  const id = `ds_${randomBytes(6).toString('hex')}`;
  const name = req.name.trim();
  const description = (req.description ?? '').trim();
  const now = new Date().toISOString();

  db.insert(datasets)
    .values({
      id,
      name,
      description,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return { id, name, description };
}

export function updateDataset(
  db: AppDatabase,
  id: string,
  req: UpdateDatasetReq,
): Dataset | null {
  const updates: Partial<typeof datasets.$inferInsert> = {
    updatedAt: new Date().toISOString(),
  };
  if (req.name !== undefined) {
    updates.name = req.name.trim();
  }
  if (req.description !== undefined) {
    updates.description = req.description.trim();
  }

  const row = db
    .update(datasets)
    .set(updates)
    .where(eq(datasets.id, id))
    .returning()
    .get();

  return row ? toPublicDataset(row) : null;
}

export function deleteDataset(db: AppDatabase, id: string): boolean {
  const result = db.delete(datasets).where(eq(datasets.id, id)).run();
  return result.changes > 0;
}
