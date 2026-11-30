import { createComparisonRun } from "ontology-evaluation-server/lib/comparisons";
import { apiError, jsonBody, type CaseContext } from "../../../_shared";

export async function POST(request: Request, context: CaseContext) {
  try {
    const {id} = await context.params;
    const run = createComparisonRun(id, await jsonBody(request));
    return Response.json({run}, {status: run.status === "queued" ? 202 : 201});
  } catch (error) { return apiError(error); }
}
