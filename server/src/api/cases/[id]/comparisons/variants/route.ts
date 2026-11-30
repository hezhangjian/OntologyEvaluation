import { createComparisonVariant } from "ontology-evaluation-server/lib/comparisons";
import { apiError, jsonBody, type CaseContext } from "../../../_shared";

export async function POST(request: Request, context: CaseContext) {
  try {
    const {id} = await context.params;
    const variant = createComparisonVariant(id, await jsonBody(request));
    return Response.json({variant}, {status: 201});
  } catch (error) { return apiError(error); }
}
