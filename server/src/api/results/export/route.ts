import { apiError } from "../../cases/_shared";
import { report } from "ontology-evaluation-server/lib/answer-report";
import { toCsv } from "ontology-evaluation-server/shared/eval-csv";

export async function GET(request: Request) {
  const id = new URL(request.url).searchParams.get("task_id");
  if (!id) return Response.json({error:"请选择任务"},{status:400});
  try {
    const {task,has_snapshot,results} = report(id);
    const rows = results.map(r => [task.eval_set_name,task.eval_set_version,has_snapshot ? "本轮快照" : "旧任务无快照；原评分来源未知",r.platform_id,r.platform_name,r.cq_id,r.question ?? "",r.answer_text ?? "",r.expected_answer ?? "",r.grade,r.notes ?? "",r.review_grade ?? "",r.review_notes ?? "",String(r.latency_ms ?? "")]);
    const header = ["eval_set_name","version","history","platform_id","platform_name","cq_id","question","answer_text","expected_answer","grade","notes","review_grade","review_notes","latency_ms"];
    return new Response(toCsv([header,...rows]),{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":`attachment; filename="results-${encodeURIComponent(id.slice(0,8))}.csv"`}});
  } catch (e) { return apiError(e); }
}
