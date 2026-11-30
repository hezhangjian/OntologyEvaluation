import { createCase, listCases } from "ontology-evaluation-server/lib/cases";
import { apiError, jsonBody } from "./_shared";
export async function GET() { try { return Response.json(listCases()); } catch(error) { return apiError(error); } }
export async function POST(request:Request) { try { return Response.json({case:createCase(await jsonBody(request))},{status:201}); } catch(error) { return apiError(error); } }
