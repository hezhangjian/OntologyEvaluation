import { randomBytes } from 'node:crypto';
import type {
  CreateDataSourceReq,
  DataSource,
  DataSourcePage,
  DataSourceType,
  UpdateDataSourceReq,
} from '@ontology-evaluation/api/types';
import { count, desc, eq } from 'drizzle-orm';
import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { AppDatabase } from '../db/index.js';
import {
  buildCreatedDataSourceBinding,
  buildUpdatedDataSourceBinding,
  resolveStoredDataSourceBinding,
  toPublicDataSource,
  type StoredDataSource,
  type StoredDataSourceConfig,
} from './data-source-config.js';

export const dataSource = sqliteTable(
  'data_source',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    type: text('type').$type<DataSourceType>().notNull(),
    config: text('config', { mode: 'json' })
      .$type<StoredDataSourceConfig>()
      .notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_data_source_updated_at_id').on(table.updatedAt, table.id),
    index('idx_data_source_type').on(table.type),
  ],
);

type DataSourceRow = typeof dataSource.$inferSelect;

export function ensureDataSourceTable(db: AppDatabase): void {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS data_source (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL,
      config TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_data_source_updated_at_id
      ON data_source (updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_data_source_type
      ON data_source (type);
  `);
}

function toStoredDataSource(row: DataSourceRow): StoredDataSource {
  const binding = resolveStoredDataSourceBinding(row.type, row.config);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...binding,
  };
}

export function getStoredDataSource(
  db: AppDatabase,
  id: string,
): StoredDataSource | null {
  const row = db.select().from(dataSource).where(eq(dataSource.id, id)).get();
  return row ? toStoredDataSource(row) : null;
}

export function listDataSources(
  db: AppDatabase,
  limit: number,
  offset: number,
): DataSourcePage {
  const totalRow = db.select({ total: count() }).from(dataSource).get();
  const rows = db
    .select()
    .from(dataSource)
    .orderBy(desc(dataSource.updatedAt), desc(dataSource.id))
    .limit(limit)
    .offset(offset)
    .all();

  return {
    items: rows.map((row) => toPublicDataSource(toStoredDataSource(row))),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function getDataSource(
  db: AppDatabase,
  id: string,
): DataSource | null {
  const stored = getStoredDataSource(db, id);
  return stored ? toPublicDataSource(stored) : null;
}

export function createDataSource(
  db: AppDatabase,
  req: CreateDataSourceReq,
): DataSource {
  const id = `src_${randomBytes(6).toString('hex')}`;
  const name = req.name.trim();
  const description = (req.description ?? '').trim();
  const binding = buildCreatedDataSourceBinding(req);
  const now = new Date().toISOString();

  db.insert(dataSource)
    .values({
      id,
      name,
      description,
      type: binding.type,
      config: binding.config,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return toPublicDataSource({
    id,
    name,
    description,
    createdAt: now,
    updatedAt: now,
    ...binding,
  });
}

export function updateDataSource(
  db: AppDatabase,
  id: string,
  req: UpdateDataSourceReq,
): DataSource | null {
  return db.transaction((tx) => {
    const row = tx.select().from(dataSource).where(eq(dataSource.id, id)).get();
    if (!row) {
      return null;
    }

    const current = toStoredDataSource(row);
    const name = req.name !== undefined ? req.name.trim() : current.name;
    const description =
      req.description !== undefined
        ? req.description.trim()
        : current.description;
    const binding = buildUpdatedDataSourceBinding(current, req);
    const updatedAt = new Date().toISOString();

    tx.update(dataSource)
      .set({
        name,
        description,
        type: binding.type,
        config: binding.config,
        updatedAt,
      })
      .where(eq(dataSource.id, id))
      .run();

    return toPublicDataSource({
      id,
      name,
      description,
      createdAt: current.createdAt,
      updatedAt,
      ...binding,
    });
  });
}

export class DataSourceInUseError extends Error {
  constructor(
    message = 'Cannot delete data source because it is referenced by one or more dataset tables.',
  ) {
    super(message);
    this.name = 'DataSourceInUseError';
  }
}

function isForeignKeyConstraintError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (current instanceof Error) {
      if (current.message.includes('FOREIGN KEY constraint failed')) {
        return true;
      }
      if (
        'errcode' in current &&
        typeof current.errcode === 'number' &&
        current.errcode === 787
      ) {
        return true;
      }
      current = current.cause;
    } else {
      break;
    }
  }
  return false;
}

export function deleteDataSource(db: AppDatabase, id: string): boolean {
  try {
    const result = db.delete(dataSource).where(eq(dataSource.id, id)).run();
    return result.changes > 0;
  } catch (error) {
    if (isForeignKeyConstraintError(error)) {
      throw new DataSourceInUseError();
    }
    throw error;
  }
}
