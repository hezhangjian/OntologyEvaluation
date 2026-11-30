/** Public capability descriptions; credentials stay in server env. */
export const PLATFORM_TYPES = [
  {
    id: "local-manual", label: "本地答题平台",
    description: "在网页上提交平台实际答案，或读取已有本地产物。无需连接外部服务。",
    supports_cq: true, supports_comparison: false, default_params: {},
  },
  {
    id: "semantica-bridge", label: "Semantica",
    description: "通过本项目附带的 Python bridge 调用 Semantica，再在案例的平台对比中运行。",
    supports_cq: false, supports_comparison: true,
    default_params: { mode: "text_to_ontology" },
  },
  {
    id: "auto-ontology-bridge", label: "AutoOntology",
    description: "调用 AutoOntology 的单表术语提取与字段映射；不代表完整本体编译、术语合并或关系推断。",
    supports_cq: false, supports_comparison: true,
    default_params: { mode: "schema_to_terms", provider: "openai" },
  },
  {
    id: "benchmark-http", label: "其他平台 · HTTP 评测接口",
    description: "连接实现 ontology-evaluation/v1 协议的平台；也可直接在案例里导入已有结果。",
    supports_cq: false, supports_comparison: true, default_params: {},
  },
] as const;
export function platformType(id: string) {
  return PLATFORM_TYPES.find((item) => item.id === id);
}

export function supportsComparisonAdapter(adapterType: string): boolean {
  return platformType(adapterType)?.supports_comparison === true;
}

export function expectedFramework(adapterType: string): string | null {
  return adapterType === "semantica-bridge" ? "Semantica" : adapterType === "auto-ontology-bridge" ? "AutoOntology" : null;
}

export function generationMode(platform?: {adapter_type: string; params: Record<string, unknown>} | null): string | null {
  if (!platform || !supportsComparisonAdapter(platform.adapter_type)) return null;
  if (typeof platform.params.mode === "string") return platform.params.mode;
  // Preserve the default used by older frozen Semantica configurations.
  return platform.adapter_type === "semantica-bridge" ? "graph_to_ontology" : platform.adapter_type === "auto-ontology-bridge" ? "schema_to_terms" : null;
}

export function modeLabel(mode: unknown) {
  return mode === "graph_to_ontology" ? "已有实体关系图 → 生成本体" : mode === "text_to_ontology" ? "文字资料 → 生成本体" : mode === "schema_to_terms" ? "单表结构 → 术语与字段映射" : "未报告模式";
}
