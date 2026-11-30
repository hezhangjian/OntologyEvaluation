import { apiError, jsonBody } from "../cases/_shared";
import { createEvalSet, listEvalSets, updateEvalSet } from "ontology-evaluation-server/lib/eval-sets";

export async function GET() { return Response.json(listEvalSets()); }
export async function POST(request: Request) {
  try { return Response.json(createEvalSet(await jsonBody(request)), {status:201}); }
  catch (error) { return apiError(error); }
}
export async function PATCH(request: Request) {
  try { return Response.json(updateEvalSet(await jsonBody(request))); }
  catch (error) { return apiError(error); }
}
