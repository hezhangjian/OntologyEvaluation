import { generationMode, supportsComparisonAdapter } from "ontology-evaluation-server/shared/platform-catalog";
import type { PlatformConfig } from "ontology-evaluation-server/shared/comparison-types";

export const isJsonInput = (filename: string) => /\.json$/i.test(filename);
export const supportsTextInput = (filename: string) => /\.(txt|md|markdown|json|csv|ttl|nt|nq|n3)$/i.test(filename);
export const supportsLive = (platform?: { endpoint: string | null; adapter_type: string } | null) =>
  !!platform?.endpoint && supportsComparisonAdapter(platform.adapter_type);

export function liveInputModes(platforms: (PlatformConfig | null | undefined)[]) {
  return new Set(platforms.filter(supportsLive).map(generationMode).filter(mode => mode !== null));
}

export function liveRunLabel(modes: ReadonlySet<string>, multiple: boolean) {
  const output = modes.size === 1 && modes.has("schema_to_terms") ? "生成术语" : "生成";
  return `${output}并${multiple ? "对比" : "检查"}`;
}

export function liveInputIssue(modes: ReadonlySet<string>, documents: { filename: string }[]) {
  if (modes.size > 1) return "图生成、文字生成和单表术语提取是不同任务，请分别运行。已存结果仍可检查。";
  if (!modes.has("schema_to_terms")) return "";
  if (documents.length !== 1) return "单表术语提取需要且仅接受 1 份 JSON 附件，请调整共同输入选择。";
  return isJsonInput(documents[0].filename) ? "" : "请选择 .json 表结构文件；其他附件可保留为证据。";
}
