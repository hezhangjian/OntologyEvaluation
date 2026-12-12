import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { drizzle, type NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";

export type AppDatabase = NodeSQLiteDatabase & {
  $client: DatabaseSync;
};

declare module "fastify" {
  interface FastifyInstance {
    db: AppDatabase;
  }
}

export const DEFAULT_DATABASE_PATH = path.join(
  homedir(),
  ".ontology-evaluation",
  "ontology-evaluation.db",
);

let activeDb: AppDatabase | null = null;
let activeDbPath: string | null = null;

export function getDbPath(): string {
  const envPath = process.env.OE_DB_PATH?.trim();
  if (envPath) {
    return path.resolve(envPath);
  }
  return DEFAULT_DATABASE_PATH;
}

function hasColumn(
  client: DatabaseSync,
  tableName: string,
  columnName: string,
): boolean {
  const cols = client
    .prepare(`PRAGMA table_info(${tableName})`)
    .all() as Array<{ name?: string }>;
  return cols.some((col) => col.name === columnName);
}

function migrateLegacyTablesIfNeeded(client: DatabaseSync): void {
  const tables = new Set(
    (
      client
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>
    ).map((r) => r.name),
  );

  if (tables.has("platforms") && !hasColumn(client, "platforms", "data")) {
    const rows = client.prepare("SELECT * FROM platforms").all() as Array<
      Record<string, unknown>
    >;
    client.exec(`
      ALTER TABLE platforms RENAME TO platforms_legacy;
      CREATE TABLE platforms (
        id TEXT PRIMARY KEY,
        data TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);
    const insert = client.prepare(
      "INSERT INTO platforms (id, data, updated_at) VALUES (?, ?, ?)",
    );
    for (const row of rows) {
      const updatedAt = String(
        row.updated_at ?? row.created_at ?? new Date().toISOString(),
      );
      const data = {
        name: String(row.name ?? ""),
        description: String(row.description ?? ""),
        integrationMode: String(row.integration_mode ?? "mcp"),
        baseUrl: String(row.base_url ?? ""),
        apiKey: String(row.api_key ?? ""),
        timeoutSeconds: Number(row.timeout_seconds ?? 60),
        createdAt: String(row.created_at ?? updatedAt),
      };
      insert.run(String(row.id), JSON.stringify(data), updatedAt);
    }
    client.exec("DROP TABLE platforms_legacy;");
  }

  if (tables.has("datasets") && !hasColumn(client, "datasets", "data")) {
    client.exec("PRAGMA foreign_keys = OFF;");
    try {
      const rows = client.prepare("SELECT * FROM datasets").all() as Array<
        Record<string, unknown>
      >;
      client.exec(`
        ALTER TABLE datasets RENAME TO datasets_legacy;
        CREATE TABLE datasets (
          id TEXT PRIMARY KEY,
          data TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
      const insert = client.prepare(
        "INSERT INTO datasets (id, data, updated_at) VALUES (?, ?, ?)",
      );
      for (const row of rows) {
        const updatedAt = String(
          row.updated_at ?? row.created_at ?? new Date().toISOString(),
        );
        const data = {
          name: String(row.name ?? ""),
          description: String(row.description ?? ""),
          createdAt: String(row.created_at ?? updatedAt),
        };
        insert.run(String(row.id), JSON.stringify(data), updatedAt);
      }
      client.exec("DROP TABLE datasets_legacy;");
    } finally {
      client.exec("PRAGMA foreign_keys = ON;");
    }
  }
}

function initSchema(client: DatabaseSync): void {
  migrateLegacyTablesIfNeeded(client);

  client.exec(`
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS platforms (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS datasets (
      id TEXT PRIMARY KEY,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dataset_files (
      id TEXT PRIMARY KEY,
      dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      content_blob BLOB NOT NULL,
      preview_text TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dataset_questions (
      id TEXT PRIMARY KEY,
      dataset_id TEXT NOT NULL REFERENCES datasets(id) ON DELETE CASCADE,
      sort_order INTEGER NOT NULL DEFAULT 0,
      question TEXT NOT NULL,
      expected_answer TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS evaluations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      dataset_id TEXT NOT NULL,
      dataset_name TEXT NOT NULL,
      platform_id TEXT NOT NULL,
      platform_name TEXT NOT NULL,
      integration_mode TEXT NOT NULL,
      status TEXT NOT NULL,
      error_message TEXT,
      external_task_id TEXT,
      report_id TEXT,
      before_accuracy REAL,
      after_accuracy REAL,
      accuracy_delta REAL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      evaluation_id TEXT NOT NULL UNIQUE,
      dataset_id TEXT NOT NULL,
      dataset_name TEXT NOT NULL,
      platform_id TEXT NOT NULL,
      platform_name TEXT NOT NULL,
      integration_mode TEXT NOT NULL,
      modeling_summary TEXT NOT NULL DEFAULT '',
      source_files_json TEXT NOT NULL,
      summary_json TEXT NOT NULL,
      items_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

export function openDatabase(dbPath = getDbPath()): AppDatabase {
  if (dbPath !== ":memory:") {
    mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const client = new DatabaseSync(dbPath);
  try {
    client.exec("PRAGMA journal_mode = WAL");
    client.exec("PRAGMA foreign_keys = ON");
    client.exec("PRAGMA busy_timeout = 5000");
    initSchema(client);
    return drizzle({ client });
  } catch (error) {
    client.close();
    throw error;
  }
}

export function getDb(): AppDatabase {
  const targetPath = getDbPath();
  if (activeDb && activeDbPath === targetPath) {
    return activeDb;
  }
  if (activeDb) {
    activeDb.$client.close();
    activeDb = null;
    activeDbPath = null;
  }

  const db = openDatabase(targetPath);
  activeDb = db;
  activeDbPath = targetPath;
  return db;
}

export function getSqliteClient(): DatabaseSync {
  return getDb().$client;
}

export function closeDb(): void {
  if (activeDb) {
    activeDb.$client.close();
    activeDb = null;
    activeDbPath = null;
  }
}
