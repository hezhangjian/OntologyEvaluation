import type { ArtifactFormat } from "./case-types";

/** Validate declared JSON without rewriting evidence or imposing a model schema. */
export function artifactContentError(format: ArtifactFormat, content: string): string | null {
  if (format !== "json") return null;
  if (content.startsWith("\uFEFF")) {
    return "JSON 内容开头含有 BOM，请移除开头的 BOM 后再保存；原始内容未修改。";
  }
  try {
    JSON.parse(content);
    return null;
  } catch {
    return "结果声明为 JSON，但内容不是有效 JSON。请检查引号、逗号和括号；若是其他文本，请选择对应格式。";
  }
}

export function inferArtifactFormat(filename: string): ArtifactFormat {
  const extension = /\.([^./\\]+)$/.exec(filename)?.[1].toLowerCase();
  if (extension === "json") return "json";
  if (extension === "md" || extension === "markdown") return "markdown";
  if (["ttl", "owl", "nt", "nq", "n3"].includes(extension ?? "")) return "ttl";
  return "text";
}
