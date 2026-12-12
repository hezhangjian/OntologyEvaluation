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

interface StoredPlatform {
  name: string;
  description: string;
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
    items: rows.map((row) => ({ id: row.id, ...row.data })),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function getPlatform(db: AppDatabase, id: string): Platform | null {
  const row = db.select().from(platforms).where(eq(platforms.id, id)).get();
  return row ? { id: row.id, ...row.data } : null;
}

export function createPlatform(
  db: AppDatabase,
  req: CreatePlatformReq,
): Platform {
  const id = `plat_${randomBytes(6).toString('hex')}`;
  const data: StoredPlatform = {
    name: req.name.trim(),
    description: (req.description ?? '').trim(),
  };

  db.insert(platforms)
    .values({ id, data, updatedAt: new Date().toISOString() })
    .run();

  return { id, ...data };
}

export function updatePlatform(
  db: AppDatabase,
  id: string,
  req: UpdatePlatformReq,
): Platform | null {
  const current = getPlatform(db, id);
  if (!current) {
    return null;
  }

  const data: StoredPlatform = {
    name: req.name !== undefined ? req.name.trim() : (current.name ?? ''),
    description:
      req.description !== undefined
        ? req.description.trim()
        : (current.description ?? ''),
  };

  db.update(platforms)
    .set({ data, updatedAt: new Date().toISOString() })
    .where(eq(platforms.id, id))
    .run();

  return { id, ...data };
}

export function deletePlatform(db: AppDatabase, id: string): boolean {
  const result = db.delete(platforms).where(eq(platforms.id, id)).run();
  return result.changes > 0;
}
