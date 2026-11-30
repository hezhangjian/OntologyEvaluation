import { getComparisonVariant } from "ontology-evaluation-server/lib/comparisons";
import { checkComparisonConnection } from "ontology-evaluation-server/lib/comparison-adapters";
import { apiError } from "../../../../../_shared";

export async function POST(_request: Request, context: { params: Promise<{id: string; variantId: string}> }) {
  try {
    const {id, variantId} = await context.params;
    const platform = getComparisonVariant(id, variantId).platform_snapshot;
    return Response.json(platform ? await checkComparisonConnection(platform) : {ok: false, message: "没有固定的生成配置"});
  } catch (error) { return apiError(error); }
}
