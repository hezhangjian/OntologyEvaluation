import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { drizzle, type NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite';

export type AppDatabase = NodeSQLiteDatabase & {
  $client: DatabaseSync;
};

declare module 'fastify' {
  interface FastifyInstance {
    db: AppDatabase;
    dbPath: string;
    storageDir: string;
  }
}

export const DEFAULT_DATABASE_PATH = path.join(
  homedir(),
  '.ontology-evaluation',
  'ontology-evaluation.db',
);

export function resolveDatabasePath(): string {
  const configured = process.env.OE_DB_PATH?.trim();
  if (!configured) {
    return DEFAULT_DATABASE_PATH;
  }
  return configured === ':memory:' ? ':memory:' : path.resolve(configured);
}

export interface OpenedStorage {
  storageDir: string;
  cleanup: () => void;
}

export function openStorage(
  dbPath: string,
  configuredStorageDir = process.env.OE_STORAGE_DIR,
): OpenedStorage {
  const trimmed = configuredStorageDir?.trim();
  if (trimmed) {
    const resolved = path.resolve(trimmed);
    mkdirSync(resolved, { recursive: true });
    return { storageDir: resolved, cleanup: () => {} };
  }

  if (dbPath === ':memory:') {
    const tempDir = mkdtempSync(path.join(tmpdir(), 'oe-storage-'));
    return {
      storageDir: tempDir,
      cleanup: () => {
        rmSync(tempDir, { recursive: true, force: true });
      },
    };
  }

  const storageDir = path.join(path.dirname(dbPath), 'storage');
  mkdirSync(storageDir, { recursive: true });
  return { storageDir, cleanup: () => {} };
}

export function openDatabase(dbPath = resolveDatabasePath()): AppDatabase {
  if (dbPath !== ':memory:') {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const client = new DatabaseSync(dbPath);
  try {
    client.exec('PRAGMA journal_mode = WAL');
    client.exec('PRAGMA foreign_keys = ON');
    client.exec('PRAGMA busy_timeout = 5000');
    return drizzle({ client });
  } catch (error) {
    client.close();
    throw error;
  }
}
