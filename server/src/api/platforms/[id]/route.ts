import { savePlatform } from "ontology-evaluation-server/lib/platforms";
import { apiError, jsonBody } from "../../cases/_shared";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    return Response.json({ platform: savePlatform(await jsonBody(request), id) });
  } catch (error) { return apiError(error); }
}
