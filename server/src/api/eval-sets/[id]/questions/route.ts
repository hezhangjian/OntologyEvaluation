import { apiError, jsonBody, type CaseContext } from "../../../cases/_shared";
import { writeQuestions } from "ontology-evaluation-server/lib/questions";

export async function POST(request: Request, ctx: CaseContext) {
  try { return Response.json({ count: writeQuestions((await ctx.params).id, await jsonBody(request)) }, {status:201}); }
  catch (e) { return apiError(e); }
}
