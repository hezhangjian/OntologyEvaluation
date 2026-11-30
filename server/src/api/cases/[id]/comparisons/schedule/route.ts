import { updateComparisonSchedule } from "ontology-evaluation-server/lib/comparisons";
import { apiError, jsonBody, type CaseContext } from "../../../_shared";

export async function PATCH(request: Request, context: CaseContext) {
  try {
    const {id} = await context.params;
    return Response.json({schedule: updateComparisonSchedule(id, await jsonBody(request))});
  } catch (error) { return apiError(error); }
}
