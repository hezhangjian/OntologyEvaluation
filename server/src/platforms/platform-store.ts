import { randomBytes } from 'node:crypto';
import type {
  ConnectorId,
  CreatePlatformReq,
  Platform,
  PlatformPage,
  UpdatePlatformReq,
} from '@ontology-evaluation/api/types';
import { count, desc, eq } from 'drizzle-orm';
import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { AppDatabase } from '../db/index.js';
import {
  buildCreatedConnectorBinding,
  buildUpdatedConnectorBinding,
  resolveStoredConnectorBinding,
  toPublicPlatform,
  type StoredConnectorConfig,
  type StoredPlatform,
} from './platform-config.js';

export const platforms = sqliteTable(
  'platforms',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    connectorId: text('connector_id').$type<ConnectorId>(),
    config: text('config', { mode: 'json' }).$type<StoredConnectorConfig>(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_platforms_updated_at').on(table.updatedAt),
    index('idx_platforms_connector_id').on(table.connectorId),
  ],
);

type PlatformRow = typeof platforms.$inferSelect;

export function ensurePlatformsTable(db: AppDatabase): void {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS platforms (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      connector_id TEXT,
      config TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK (
        (connector_id IS NULL AND config IS NULL) OR
        (connector_id IS NOT NULL AND config IS NOT NULL)
      )
    );
    CREATE INDEX IF NOT EXISTS idx_platforms_updated_at
      ON platforms (updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_platforms_connector_id
      ON platforms (connector_id);
  `);
}

function toStoredPlatform(row: PlatformRow): StoredPlatform {
  const binding = resolveStoredConnectorBinding(row.connectorId, row.config);
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    ...binding,
  };
}

export function getStoredPlatform(
  db: AppDatabase,
  id: string,
): StoredPlatform | null {
  const row = db.select().from(platforms).where(eq(platforms.id, id)).get();
  return row ? toStoredPlatform(row) : null;
}

export function listPlatforms(
  db: AppDatabase,
  limit: number,
  offset: number,
): PlatformPage {
  const totalRow = db.select({ total: count() }).from(platforms).get();
  const rows = db
    .select()
    .from(platforms)
    .orderBy(desc(platforms.updatedAt), desc(platforms.id))
    .limit(limit)
    .offset(offset)
    .all();

  return {
    items: rows.map((row) => toPublicPlatform(toStoredPlatform(row))),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function getPlatform(db: AppDatabase, id: string): Platform | null {
  const stored = getStoredPlatform(db, id);
  return stored ? toPublicPlatform(stored) : null;
}

export function createPlatform(
  db: AppDatabase,
  req: CreatePlatformReq,
): Platform {
  const id = `plat_${randomBytes(6).toString('hex')}`;
  const name = req.name.trim();
  const description = (req.description ?? '').trim();
  const binding = buildCreatedConnectorBinding(req);
  const now = new Date().toISOString();

  db.insert(platforms)
    .values({
      id,
      name,
      description,
      connectorId: binding.connectorId,
      config: binding.config,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return toPublicPlatform({ id, name, description, ...binding });
}

export function updatePlatform(
  db: AppDatabase,
  id: string,
  req: UpdatePlatformReq,
): Platform | null {
  return db.transaction((tx) => {
    const row = tx.select().from(platforms).where(eq(platforms.id, id)).get();
    if (!row) {
      return null;
    }

    const current = toStoredPlatform(row);
    const name = req.name !== undefined ? req.name.trim() : current.name;
    const description =
      req.description !== undefined
        ? req.description.trim()
        : current.description;
    const binding = buildUpdatedConnectorBinding(current, req);
    const updatedAt = new Date().toISOString();

    tx.update(platforms)
      .set({
        name,
        description,
        connectorId: binding.connectorId,
        config: binding.config,
        updatedAt,
      })
      .where(eq(platforms.id, id))
      .run();

    return toPublicPlatform({ id, name, description, ...binding });
  });
}

export function deletePlatform(db: AppDatabase, id: string): boolean {
  const result = db.delete(platforms).where(eq(platforms.id, id)).run();
  return result.changes > 0;
}
