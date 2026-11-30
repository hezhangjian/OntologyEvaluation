import { checkComparisonConnection } from "ontology-evaluation-server/lib/comparison-adapters";
import { getPlatform, toPlatformConfig } from "ontology-evaluation-server/lib/platforms";
import { apiError } from "../../../cases/_shared";

export async function POST(_request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await context.params;
    const platform = getPlatform(id);
    if (platform.adapter_type === "local-manual") {
      return Response.json({ ok: true, message: "使用本地文件，无远程服务需要连接；运行 CQ 任务时会检查产物是否存在", capabilities: ["CQ 答案导入"] });
    }
    return Response.json(await checkComparisonConnection(toPlatformConfig(platform)));
  } catch (error) { return apiError(error); }
}
