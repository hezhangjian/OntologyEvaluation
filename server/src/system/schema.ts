import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { AppDatabase } from '../db/index.js';

export const auditEvent = sqliteTable(
  'audit_event',
  {
    id: text('id').primaryKey(),
    action: text('action').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id'),
    summary: text('summary').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    index('idx_audit_event_created_at_id').on(table.createdAt, table.id),
    index('idx_audit_event_entity_type_created_at').on(
      table.entityType,
      table.createdAt,
    ),
  ],
);

export function ensureSystemTables(db: AppDatabase): void {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS audit_event (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_event_created_at_id
      ON audit_event (created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_event_entity_type_created_at
      ON audit_event (entity_type, created_at DESC);
  `);
}
