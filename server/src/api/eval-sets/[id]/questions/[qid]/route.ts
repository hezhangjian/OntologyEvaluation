import { apiError, jsonBody } from "../../../../cases/_shared";
import { objectInput } from "ontology-evaluation-server/lib/cases";
import { changeQuestion } from "ontology-evaluation-server/lib/questions";

type Context = {params: Promise<{id:string; qid:string}>};
export async function PATCH(request: Request, ctx: Context) {
  try { const {id,qid} = await ctx.params; changeQuestion(id,qid,objectInput(await jsonBody(request))); return Response.json({ok:true}); }
  catch (e) { return apiError(e); }
}
export async function DELETE(_: Request, ctx: Context) {
  try { const {id,qid} = await ctx.params; changeQuestion(id,qid,null); return Response.json({ok:true}); }
  catch (e) { return apiError(e); }
}
