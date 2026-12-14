import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { drizzle, type NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite';

export type AppDatabase = NodeSQLiteDatabase & {
  $client: DatabaseSync;
};

declare module 'fastify' {
  interface FastifyInstance {
    db: AppDatabase;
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
