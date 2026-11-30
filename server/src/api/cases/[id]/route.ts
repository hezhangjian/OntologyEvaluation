import { getCaseDetail, updateCase } from "ontology-evaluation-server/lib/cases";
import { apiError, jsonBody, type CaseContext } from "../_shared";
export async function GET(_request:Request,context:CaseContext) { try { const {id}=await context.params; return Response.json(getCaseDetail(id)); } catch(error) { return apiError(error); } }
export async function PATCH(request:Request,context:CaseContext) { try { const {id}=await context.params; return Response.json({case:updateCase(id,await jsonBody(request))}); } catch(error) { return apiError(error); } }
