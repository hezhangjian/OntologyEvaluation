import { createHash, randomUUID } from "node:crypto";
import { getDb, type QuestionRow } from "./db";
import { CaseError, objectInput } from "./cases";
import { csvRows, CsvError, nextNumber, questionHeader } from "../shared/eval-csv";

export type FormQuestion = Pick<QuestionRow,"id"|"eval_set_id"|"cq_id"|"scenario_id"|"question"|"expected_answer"|"author">;
// All readers use SQLite's ORDER BY cq_id. Hash the same ordered rows that
// are shown to the client (or, at submission time, frozen in the snapshot).
export function questionFingerprint(setId: string, questions: FormQuestion[]) {
  const rows = questions.map(q => [q.id, q.cq_id, q.scenario_id, q.question, q.expected_answer, q.author]);
  return createHash("sha256").update(JSON.stringify([setId, rows])).digest("hex");
}

export function field(value: unknown, label: string, max: number, required = false) {
  if (value === undefined) value = "";
  if (typeof value !== "string" || value.length > max) throw new CaseError(`${label}格式或长度无效（最多 ${max} 字符）`);
  if (required && !value.trim()) throw new CaseError(`请填写${label}`);
  return value.trim();
}
function ownership(body: Record<string, unknown>, set: string) {
  if (body.eval_set_id !== undefined && body.eval_set_id !== set) throw new CaseError("不能更改问题归属");
}
function values(body: Record<string, unknown>) {
  return [field(body.cq_id, "问题编号", 80, true), field(body.question, "问题", 10000, true),
    field(body.expected_answer, "标准答案", 20000), field(body.scenario_id, "场景", 160) || "通用"] as const;
}
export function writeQuestions(set: string, input: unknown) {
  const body = objectInput(input), db = getDb(); ownership(body, set);
  return db.transaction(() => {
    if (!db.prepare("SELECT 1 FROM eval_sets WHERE id=?").get(set)) throw new CaseError("评测集不存在", 404);
    const used = new Set((db.prepare("SELECT cq_id FROM questions WHERE eval_set_id=?").all(set) as {cq_id:string}[]).map(q => q.cq_id));
    let rows: {line: number; body: Record<string, unknown>}[];
    if (body.csv !== undefined) {
      try { rows = csvRows(body.csv, questionHeader).map(({line, cells: [cq_id,question,expected_answer]}) => ({line,body:{cq_id,question,expected_answer}})); }
      catch (e) { if (e instanceof CsvError) throw new CaseError(e.message); throw e; }
    } else rows = [{line:0,body:{...body, cq_id: body.cq_id ?? nextNumber([...used])}}];
    const insert = db.prepare("INSERT INTO questions(id,eval_set_id,cq_id,question,expected_answer,scenario_id) VALUES(?,?,?,?,?,?)");
    const errors: string[] = [];
    for (const row of rows) {
      try {
        const v = values(row.body);
        if (used.has(v[0])) throw new CaseError(`问题编号重复：${v[0]}`, 409);
        used.add(v[0]); insert.run(randomUUID(), set, ...v);
      } catch (e) {
        if (!row.line || !(e instanceof CaseError)) throw e;
        errors.push(`第 ${row.line} 行：${e.message}`);
      }
    }
    if (errors.length) throw new CaseError(errors.slice(0,20).join("\n") + (errors.length > 20 ? `\n共 ${errors.length} 行有误` : ""));
    return rows.length;
  }).immediate();
}

export function changeQuestion(set: string, id: string, input: Record<string, unknown> | null) {
  const db = getDb();
  db.transaction(() => {
    const existing = db.prepare("SELECT * FROM questions WHERE eval_set_id=? AND id=?").get(set,id) as QuestionRow | undefined;
    if (!existing) throw new CaseError("此评测集内问题不存在",404);
    if (input === null) { db.prepare("DELETE FROM questions WHERE eval_set_id=? AND id=?").run(set,id); return; }
    ownership(input,set);
    const v = values({...existing,...input});
    if (db.prepare("SELECT 1 FROM questions WHERE eval_set_id=? AND cq_id=? AND id<>?").get(set,v[0],id)) throw new CaseError("问题编号重复",409);
    db.prepare("UPDATE questions SET cq_id=?,question=?,expected_answer=?,scenario_id=? WHERE eval_set_id=? AND id=?").run(...v,set,id);
  }).immediate();
}
