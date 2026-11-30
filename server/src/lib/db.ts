import Database from "better-sqlite3";
import fs from "node:fs";
import { DB_PATH, ensureDataDirs } from "./paths";

export type Grade =
  | "correct"
  | "partial"
  | "wrong"
  | "unanswered"
  | "pending_human";

export type TaskStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

let dbInstance: Database.Database | null = null;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS eval_sets (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  corpus_version TEXT NOT NULL,
  docs_root TEXT NOT NULL,
  locked_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  eval_set_id TEXT NOT NULL REFERENCES eval_sets(id) ON DELETE CASCADE,
  path TEXT NOT NULL,
  content_hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS questions (
  id TEXT PRIMARY KEY,
  eval_set_id TEXT NOT NULL REFERENCES eval_sets(id) ON DELETE CASCADE,
  scenario_id TEXT NOT NULL,
  cq_id TEXT NOT NULL,
  question TEXT NOT NULL,
  expected_answer TEXT NOT NULL,
  query_sparql TEXT,
  query_cypher TEXT,
  evidence_doc_ids TEXT,
  author TEXT,
  UNIQUE(eval_set_id, cq_id)
);

CREATE TABLE IF NOT EXISTS platforms (
  id TEXT PRIMARY KEY,
  platform_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  adapter_type TEXT NOT NULL,
  endpoint TEXT,
  model_name TEXT,
  params_json TEXT,
  secret_env_name TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  eval_set_id TEXT NOT NULL REFERENCES eval_sets(id),
  status TEXT NOT NULL,
  created_at TEXT NOT NULL,
  started_at TEXT,
  finished_at TEXT,
  error TEXT
);

CREATE TABLE IF NOT EXISTS task_platforms (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL REFERENCES platforms(id),
  build_version TEXT,
  status TEXT NOT NULL,
  PRIMARY KEY (task_id, platform_id)
);

CREATE TABLE IF NOT EXISTS task_snapshots (
  task_id TEXT PRIMARY KEY REFERENCES tasks(id) ON DELETE CASCADE,
  payload TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS results (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL,
  cq_id TEXT NOT NULL,
  grade TEXT NOT NULL,
  answer_text TEXT,
  expected_answer TEXT,
  latency_ms INTEGER,
  notes TEXT,
  raw_json TEXT,
  UNIQUE(task_id, platform_id, cq_id)
);
CREATE TABLE IF NOT EXISTS result_reviews (
  result_id TEXT PRIMARY KEY REFERENCES results(id) ON DELETE CASCADE,
  grade TEXT NOT NULL,
  notes TEXT NOT NULL
);
`;

export function getDb(): Database.Database {
  if (dbInstance) return dbInstance;
  ensureDataDirs();
  dbInstance = new Database(DB_PATH);
  dbInstance.pragma("busy_timeout = 5000");
  dbInstance.pragma("journal_mode = WAL");
  dbInstance.pragma("foreign_keys = ON");
  dbInstance.exec(SCHEMA);
  return dbInstance;
}

export function resetDbForTests(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
  if (fs.existsSync(DB_PATH)) fs.unlinkSync(DB_PATH);
}

export type EvalSetRow = {
  id: string;
  name: string;
  version: string;
  corpus_version: string;
  docs_root: string;
  locked_at: string | null;
  created_at: string;
};

export type QuestionRow = {
  id: string;
  eval_set_id: string;
  scenario_id: string;
  cq_id: string;
  question: string;
  expected_answer: string;
  query_sparql: string | null;
  query_cypher: string | null;
  evidence_doc_ids: string | null;
  author: string | null;
};

export type PlatformRow = {
  id: string;
  platform_id: string;
  name: string;
  adapter_type: string;
  endpoint: string | null;
  model_name: string | null;
  params_json: string | null;
  secret_env_name: string | null;
  created_at: string;
};

export type TaskRow = {
  id: string;
  eval_set_id: string;
  status: TaskStatus;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  error: string | null;
};

export type ResultRow = {
  id: string;
  task_id: string;
  platform_id: string;
  cq_id: string;
  grade: Grade;
  answer_text: string | null;
  expected_answer: string | null;
  latency_ms: number | null;
  notes: string | null;
  raw_json: string | null;
};
