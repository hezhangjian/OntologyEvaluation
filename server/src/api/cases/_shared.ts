import { CaseError } from "ontology-evaluation-server/lib/cases";
export type CaseContext = { params: Promise<{ id: string }> };
export type RunContext = { params: Promise<{ id: string; runId: string }> };
export async function jsonBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (text.length > 1_000_000) throw new CaseError("请求内容过大", 413);
  try { return JSON.parse(text); } catch { throw new CaseError("请求不是有效 JSON"); }
}
export function apiError(error: unknown) {
  if (error instanceof CaseError) return Response.json({ error: error.message }, { status: error.status });
  console.error("Modeling case operation failed", error);
  return Response.json({ error: "操作未能完成，请稍后重试" }, { status: 500 });
}
