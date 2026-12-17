import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import {
  dataSource,
  ensureDataSourceTable,
} from '../data-sources/data-source-store.js';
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

export const datasetDocument = sqliteTable(
  'dataset_document',
  {
    id: text('id').primaryKey(),
    datasetId: text('dataset_id')
      .notNull()
      .references(() => dataset.id, { onDelete: 'cascade' }),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    sha256: text('sha256').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('uni_dataset_document_dataset_id_file_name').on(
      table.datasetId,
      table.fileName,
    ),
    index('idx_dataset_document_dataset_id_created_at_id').on(
      table.datasetId,
      table.createdAt,
      table.id,
    ),
  ],
);

export const datasetTable = sqliteTable(
  'dataset_table',
  {
    id: text('id').primaryKey(),
    datasetId: text('dataset_id')
      .notNull()
      .references(() => dataset.id, { onDelete: 'cascade' }),
    dataSourceId: text('data_source_id')
      .notNull()
      .references(() => dataSource.id, { onDelete: 'restrict' }),
    schemaName: text('schema_name').notNull(),
    tableName: text('table_name').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex(
      'uni_dataset_table_dataset_id_data_source_id_schema_name_table_name',
    ).on(
      table.datasetId,
      table.dataSourceId,
      table.schemaName,
      table.tableName,
    ),
    index('idx_dataset_table_dataset_id_created_at_id').on(
      table.datasetId,
      table.createdAt,
      table.id,
    ),
    index('idx_dataset_table_data_source_id').on(table.dataSourceId),
  ],
);

export const datasetQaPair = sqliteTable(
  'dataset_qa_pair',
  {
    id: text('id').primaryKey(),
    datasetId: text('dataset_id')
      .notNull()
      .references(() => dataset.id, { onDelete: 'cascade' }),
    question: text('question').notNull(),
    answer: text('answer').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_dataset_qa_pair_dataset_id_created_at_id').on(
      table.datasetId,
      table.createdAt,
      table.id,
    ),
  ],
);

export function ensureDatasetTables(db: AppDatabase): void {
  ensureDataSourceTable(db);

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

    CREATE TABLE IF NOT EXISTS dataset_document (
      id TEXT PRIMARY KEY,
      dataset_id TEXT NOT NULL REFERENCES dataset(id) ON DELETE CASCADE,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uni_dataset_document_dataset_id_file_name
      ON dataset_document (dataset_id, file_name);
    CREATE INDEX IF NOT EXISTS idx_dataset_document_dataset_id_created_at_id
      ON dataset_document (dataset_id, created_at ASC, id ASC);

    CREATE TABLE IF NOT EXISTS dataset_table (
      id TEXT PRIMARY KEY,
      dataset_id TEXT NOT NULL REFERENCES dataset(id) ON DELETE CASCADE,
      data_source_id TEXT NOT NULL REFERENCES data_source(id) ON DELETE RESTRICT,
      schema_name TEXT NOT NULL,
      table_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uni_dataset_table_dataset_id_data_source_id_schema_name_table_name
      ON dataset_table (dataset_id, data_source_id, schema_name, table_name);
    CREATE INDEX IF NOT EXISTS idx_dataset_table_dataset_id_created_at_id
      ON dataset_table (dataset_id, created_at ASC, id ASC);
    CREATE INDEX IF NOT EXISTS idx_dataset_table_data_source_id
      ON dataset_table (data_source_id);

    CREATE TABLE IF NOT EXISTS dataset_qa_pair (
      id TEXT PRIMARY KEY,
      dataset_id TEXT NOT NULL REFERENCES dataset(id) ON DELETE CASCADE,
      question TEXT NOT NULL,
      answer TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_dataset_qa_pair_dataset_id_created_at_id
      ON dataset_qa_pair (dataset_id, created_at ASC, id ASC);
  `);
}
