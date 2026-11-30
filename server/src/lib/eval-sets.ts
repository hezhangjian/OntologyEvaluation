import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { CaseError, objectInput } from "./cases";
import { field, questionFingerprint, type FormQuestion } from "./questions";
import { getDb, type EvalSetRow } from "./db";
import { CORPUS_DIR, STORAGE_ROOT, ensureDataDirs } from "./paths";
import { seedIfEmpty } from "./seed";

export function listEvalSets() {
  seedIfEmpty();
  const db = getDb();
  const data = db.transaction(() => {
    const sets = db
      .prepare(
        `SELECT es.*,
          (SELECT COUNT(*) FROM questions q WHERE q.eval_set_id = es.id) AS question_count,
          (SELECT COUNT(*) FROM documents d WHERE d.eval_set_id = es.id) AS document_count
         FROM eval_sets es
         ORDER BY es.created_at DESC`,
      )
      .all() as (EvalSetRow & {question_count:number; document_count:number})[];

    const questions = db
      .prepare(
        `SELECT id, eval_set_id, scenario_id, cq_id, question, expected_answer, author
         FROM questions ORDER BY cq_id`,
      )
      .all() as FormQuestion[];

    const grouped = Map.groupBy(questions, q => q.eval_set_id);
    return { sets: sets.map(s => ({...s, question_fingerprint: questionFingerprint(s.id, grouped.get(s.id) ?? [])})), questions };
  })();
  return data;
}

/**
 * Create a new eval set. docs_root defaults to docs/corpus/<corpus_version>.
 * The directory is created if missing. locked_at is set only when lock=true.
 */
export function createEvalSet(value: unknown) {
  seedIfEmpty();
  ensureDataDirs();
  const body = objectInput(value);
  const id = randomUUID();
  const name = field(body.name, "名称", 200, true);
  const version = field(body.version, "版本", 80) || "v1";
  const corpusVersion = field(body.corpus_version, "资料版本", 160) || id;
  if (!/^[\p{L}\p{N}_-][\p{L}\p{N}._-]*$/u.test(corpusVersion)) throw new CaseError("资料版本请使用文字、数字、短横线或下划线，不可填写路径");
  const docsRoot = resolveDocsRoot(field(body.docs_root, "资料路径", 2000), corpusVersion);
  if (docsRoot === null) return invalidDocsRoot();
  fs.mkdirSync(docsRoot, { recursive: true });
  const now = new Date().toISOString();
  const lockedAt = body.lock === true ? now : null;
  const db = getDb();
  db.prepare(
    `INSERT INTO eval_sets (id, name, version, corpus_version, docs_root, locked_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, name, version, corpusVersion, docsRoot, lockedAt, now);
  const created = db.prepare(`SELECT * FROM eval_sets WHERE id = ?`).get(id);
  return {set:created};
}

/**
 * Update docs_root (only while unlocked) and/or lock the set.
 * Locking freezes the docs path for fair cross-platform comparison.
 */
export function updateEvalSet(value: unknown) {
  const body = objectInput(value);
  const id = field(body.id, "评测集", 200, true), db = getDb();
  if (body.lock !== undefined && typeof body.lock !== "boolean") throw new CaseError("锁定选项必须为布尔值");
  return db.transaction(() => {
    const find = db.prepare("SELECT * FROM eval_sets WHERE id=?");
    const existing = find.get(id) as EvalSetRow | undefined;
    if (!existing) throw new CaseError("评测集不存在", 404);
    let docsRoot = existing.docs_root;
    if (body.docs_root !== undefined) {
      if (existing.locked_at) throw new CaseError("资料路径已锁定，不可修改", 409);
      const resolved = resolveDocsRoot(field(body.docs_root,"资料路径",2000), existing.corpus_version);
      if (resolved === null) return invalidDocsRoot();
      docsRoot = resolved;
      fs.mkdirSync(docsRoot, { recursive: true });
    }
    if (body.lock === true && !fs.existsSync(docsRoot)) throw new CaseError("资料路径不存在");
    db.prepare("UPDATE eval_sets SET docs_root=?,locked_at=? WHERE id=?")
      .run(docsRoot, existing.locked_at ?? (body.lock === true ? new Date().toISOString() : null), id);
    return {set:find.get(id)};
  }).immediate();
}

function resolveDocsRoot(
  docsRoot: string | undefined,
  corpusVersion: string,
): string | null {
  const explicit = docsRoot?.trim();
  // Operators can explicitly point a set at an externally mounted document pack.
  if (explicit && path.isAbsolute(explicit)) return explicit;
  const base = explicit ? STORAGE_ROOT : CORPUS_DIR;
  const suffix = explicit || corpusVersion;
  if (path.isAbsolute(suffix)) return null;
  const target = path.resolve(base, suffix);
  if (!within(base, target)) return null;
  // A link in the existing part of the path must not redirect mkdir outside base.
  let ancestor = target;
  while (ancestor !== base && !fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  return within(fs.realpathSync(base), fs.realpathSync(ancestor)) ? target : null;
}

function within(base: string, target: string): boolean {
  const rel = path.relative(base, target);
  return rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
}

function invalidDocsRoot(): never {
  throw new CaseError("相对资料路径不能离开数据目录；默认资料路径不能离开语料目录");
}
