import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

declare module 'fastify' {
  interface FastifyInstance {
    db: DatabaseSync;
  }
}

const DEFAULT_DATABASE_PATH = path.join(
  homedir(),
  '.ontology-evaluation',
  'ontology-evaluation.db',
);

export function openDatabase(dbPath = DEFAULT_DATABASE_PATH): DatabaseSync {
  if (dbPath !== ':memory:') {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('PRAGMA busy_timeout = 5000');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
