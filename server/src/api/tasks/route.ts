import { apiError, jsonBody } from "../cases/_shared";
import { createAttempt, retryAttempt } from "ontology-evaluation-server/lib/attempts";
import { listTaskRecords } from "ontology-evaluation-server/lib/answer-report";
import { objectInput } from "ontology-evaluation-server/lib/cases";
import { field } from "ontology-evaluation-server/lib/questions";
import { startTaskInBackground } from "ontology-evaluation-server/lib/runner";
import { seedIfEmpty } from "ontology-evaluation-server/lib/seed";

export async function GET() {
  seedIfEmpty();
  return Response.json(listTaskRecords());
}
export async function POST(request: Request) {
  try {
    seedIfEmpty();
    const body = objectInput(await jsonBody(request));
    const id = body.retry_task_id === undefined ? createAttempt(body) : retryAttempt(field(body.retry_task_id,"原任务",200,true));
    startTaskInBackground(id); return Response.json({id,status:"pending"},{status:201});
  } catch (e) { return apiError(e); }
}
