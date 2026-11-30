import { randomUUID } from "node:crypto";
import { createAdapter } from "../adapters/registry";
import { getDb } from "./db";
import { snapshot } from "./attempts";
import { RUNS_DIR } from "./paths";
import { gradeAnswer } from "./scoring";

export function startTaskInBackground(id: string) {
  setImmediate(() => { void runTask(id).catch(() => console.error("答题任务执行异常", id)); });
}
export async function runTask(id: string) {
  const db = getDb();
  // Atomic claim also protects terminal results and human reviews across processes.
  if (!db.prepare("UPDATE tasks SET status='running',started_at=? WHERE id=? AND status='pending'").run(new Date().toISOString(),id).changes) return;
  const errors: string[] = [];
  try {
    const s = snapshot(id);
    if (!s) throw new Error("旧任务没有输入快照，请新建任务");
    const insert = db.prepare(`INSERT INTO results(id,task_id,platform_id,cq_id,grade,answer_text,expected_answer,latency_ms,notes,raw_json) VALUES(?,?,?,?,?,?,?,?,?,?)`);
    for (const {platform:p,input} of s.members) {
      const status = (value:string, version:string|null=null) => db.prepare("UPDATE task_platforms SET status=?,build_version=COALESCE(?,build_version) WHERE task_id=? AND platform_id=?").run(value,version,id,p.id);
      try {
        status("running");
        let answer: (cq:string, question:string) => Promise<{text:string|null; latency_ms:number|null; raw:unknown}>;
        if (input.mode === "submitted") {
          const answers = new Map(input.answers.map(a => [a.cq_id,a.answer]));
          answer = async cq => ({text:answers.get(cq) || null, latency_ms:null, raw:{source:"submitted"}});
          status("answering");
        } else {
          const adapter = createAdapter(p.adapter_type,p.platform_id,{docsRoot:s.set.docs_root,runsRoot:RUNS_DIR,endpoint:p.endpoint,modelName:p.model_name,params:JSON.parse(p.params_json || "{}"),secretEnvName:p.secret_env_name});
          await adapter.ingest(s.set.corpus_version,s.set.docs_root);
          const build = await adapter.build(); status("answering",build);
          answer = async (cq,q) => adapter.answer(cq,q,build);
        }
        for (const q of s.questions) {
          const a = await answer(q.cq_id,q.question), scored = gradeAnswer(q.expected_answer,a.text);
          insert.run(randomUUID(),id,p.platform_id,q.cq_id,scored.grade,a.text,q.expected_answer,a.latency_ms,scored.notes,JSON.stringify(a.raw));
        }
        status("completed");
      } catch (e) { status("failed"); errors.push(`${p.name}：${e instanceof Error ? e.message : "处理失败"}`); }
    }
  } catch (e) { errors.push(e instanceof Error ? e.message : "任务执行异常"); }
  db.prepare("UPDATE tasks SET status=?,finished_at=?,error=? WHERE id=?").run(errors.length ? "failed" : "completed", new Date().toISOString(), errors.join("\n").slice(0,10000) || null,id);
}
