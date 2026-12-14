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

export const dataset = sqliteTable(
  'dataset',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_dataset_updated_at_id').on(table.updatedAt, table.id),
  ],
);

type DatasetRow = typeof dataset.$inferSelect;

export function ensureDatasetTable(db: AppDatabase): void {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS dataset (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_dataset_updated_at_id
      ON dataset (updated_at DESC, id DESC);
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
  const totalRow = db.select({ total: count() }).from(dataset).get();
  const rows = db
    .select()
    .from(dataset)
    .orderBy(desc(dataset.updatedAt), desc(dataset.id))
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
  const row = db.select().from(dataset).where(eq(dataset.id, id)).get();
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

  db.insert(dataset)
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

  return row ? toPublicDataset(row) : null;
}

export function deleteDataset(db: AppDatabase, id: string): boolean {
  const result = db.delete(dataset).where(eq(dataset.id, id)).run();
  return result.changes > 0;
}
