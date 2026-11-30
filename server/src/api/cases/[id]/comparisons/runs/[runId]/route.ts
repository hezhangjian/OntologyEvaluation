import { appendComparisonReview, getComparisonRun } from "ontology-evaluation-server/lib/comparisons";
import { apiError, jsonBody, type RunContext } from "../../../../_shared";

export async function GET(_request: Request, context: RunContext) {
  try {
    const {id, runId} = await context.params;
    return Response.json({run: getComparisonRun(id, runId)});
  } catch (error) { return apiError(error); }
}

export async function PATCH(request: Request, context: RunContext) {
  try {
    const {id, runId} = await context.params;
    return Response.json({run: appendComparisonReview(id, runId, await jsonBody(request))});
  } catch (error) { return apiError(error); }
}
