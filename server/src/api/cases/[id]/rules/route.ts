import { addRule, updateRule } from "ontology-evaluation-server/lib/cases";
import { apiError, jsonBody, type CaseContext } from "../../_shared";
export async function POST(request:Request,context:CaseContext) { try { const {id}=await context.params; return Response.json({rule:addRule(id,await jsonBody(request))},{status:201}); } catch(error) { return apiError(error); } }
export async function PATCH(request:Request,context:CaseContext) { try { const {id}=await context.params; return Response.json({rule:updateRule(id,await jsonBody(request))}); } catch(error) { return apiError(error); } }
