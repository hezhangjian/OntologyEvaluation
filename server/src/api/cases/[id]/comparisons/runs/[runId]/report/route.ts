import { getComparisonRun, renderComparisonReport } from "ontology-evaluation-server/lib/comparisons";
import { apiError, type RunContext } from "../../../../../_shared";

export async function GET(_request: Request, context: RunContext) {
  try {
    const {id, runId} = await context.params;
    return new Response(renderComparisonReport(getComparisonRun(id, runId)), {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="comparison-${runId}.md"`,
        "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) { return apiError(error); }
}
