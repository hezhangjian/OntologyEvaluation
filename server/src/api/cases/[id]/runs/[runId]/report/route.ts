import { getRun, renderCaseReport } from "ontology-evaluation-server/lib/cases";
import { apiError, type RunContext } from "../../../../_shared";
export async function GET(_request:Request,context:RunContext) {
 try {
  const {id,runId}=await context.params;
  const report=renderCaseReport(getRun(id,runId));
  return new Response(report,{headers:{"Content-Type":"text/markdown; charset=utf-8","Content-Disposition":`attachment; filename="modeling-review-${runId}.md"`,"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}});
 } catch(error) { return apiError(error); }
}
