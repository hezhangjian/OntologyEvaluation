import type {
  ConnectorId,
  DatasetDocument,
  QualityGateConfig,
  ReportItemComparison,
  ReportSourceType,
  ReportSummary,
} from '@ontology-evaluation/api/types';
import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { AppDatabase } from '../db/index.js';

export const report = sqliteTable(
  'report',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    evaluationName: text('evaluation_name').notNull().default(''),
    sourceType: text('source_type')
      .$type<ReportSourceType>()
      .notNull()
      .default('evaluation'),
    platformId: text('platform_id').notNull(),
    platformName: text('platform_name').notNull(),
    connectorId: text('connector_id').$type<ConnectorId>(),
    datasetId: text('dataset_id').notNull(),
    datasetName: text('dataset_name').notNull(),
    modelingSummary: text('modeling_summary').notNull().default(''),
    notes: text('notes').notNull().default(''),
    tags: text('tags', { mode: 'json' })
      .$type<string[]>()
      .notNull()
      .default([]),
    qualityGate: text('quality_gate', { mode: 'json' }).$type<
      QualityGateConfig | null
    >(),
    ontologyFileName: text('ontology_file_name').notNull().default(''),
    ontologyText: text('ontology_text').notNull().default(''),
    sourceDocuments: text('source_documents', { mode: 'json' })
      .$type<DatasetDocument[]>()
      .notNull()
      .default([]),
    summary: text('summary', { mode: 'json' }).$type<ReportSummary>().notNull(),
    items: text('items', { mode: 'json' })
      .$type<ReportItemComparison[]>()
      .notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_report_created_at_id').on(table.createdAt, table.id),
    index('idx_report_updated_at_id').on(table.updatedAt, table.id),
    index('idx_report_platform_id').on(table.platformId),
    index('idx_report_dataset_id').on(table.datasetId),
  ],
);

export function ensureReportTable(db: AppDatabase): void {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS report (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      evaluation_name TEXT NOT NULL DEFAULT '',
      source_type TEXT NOT NULL DEFAULT 'evaluation',
      platform_id TEXT NOT NULL,
      platform_name TEXT NOT NULL,
      connector_id TEXT,
      dataset_id TEXT NOT NULL,
      dataset_name TEXT NOT NULL,
      modeling_summary TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '[]',
      quality_gate TEXT,
      ontology_file_name TEXT NOT NULL DEFAULT '',
      ontology_text TEXT NOT NULL DEFAULT '',
      source_documents TEXT NOT NULL DEFAULT '[]',
      summary TEXT NOT NULL,
      items TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_report_created_at_id
      ON report (created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_report_updated_at_id
      ON report (updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_report_platform_id
      ON report (platform_id);
    CREATE INDEX IF NOT EXISTS idx_report_dataset_id
      ON report (dataset_id);
  `);
}
