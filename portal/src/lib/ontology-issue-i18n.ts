import type { OntologyAnalysisIssue } from "@ontology-evaluation/api/types";

/**
 * Localizes server-generated ontology structural diagnostic messages into Chinese
 * when the active locale is zh-*, falling back to the original English message.
 */
export function localizeOntologyIssue(
  issue: Pick<OntologyAnalysisIssue, "code" | "message" | "target">,
  language?: string,
): string {
  const raw = (issue.message ?? "").trim();
  const isZh = (language ?? "").toLowerCase().startsWith("zh");
  if (!isZh || !raw) return raw;

  switch (issue.code) {
    case "empty_ontology":
      return "未检测到任何本体类、数据表或实例定义。";
    case "cyclic_hierarchy":
      return "检测到类继承层级（rdfs:subClassOf）存在循环依赖。";
    case "orphan_class": {
      const m = raw.match(/Entity '([^']+)'/);
      const name = m?.[1] || issue.target || "";
      return name
        ? `实体「${name}」尚未建立任何关系、继承层级或实例连接（孤立节点）。`
        : "检测到无任何关系或继承连接的孤立实体。";
    }
    case "low_documentation": {
      const m = raw.match(/Only (\d+)%/);
      return m
        ? `仅有 ${m[1]}% 的类/数据表包含显式标签（rdfs:label）或注释说明（rdfs:comment）。`
        : "当前本体中大部分类或数据表缺少显式标签与注释说明。";
    }
    case "disconnected_components": {
      const m = raw.match(/into (\d+) disconnected/);
      return m
        ? `本体知识图谱分裂为 ${m[1]} 个互不连通的子图组件。`
        : "本体知识图谱存在多个互不连通的子图组件。";
    }
    case "missing_domain_or_range": {
      const m = raw.match(/Object property '([^']+)' is missing (.+?)\.?$/);
      if (m) {
        const missing = m[2].replace(/\band\b/g, "与");
        return `对象属性「${m[1]}」缺少 ${missing} 约束定义。`;
      }
      return "对象属性缺少 rdfs:domain 或 rdfs:range 约束定义。";
    }
    case "self_loop_relation": {
      const m = raw.match(/Object property '([^']+)'/);
      const name = m?.[1] || issue.target || "";
      return name
        ? `对象属性「${name}」连接了同一个类自身（自反关系）。`
        : "检测到指向同一类自身的自反对象属性关系。";
    }
    case "duplicate_label": {
      const m = raw.match(/\(([^)]+)\)/);
      return m
        ? `多个不同的类共用了相同的展示标签（${m[1]}），可能导致实体歧义。`
        : "多个类共用了相同的展示标签，可能导致实体歧义。";
    }
    case "deep_hierarchy": {
      const m = raw.match(/depth is (\d+) levels/);
      return m
        ? `类继承层级深度达到 ${m[1]} 层（> 6 层），可能增加多跳语义推理复杂度。`
        : "类继承层级过深（> 6 层），可能增加多跳语义推理复杂度。";
    }
    default:
      return raw;
  }
}
