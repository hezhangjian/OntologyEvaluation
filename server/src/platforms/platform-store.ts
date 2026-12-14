import { randomBytes } from 'node:crypto';
import type {
  CreatePlatformReq,
  Platform,
  PlatformPage,
  UpdatePlatformReq,
} from '@ontology-evaluation/api/types';
import { count, desc, eq } from 'drizzle-orm';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { AppDatabase } from '../db/index.js';
import {
  buildCreatedPlatformData,
  buildUpdatedPlatformData,
  toPublicPlatform,
  type StoredPlatform,
} from './platform-config.js';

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
  const id = `plat_${randomBytes(6).toString('hex')}`;
  const data = buildCreatedPlatformData(req);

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

  const data = buildUpdatedPlatformData(current.data, req);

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
