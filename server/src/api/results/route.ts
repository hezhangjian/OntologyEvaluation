import { apiError, jsonBody } from "../cases/_shared";
import { listAttempts, report, review } from "ontology-evaluation-server/lib/answer-report";
import { seedIfEmpty } from "ontology-evaluation-server/lib/seed";

export async function GET(request: Request) {
  try {
    seedIfEmpty(); const id = new URL(request.url).searchParams.get("task_id");
    return Response.json(id ? report(id) : {tasks:listAttempts()});
  } catch (e) { return apiError(e); }
}
export async function PATCH(request: Request) {
  try { review(await jsonBody(request)); return Response.json({ok:true}); }
  catch (e) { return apiError(e); }
}
