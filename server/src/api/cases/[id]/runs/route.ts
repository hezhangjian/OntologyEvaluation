import { runCaseEvaluation } from "ontology-evaluation-server/lib/cases";
import { apiError, type CaseContext } from "../../_shared";
export async function POST(_request:Request,context:CaseContext) { try { const {id}=await context.params; return Response.json({run:runCaseEvaluation(id)},{status:201}); } catch(error) { return apiError(error); } }
