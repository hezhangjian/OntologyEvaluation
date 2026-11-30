import { getRun, addReview } from "ontology-evaluation-server/lib/cases";
import { apiError, jsonBody, type RunContext } from "../../../_shared";
export async function GET(_request:Request,context:RunContext) { try { const {id,runId}=await context.params; return Response.json({run:getRun(id,runId)}); } catch(error) { return apiError(error); } }
export async function PATCH(request:Request,context:RunContext) { try { const {id,runId}=await context.params; return Response.json({run:addReview(id,runId,await jsonBody(request))}); } catch(error) { return apiError(error); } }
