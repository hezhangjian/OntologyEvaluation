const KNOWN_DIMENSION_LABELS: Record<string, { en: string; zh: string }> = {
  aggregation: { en: "Aggregation", zh: "聚合统计" },
  cross_table_join: { en: "Cross-Table Join", zh: "跨表关联查询" },
  entity_lookup: { en: "Entity Lookup", zh: "实体检索" },
  entity_relation: { en: "Entity Relation", zh: "实体关系推理" },
  ontology_hierarchy: { en: "Ontology Hierarchy", zh: "本体层级继承" },
  schema_relation: { en: "Schema Relation", zh: "Schema 外键关系" },
  multi_hop: { en: "Multi-Hop Reasoning", zh: "多跳语义推理" },
  multi_attribute: { en: "Multi-Attribute Query", zh: "多属性复合查询" },
  root_cause: { en: "Root-Cause Analysis", zh: "根因溯源分析" },
  material_trace: { en: "Material Traceability", zh: "物料批次追溯" },
  equipment_check: { en: "Equipment Diagnostics", zh: "设备状态核查" },
  symptom_extraction: { en: "Symptom Extraction", zh: "临床症状抽取" },
  easy: { en: "Easy", zh: "简单" },
  medium: { en: "Medium", zh: "中等" },
  hard: { en: "Hard", zh: "困难" },
  uncategorized: { en: "Uncategorized", zh: "未分类" },
  unspecified: { en: "Unspecified", zh: "未标注" },
};

/**
 * Localizes built-in benchmark categories and difficulties into friendly EN/ZH
 * labels while preserving custom user-defined categories verbatim.
 */
export function localizeDimensionLabel(
  raw: string | null | undefined,
  language?: string,
): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  const entry = KNOWN_DIMENSION_LABELS[trimmed.toLowerCase()];
  if (!entry) return trimmed;
  const isZh = (language ?? "").toLowerCase().startsWith("zh");
  return isZh ? entry.zh : entry.en;
}
