import { getComparisonDetail, updateComparisonInputs } from "ontology-evaluation-server/lib/comparisons";
import { apiError, jsonBody, type CaseContext } from "../../_shared";

export async function GET(_request: Request, context: CaseContext) {
  try {
    const {id} = await context.params;
    return Response.json(getComparisonDetail(id));
  } catch (error) { return apiError(error); }
}

export async function PATCH(request: Request, context: CaseContext) {
  try {
    const {id} = await context.params;
    return Response.json(updateComparisonInputs(id, await jsonBody(request)));
  } catch (error) { return apiError(error); }
}
