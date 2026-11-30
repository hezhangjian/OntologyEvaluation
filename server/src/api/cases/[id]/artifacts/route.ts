import { addArtifact } from "ontology-evaluation-server/lib/cases";
import { apiError, jsonBody, type CaseContext } from "../../_shared";
export async function POST(request:Request,context:CaseContext) { try { const {id}=await context.params; return Response.json({artifact:addArtifact(id,await jsonBody(request))},{status:201}); } catch(error) { return apiError(error); } }
