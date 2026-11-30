import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import Database from "better-sqlite3";

// Independent fixture from dev@77dfc86. Do not derive it from the new schema:
// a fresh-database test would not exercise an actual pre-upgrade installation.
const LEGACY_SCHEMA = `
CREATE TABLE eval_sets (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, version TEXT NOT NULL,
  corpus_version TEXT NOT NULL, docs_root TEXT NOT NULL, locked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  eval_set_id TEXT NOT NULL REFERENCES eval_sets(id) ON DELETE CASCADE,
  path TEXT NOT NULL, content_hash TEXT NOT NULL
);
CREATE TABLE questions (
  id TEXT PRIMARY KEY,
  eval_set_id TEXT NOT NULL REFERENCES eval_sets(id) ON DELETE CASCADE,
  scenario_id TEXT NOT NULL, cq_id TEXT NOT NULL, question TEXT NOT NULL,
  expected_answer TEXT NOT NULL, query_sparql TEXT, query_cypher TEXT,
  evidence_doc_ids TEXT, author TEXT, UNIQUE(eval_set_id, cq_id)
);
CREATE TABLE platforms (
  id TEXT PRIMARY KEY, platform_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  adapter_type TEXT NOT NULL, endpoint TEXT, model_name TEXT, params_json TEXT,
  secret_env_name TEXT, created_at TEXT NOT NULL
);
CREATE TABLE tasks (
  id TEXT PRIMARY KEY, eval_set_id TEXT NOT NULL REFERENCES eval_sets(id),
  status TEXT NOT NULL, created_at TEXT NOT NULL, started_at TEXT,
  finished_at TEXT, error TEXT
);
CREATE TABLE task_platforms (
  task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL REFERENCES platforms(id), build_version TEXT,
  status TEXT NOT NULL, PRIMARY KEY(task_id, platform_id)
);
CREATE TABLE results (
  id TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  platform_id TEXT NOT NULL, cq_id TEXT NOT NULL, grade TEXT NOT NULL,
  answer_text TEXT, expected_answer TEXT, latency_ms INTEGER, notes TEXT,
  raw_json TEXT, UNIQUE(task_id, platform_id, cq_id)
);
CREATE TABLE modeling_cases (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, concern TEXT NOT NULL,
  expected_outcome TEXT NOT NULL, reporter TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
`;

const legacyTables = [
  "eval_sets", "documents", "questions", "platforms", "tasks",
  "task_platforms", "results", "modeling_cases",
] as const;

function existingRows(db: Database.Database) {
  return Object.fromEntries(legacyTables.map(table => [
    table, db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all(),
  ]));
}

