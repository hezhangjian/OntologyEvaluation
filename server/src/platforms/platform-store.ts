import { randomBytes } from 'node:crypto';
import type {
  CreatePlatformReq,
  Platform,
  PlatformPage,
  UpdatePlatformReq,
} from '@ontology-evaluation/api/types';
import { count, desc, eq } from 'drizzle-orm';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import {
  ConnectorConfigValidationError,
  resolveConnectorConfig,
  toPublicPlatformConfig,
} from '../connectors/config-schema.js';
import { getConnectorDefinition } from '../connectors/registry.js';
import type { AppDatabase } from '../db/index.js';

export interface StoredPlatform {
  name: string;
  description: string;
  connectorId: string;
  config: Record<string, string>;
}

export const platforms = sqliteTable('platforms', {
  id: text('id').primaryKey(),
  data: text('data', { mode: 'json' }).$type<StoredPlatform>().notNull(),
  updatedAt: text('updated_at').notNull(),
});

export function ensurePlatformsTable(db: AppDatabase): void {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS platforms (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

function toPublicPlatform(id: string, data: StoredPlatform): Platform {
  const connector = getConnectorDefinition(data.connectorId);
  const { config, secretState } = toPublicPlatformConfig(
    connector?.configFields ?? [],
    data.config,
  );

  return {
    id,
    name: data.name,
    description: data.description,
    connectorId: data.connectorId,
    config,
    secretState,
  };
}

export function getStoredPlatform(
  db: AppDatabase,
  id: string,
): { id: string; data: StoredPlatform } | null {
  const row = db.select().from(platforms).where(eq(platforms.id, id)).get();
  return row ? { id: row.id, data: row.data } : null;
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
    .orderBy(desc(platforms.updatedAt))
    .limit(limit)
    .offset(offset)
    .all();

  return {
    items: rows.map((row) => toPublicPlatform(row.id, row.data)),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function getPlatform(db: AppDatabase, id: string): Platform | null {
  const stored = getStoredPlatform(db, id);
  return stored ? toPublicPlatform(stored.id, stored.data) : null;
}

export function createPlatform(
  db: AppDatabase,
  req: CreatePlatformReq,
): Platform {
  const connectorId = req.connectorId.trim();
  const connector = getConnectorDefinition(connectorId);
  if (!connector) {
    throw new ConnectorConfigValidationError(
      `Unknown connector '${connectorId}'.`,
    );
  }

  const config = resolveConnectorConfig({
    fields: connector.configFields ?? [],
    incomingConfig: req.config,
  });

  const id = `plat_${randomBytes(6).toString('hex')}`;
  const data: StoredPlatform = {
    name: req.name.trim(),
    description: (req.description ?? '').trim(),
    connectorId,
    config,
  };

  db.insert(platforms)
    .values({ id, data, updatedAt: new Date().toISOString() })
    .run();

  return toPublicPlatform(id, data);
}

export function updatePlatform(
  db: AppDatabase,
  id: string,
  req: UpdatePlatformReq,
): Platform | null {
  const current = getStoredPlatform(db, id);
  if (!current) {
    return null;
  }

  const connector = getConnectorDefinition(current.data.connectorId);
  if (!connector) {
    throw new ConnectorConfigValidationError(
      `Unknown connector '${current.data.connectorId}'.`,
    );
  }

  const nextConfig = resolveConnectorConfig({
    fields: connector.configFields ?? [],
    incomingConfig: req.config,
    existingConfig: current.data.config,
    clearSecrets: req.clearSecrets,
  });

  const data: StoredPlatform = {
    name: req.name !== undefined ? req.name.trim() : current.data.name,
    description:
      req.description !== undefined
        ? req.description.trim()
        : current.data.description,
    connectorId: current.data.connectorId,
    config: nextConfig,
  };

  db.update(platforms)
    .set({ data, updatedAt: new Date().toISOString() })
    .where(eq(platforms.id, id))
    .run();

  return toPublicPlatform(id, data);
}

export function deletePlatform(db: AppDatabase, id: string): boolean {
  const result = db.delete(platforms).where(eq(platforms.id, id)).run();
  return result.changes > 0;
}
