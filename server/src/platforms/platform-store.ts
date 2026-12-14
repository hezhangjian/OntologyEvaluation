import { randomBytes } from 'node:crypto';
import type {
  ClonePlatformReq,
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
  PlatformConfigValidationError,
  resolvePlatformPrimaryAddress,
  resolveStoredConnectorBinding,
  toPublicPlatform,
  type StoredConnectorConfig,
  type StoredPlatform,
} from './platform-config.js';

export const platform = sqliteTable(
  'platform',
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
    index('idx_platform_updated_at_id').on(table.updatedAt, table.id),
    index('idx_platform_connector_id').on(table.connectorId),
  ],
);

type PlatformRow = typeof platform.$inferSelect;

export function ensurePlatformTable(db: AppDatabase): void {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS platform (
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
    CREATE INDEX IF NOT EXISTS idx_platform_updated_at_id
      ON platform (updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_platform_connector_id
      ON platform (connector_id);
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
  const row = db.select().from(platform).where(eq(platform.id, id)).get();
  return row ? toStoredPlatform(row) : null;
}

export function listPlatforms(
  db: AppDatabase,
  limit: number,
  offset: number,
  q?: string,
): PlatformPage {
  const needle = q?.trim().toLowerCase() ?? '';
  if (!needle) {
    const totalRow = db.select({ total: count() }).from(platform).get();
    const rows = db
      .select()
      .from(platform)
      .orderBy(desc(platform.updatedAt), desc(platform.id))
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

  const allPublic = db
    .select()
    .from(platform)
    .orderBy(desc(platform.updatedAt), desc(platform.id))
    .all()
    .map((row) => toPublicPlatform(toStoredPlatform(row)))
    .filter((item) => {
      const address = resolvePlatformPrimaryAddress(item);
      return (
        (item.name ?? '').toLowerCase().includes(needle) ||
        (item.description ?? '').toLowerCase().includes(needle) ||
        (item.connectorId ?? '').toLowerCase().includes(needle) ||
        address.toLowerCase().includes(needle)
      );
    });

  return {
    items: allPublic.slice(offset, offset + limit),
    total: allPublic.length,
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

  db.insert(platform)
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
    const row = tx.select().from(platform).where(eq(platform.id, id)).get();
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

    tx.update(platform)
      .set({
        name,
        description,
        connectorId: binding.connectorId,
        config: binding.config,
        updatedAt,
      })
      .where(eq(platform.id, id))
      .run();

    return toPublicPlatform({ id, name, description, ...binding });
  });
}

export function clonePlatform(
  db: AppDatabase,
  id: string,
  req?: ClonePlatformReq,
): Platform | null {
  const source = getStoredPlatform(db, id);
  if (!source) {
    return null;
  }

  const requestedName = req?.name?.trim();
  const defaultCloneName = `${source.name.slice(0, 25).trim()} (Copy)`;
  const name = requestedName || defaultCloneName;
  if (name.length > 32) {
    throw new PlatformConfigValidationError(
      'Platform name must not exceed 32 characters.',
    );
  }

  const newId = `plat_${randomBytes(6).toString('hex')}`;
  const now = new Date().toISOString();
  const clonedConfig =
    source.config !== null
      ? (structuredClone(source.config) as StoredConnectorConfig)
      : null;

  db.insert(platform)
    .values({
      id: newId,
      name,
      description: source.description,
      connectorId: source.connectorId,
      config: clonedConfig,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const binding = resolveStoredConnectorBinding(
    source.connectorId,
    clonedConfig,
  );
  return toPublicPlatform({
    id: newId,
    name,
    description: source.description,
    ...binding,
  });
}

export function deletePlatform(db: AppDatabase, id: string): boolean {
  const result = db.delete(platform).where(eq(platform.id, id)).run();
  return result.changes > 0;
}