test("a real legacy database keeps historical grades and data through repeated upgrade", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "legacy-answer-upgrade-"));
  const dataDir = path.join(root, "data");
  const corpus = path.join(root, "docs", "corpus", "legacy-v1");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(corpus, { recursive: true });
  const documentPath = path.join(corpus, "original.txt");
  fs.writeFileSync(documentPath, "旧资料原件，升级不得改写。\n");
  const filename = path.join(dataDir, "ontology-evaluation.sqlite");
  const legacy = new Database(filename);
  const cleanup: { closeCurrentDb?: () => void } = {};
  t.after(() => {
    cleanup.closeCurrentDb?.();
    if (legacy.open) legacy.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  legacy.pragma("foreign_keys = ON");
  legacy.exec(LEGACY_SCHEMA);
  const timestamp = "2026-08-16T00:00:00.000Z";
  legacy.prepare("INSERT INTO eval_sets VALUES(?,?,?,?,?,?,?)").run(
    "legacy-set", "历史评测集", "v1", "legacy-v1", corpus, timestamp, timestamp,
  );
  legacy.prepare("INSERT INTO documents VALUES(?,?,?,?)").run(
    "legacy-doc", "legacy-set", documentPath, "legacy-recorded-hash",
  );
  const question = legacy.prepare("INSERT INTO questions VALUES(?,?,?,?,?,?,NULL,NULL,NULL,?)");
  question.run("legacy-q1", "legacy-set", "通用", "Q1", "原始问题一", "标准答案", "历史作者");
  question.run("legacy-q2", "legacy-set", "通用", "Q2", "原始问题二", "另一答案", "历史作者");
  legacy.prepare("INSERT INTO platforms VALUES(?,?,?,?,NULL,NULL,?,NULL,?)").run(
    "legacy-platform", "legacy-local", "旧平台名称", "local-manual", "{}", timestamp,
  );
  legacy.prepare("INSERT INTO tasks VALUES(?,?,?,?,?,?,NULL)").run(
    "legacy-task", "legacy-set", "completed", timestamp, timestamp, timestamp,
  );
  legacy.prepare("INSERT INTO task_platforms VALUES(?,?,?,?)").run(
    "legacy-task", "legacy-platform", "legacy-v1", "completed",
  );
  // In the old app a human review overwrote grade directly. Its automatic
  // predecessor cannot be recovered, even when the current answers disagree.
  legacy.prepare("INSERT INTO results VALUES(?,?,?,?,?,?,?,?,?,?)").run(
    "legacy-result", "legacy-task", "legacy-local", "Q1", "correct",
    "不同回答", "当时的标准答案", 12, "human override", "{\"source\":\"old-file\"}",
  );
  legacy.prepare("INSERT INTO modeling_cases VALUES(?,?,?,?,?,?,?,?)").run(
    "legacy-case", "原建模案例", "原问题", "原期望", "原反馈人", "open", timestamp, timestamp,
  );
  const before = existingRows(legacy);
  assert.equal(legacy.prepare("SELECT name FROM sqlite_master WHERE name='task_snapshots'").get(), undefined);
  assert.equal(legacy.prepare("SELECT name FROM sqlite_master WHERE name='result_reviews'").get(), undefined);
  legacy.close();

  // Two separate Node processes actually reopen the old file. Calling getDb()
  // twice in one process would only return its cached connection.
  for (let pass = 1; pass <= 2; pass++) {
    const opened = spawnSync(process.execPath, [
      "--import", "tsx", "--input-type=module", "-e",
      "const { getDb } = await import('ontology-evaluation-server/lib/db'); getDb().close();",
    ], {
      cwd: process.cwd(), env: { NODE_ENV: "test", ONTOLOGY_DATA_ROOT: root }, encoding: "utf8", timeout: 20000,
    });
    assert.equal(opened.status, 0, `upgrade pass ${pass}: ${opened.error?.message ?? opened.stderr}`);
    const check = new Database(filename, { readonly: true });
    try {
      assert.deepEqual(existingRows(check), before);
      assert.deepEqual(check.prepare("PRAGMA foreign_key_check").all(), []);
      assert.equal((check.prepare("SELECT COUNT(*) AS n FROM task_snapshots").get() as {n:number}).n, 0);
      assert.equal((check.prepare("SELECT COUNT(*) AS n FROM result_reviews").get() as {n:number}).n, 0);
    } finally { check.close(); }
  }

  process.env.ONTOLOGY_DATA_ROOT = root;
  const { getDb, resetDbForTests } = await import("ontology-evaluation-server/lib/db");
  cleanup.closeCurrentDb = resetDbForTests;
  const { report, review } = await import("ontology-evaluation-server/lib/answer-report");
  const { createAttempt, retryAttempt } = await import("ontology-evaluation-server/lib/attempts");
  const { changeQuestion } = await import("ontology-evaluation-server/lib/questions");
  const { runTask } = await import("ontology-evaluation-server/lib/runner");
  const { seedIfEmpty } = await import("ontology-evaluation-server/lib/seed");
  const { GET: exportCsv } = await import("../api/results/export/route");
  const db = getDb();
  assert.equal(seedIfEmpty().seeded, false);
  assert.equal(fs.readFileSync(documentPath, "utf8"), "旧资料原件，升级不得改写。\n");
  assert.deepEqual(existingRows(db), before);

  const old = report("legacy-task");
  assert.equal(old.has_snapshot, false);
  assert.equal(old.task.expected_count, null);
  assert.equal(old.summary[0].total, null);
  assert.equal(old.summary[0].accuracy, null);
  assert.equal(old.results[0].question, null);
  assert.equal(old.results[0].grade, "correct");
  assert.equal(old.results[0].notes, "human override");
  assert.equal(old.results[0].review_grade, null);
  assert.equal(old.results[0].expected_answer, "当时的标准答案");
  assert.throws(() => retryAttempt("legacy-task"), /旧任务没有快照/);
  const exportResponse = await exportCsv(new Request("http://localhost/api/results/export?task_id=legacy-task"));
  assert.equal(exportResponse.status, 200);
  const exported = await exportResponse.text();
  assert.match(exported, /旧任务无快照；原评分来源未知/);
  assert.match(exported, /human override/);
  assert.match(exported, /当时的标准答案/);

  review({ result_id: "legacy-result", grade: "partial", notes: "升级后追加复核" });
  await runTask("legacy-task");
  assert.deepEqual(existingRows(db), before);
  assert.equal(report("legacy-task").results[0].review_grade, "partial");
  assert.equal(report("legacy-task").results[0].grade, "correct");

  const { GET: getSets } = await import("../api/eval-sets/route");
  const { sets } = await (await getSets()).json();
  const id = createAttempt({
    eval_set_id: "legacy-set", platform_ids: ["legacy-platform"],
    question_fingerprint: sets[0].question_fingerprint,
    inputs: { "legacy-platform": { mode: "submitted", answers: [{ cq_id: "Q1", answer: "标准答案" }] } },
  });
  changeQuestion("legacy-set", "legacy-q1", { question: "后来改过的问题", expected_answer: "后来答案" });
  changeQuestion("legacy-set", "legacy-q2", null);
  db.prepare("UPDATE platforms SET name=? WHERE id=?").run("后来平台名称", "legacy-platform");
  await runTask(id);
  const current = report(id);
  assert.equal(current.has_snapshot, true);
  assert.equal(current.task.status, "completed");
  assert.equal(current.task.expected_count, 2);
  assert.deepEqual(current.results.map(row => [row.question, row.expected_answer, row.grade]), [
    ["原始问题一", "标准答案", "correct"], ["原始问题二", "另一答案", "unanswered"],
  ]);
  assert.equal(current.summary[0].platform_name, "旧平台名称");
  assert.equal(current.summary[0].accuracy, 0.5);
  assert.equal(report("legacy-task").results[0].expected_answer, "当时的标准答案");
  assert.deepEqual(db.prepare("SELECT * FROM modeling_cases ORDER BY rowid").all(), before.modeling_cases);
});
