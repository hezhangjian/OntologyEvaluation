import { getDb, type Grade, type ResultRow, type TaskRow } from "./db";
import { snapshot } from "./attempts";
import { CaseError, objectInput } from "./cases";
import { field } from "./questions";

export type AttemptRow = TaskRow & { eval_set_name:string; eval_set_version:string; expected_count:number|null; platform_count:number; result_count:number };
const taskQuery = `SELECT t.*, COALESCE(json_extract(s.payload,'$.set.name'),es.name) AS eval_set_name,
  COALESCE(json_extract(s.payload,'$.set.version'),es.version) AS eval_set_version,
  json_array_length(s.payload,'$.questions') * json_array_length(s.payload,'$.members') AS expected_count,
  (SELECT COUNT(*) FROM task_platforms tp WHERE tp.task_id=t.id) AS platform_count,
  (SELECT COUNT(*) FROM results r WHERE r.task_id=t.id) AS result_count
  FROM tasks t JOIN eval_sets es ON es.id=t.eval_set_id LEFT JOIN task_snapshots s ON s.task_id=t.id`;
export function listAttempts() {
  return getDb().prepare(`${taskQuery} ORDER BY t.created_at DESC,t.rowid DESC`).all() as AttemptRow[];
}
export function report(id: string) {
  const db = getDb();
  const task = db.prepare(`${taskQuery} WHERE t.id=?`).get(id) as AttemptRow | undefined;
  if (!task) throw new CaseError("任务不存在",404);
  const s = snapshot(id);
  const questions = new Map(s?.questions.map(q => [q.cq_id,q.question]));
  const platforms = db.prepare(`SELECT tp.status,p.id,p.platform_id,p.name FROM task_platforms tp JOIN platforms p ON p.id=tp.platform_id WHERE tp.task_id=? ORDER BY tp.rowid`).all(id) as {status:string; id:string; platform_id:string; name:string}[];
  const rows = db.prepare(`SELECT r.*,v.grade AS review_grade,v.notes AS review_notes FROM results r LEFT JOIN result_reviews v ON v.result_id=r.id WHERE task_id=? ORDER BY platform_id,cq_id`).all(id) as (ResultRow & {review_grade:Grade|null;review_notes:string|null})[];
  const members = new Map(s?.members.map(m => [m.platform.platform_id,m]));
  const results = rows.map(r => ({...r, question:questions.get(r.cq_id) ?? null, platform_name: members.get(r.platform_id)?.platform.name ?? r.platform_id}));
  const summary = platforms.map(p => {
    const m = members.get(p.platform_id), items = rows.filter(r => r.platform_id === p.platform_id);
    const counts = {correct:0,partial:0,wrong:0,unanswered:0,pending_human:0};
    for (const r of items) counts[r.grade]++;
    const total = s?.questions.length ?? null;
    return {platform_id:p.platform_id, platform_name:m?.platform.name ?? p.platform_id, mode:m?.input.mode ?? null, status:p.status,
      ...counts, total, completed:items.length, pending_review:items.filter(r => !r.review_grade && r.grade === "pending_human").length,
      accuracy:total ? (counts.correct + 0.5 * counts.partial) / total : null};
  });
  return {task,has_snapshot:!!s,results,summary};
}
export function review(value: unknown) {
  const body = objectInput(value), id = field(body.result_id,"结果",200,true), grade = field(body.grade,"复核结论",50,true);
  if (!["correct","partial","wrong","unanswered"].includes(grade)) throw new CaseError("请选择复核结论");
  const notes = field(body.notes,"复核理由",2000), db = getDb();
  if (!db.prepare("SELECT 1 FROM results WHERE id=?").get(id)) throw new CaseError("结果不存在",404);
  db.prepare(`INSERT INTO result_reviews(result_id,grade,notes) VALUES(?,?,?) ON CONFLICT(result_id) DO UPDATE SET grade=excluded.grade,notes=excluded.notes`).run(id,grade,notes);
}

export function listTaskRecords() {
  const taskPlatforms = getDb().prepare(`SELECT tp.*,p.platform_id AS platform_key,
    COALESCE(json_extract(m.value,'$.platform.name'),p.name) AS platform_name FROM task_platforms tp
    JOIN platforms p ON p.id=tp.platform_id LEFT JOIN task_snapshots s ON s.task_id=tp.task_id
    LEFT JOIN json_each(s.payload,'$.members') m ON json_extract(m.value,'$.platform.id')=tp.platform_id`).all();
  return {tasks:listAttempts(),taskPlatforms};
}
