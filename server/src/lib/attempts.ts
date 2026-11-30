import { randomUUID } from "node:crypto";
import { getDb, type EvalSetRow, type PlatformRow, type QuestionRow } from "./db";
import { CaseError, objectInput } from "./cases";
import { field, questionFingerprint } from "./questions";

type Input = { mode: "files" } | { mode: "submitted"; answers: {cq_id:string; answer:string}[] };
type Member = { platform: PlatformRow; input: Input };
export type Snapshot = { set: EvalSetRow; questions: QuestionRow[]; members: Member[] };

function inputFor(value: unknown, questions: Set<string>): Input {
  const input = objectInput(value);
  if (input.mode === "files" && input.answers === undefined) return {mode:"files"};
  if (input.mode !== "submitted" || !Array.isArray(input.answers) || input.answers.length > 2000) throw new CaseError("请选择答案来源并提交有效答案列表");
  const seen = new Set<string>();
  const answers = input.answers.map((item:unknown, i:number) => {
    const row = objectInput(item);
    const cq_id = field(row.cq_id, "问题编号",80,true), answer = field(row.answer,"实际答案",20000);
    if (!questions.has(cq_id)) throw new CaseError(`答案第 ${i+1} 项：未知编号 ${cq_id}`);
    if (seen.has(cq_id)) throw new CaseError(`答案第 ${i+1} 项：重复编号 ${cq_id}`);
    seen.add(cq_id); return {cq_id,answer};
  });
  if (!answers.some(row => row.answer)) throw new CaseError("请至少填写一条实际答案");
  return {mode:"submitted", answers};
}

function insert(s: Snapshot) {
  const db = getDb(), id = randomUUID();
  db.prepare("INSERT INTO tasks(id,eval_set_id,status,created_at) VALUES(?,?,'pending',?)").run(id,s.set.id,new Date().toISOString());
  for (const {platform} of s.members) db.prepare("INSERT INTO task_platforms(task_id,platform_id,status) VALUES(?,?,'pending')").run(id,platform.id);
  db.prepare("INSERT INTO task_snapshots(task_id,payload) VALUES(?,?)").run(id,JSON.stringify(s));
  return id;
}
export function createAttempt(value: unknown) {
  const body = objectInput(value), db = getDb();
  return db.transaction(() => {
    const set = db.prepare("SELECT * FROM eval_sets WHERE id=?").get(field(body.eval_set_id,"评测集",200,true)) as EvalSetRow | undefined;
    if (!set) throw new CaseError("评测集不存在",404);
    const questions = db.prepare("SELECT * FROM questions WHERE eval_set_id=? ORDER BY cq_id").all(set.id) as QuestionRow[];
    if (body.inputs !== undefined || body.question_fingerprint !== undefined) {
      if (typeof body.question_fingerprint !== "string" || !/^[a-f0-9]{64}$/.test(body.question_fingerprint)) throw new CaseError("请先读取当前题库，提交有效的题库指纹");
      if (body.question_fingerprint !== questionFingerprint(set.id, questions)) throw new CaseError("题库已更新，本轮未创建。请核对当前题目、标准答案和平台草稿后再开始评测。", 409);
    }
    if (!questions.length) throw new CaseError("请先添加问题再评测");
    const ids = body.platform_ids;
    if (!Array.isArray(ids) || !ids.length || ids.length > 20 || new Set(ids).size !== ids.length) throw new CaseError("请选择 1 至 20 个不同平台");
    // Old clients without `inputs` explicitly retain their original file-based workflow.
    const inputs = body.inputs === undefined ? null : objectInput(body.inputs);
    if (inputs && Object.keys(inputs).some(k => !ids.includes(k))) throw new CaseError("答案不属于所选平台");
    const numbers = new Set(questions.map(q => q.cq_id));
    const members = ids.map(id => {
      const platform = db.prepare("SELECT * FROM platforms WHERE id=?").get(field(id,"平台",200,true)) as PlatformRow | undefined;
      if (platform?.adapter_type !== "local-manual") throw new CaseError("请选择可参与答题的本地平台");
      return {platform,input: inputFor(inputs ? inputs[id] : {mode:"files"},numbers)};
    });
    return insert({set,questions,members});
  }).immediate();
}
export function snapshot(id: string): Snapshot | null {
  const row = getDb().prepare("SELECT payload FROM task_snapshots WHERE task_id=?").get(id) as {payload:string} | undefined;
  return row ? JSON.parse(row.payload) as Snapshot : null;
}
export function retryAttempt(id: string) {
  return getDb().transaction(() => {
    const original = snapshot(id);
    if (!original) throw new CaseError("旧任务没有快照，请使用当前题库创建新任务",409);
    return insert(original);
  }).immediate();
}
