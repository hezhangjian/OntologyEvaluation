import { artifactContentError, inferArtifactFormat } from "ontology-evaluation-server/shared/artifact-validation";
import type { ArtifactFormat } from "ontology-evaluation-server/shared/case-types";

export const MODEL_LIMIT = 250_000;
export const MODEL_FORMATS: Record<ArtifactFormat, string> = {
  json: "JSON", ttl: "Turtle / RDF 文本", text: "普通文本", markdown: "Markdown",
};

export function modelContentError(format: ArtifactFormat, content: string) {
  if (!content.trim()) return "请导入或粘贴非空的本体内容。";
  if (content.length > MODEL_LIMIT) return "本体内容不能超过 250,000 个字符。";
  return artifactContentError(format, content);
}

export async function readModelFile(file: Pick<File, "name" | "size" | "arrayBuffer">) {
  if (!file.size) throw new Error("文件为空，请选择包含本体内容的文件。");
  if (file.size > 1_000_000) throw new Error("模型文件不能超过 1 MB；较大的原件可保存到原始资料。");
  if (/\.(pdf|docx?|xlsx?|pptx?|zip|gz)$/i.test(file.name)) throw new Error("此文件不是模型文本。请保留为原始资料，或导出 JSON、TTL 或 UTF-8 文本后再导入。");
  let bytes: ArrayBuffer;
  try { bytes = await file.arrayBuffer(); } catch { throw new Error("无法读取文件，请重新选择后重试。"); }
  let content: string;
  try { content = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
  catch { throw new Error("文件不是有效的 UTF-8 文本，请转换为 UTF-8 后重试。"); }
  if (content.includes("\0")) throw new Error("文件包含二进制内容。请导出 UTF-8 文本后重试。");
  if (!content.trim()) throw new Error("文件没有可导入的文本内容。");
  if (content.length > MODEL_LIMIT) throw new Error("文件内容超过 250,000 个字符；当前草稿未更改。");
  const format = inferArtifactFormat(file.name);
  const issue = artifactContentError(format, content);
  if (issue) throw new Error(issue);
  const title = (file.name.replace(/\.[^.]+$/, "").trim() || file.name).slice(0, 200);
  return { title, format, content };
}
