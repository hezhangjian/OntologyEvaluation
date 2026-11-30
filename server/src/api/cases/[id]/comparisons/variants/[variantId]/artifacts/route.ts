import { addComparisonArtifact } from "ontology-evaluation-server/lib/comparisons";
import { apiError, jsonBody } from "../../../../../_shared";

type Context = {params: Promise<{id: string; variantId: string}>};
export async function POST(request: Request, context: Context) {
  try {
    const {id, variantId} = await context.params;
    const artifact = addComparisonArtifact(id, variantId, await jsonBody(request));
    return Response.json({artifact}, {status: 201});
  } catch (error) { return apiError(error); }
}
