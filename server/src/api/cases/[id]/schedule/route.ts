import { CaseError } from "ontology-evaluation-server/lib/cases";
import { getCaseSchedule, updateCaseSchedule } from "ontology-evaluation-server/lib/case-scheduler";


type Context = { params: Promise<{ id: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const { id } = await context.params;
    return Response.json({ schedule: getCaseSchedule(id) });
  } catch (error) {
    return failure(error);
  }
}

export async function PATCH(request: Request, context: Context) {
  try {
    const { id } = await context.params;
    const body: unknown = await request.json();
    return Response.json({ schedule: updateCaseSchedule(id, body) });
  } catch (error) {
    return failure(error);
  }
}

function failure(error: unknown) {
  if (error instanceof CaseError) return Response.json({ error: error.message }, { status: error.status });
  if (error instanceof SyntaxError) return Response.json({ error: "请求内容不是有效的 JSON" }, { status: 400 });
  console.error("Case schedule error", error);
  return Response.json({ error: "保存定期复评设置失败" }, { status: 500 });
}
