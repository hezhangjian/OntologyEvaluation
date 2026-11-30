import { preflightGeneration } from "ontology-evaluation-server/lib/comparisons";
import { apiError, jsonBody, type CaseContext } from "../../../_shared";

export async function POST(request: Request, context: CaseContext) {
  try { return Response.json(preflightGeneration((await context.params).id, await jsonBody(request))); }
  catch (error) { return apiError(error); }
}
