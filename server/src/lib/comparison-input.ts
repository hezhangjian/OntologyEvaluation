import { createHash } from "node:crypto";
import path from "node:path";
import { CaseError, downloadDocument } from "./cases";
import { generationMode } from "../shared/platform-catalog";
import type { ComparisonRun, PlatformConfig } from "../shared/comparison-types";

export function validateGenerationMode(platforms: (PlatformConfig | null)[], documents: {filename: string; text: string}[]) {
  for (const platform of platforms) {
    if (platform?.adapter_type === "semantica-bridge" && !["graph_to_ontology", "text_to_ontology"].includes(generationMode(platform)!)) throw new CaseError("不支持此 Semantica 模式，请配置后新建版本");
    if (platform?.adapter_type === "auto-ontology-bridge" && generationMode(platform) !== "schema_to_terms") throw new CaseError("AutoOntology 当前仅支持单表术语与字段映射，请配置后新建版本");
  }
  const modes = new Set(platforms.map(generationMode).filter(Boolean));
  if (modes.size > 1) throw new CaseError("文字抽取、已有图生成与单表术语提取是不同任务，请分别运行。");
  if (modes.has("schema_to_terms")) return validateSchemaDocuments(documents);
  if (!modes.has("graph_to_ontology")) return;
  const ids = new Set<string>();
  const edges: {source: string; target: string; location: string}[] = [];
  const field = (value: unknown, location: string, limit: number): string => {
    if (typeof value !== "string" || !value.trim() || value.length > limit) throw new CaseError(`${location} 必须是非空文本（最多 ${limit} 字符）`);
    return value;
  };
  for (const {filename, text} of documents) {
    if (!/\.json$/i.test(filename)) throw new CaseError(`${filename}：图模式需要实体关系 JSON 文件。文字资料请选择文字生成模式。`);
    let graph;
    try { graph = JSON.parse(text.replace(/^\uFEFF/, "")); } catch { throw new CaseError(`${filename}：JSON 格式错误`); }
    if (!Array.isArray(graph?.entities) || !Array.isArray(graph?.relationships) || Object.keys(graph).some(k => !["entities", "relationships", "metadata"].includes(k))) throw new CaseError(`${filename}：需要 entities 与 relationships 数组，仅可附加 metadata`);
    for (const [i, entity] of graph.entities.entries()) {
      const location = `${filename} entities[${i}]`;
      const id = field(entity?.id, `${location}.id`, 500);
      field(entity?.type, `${location}.type`, 200);
      if (ids.has(id)) throw new CaseError(`${location}：重复的实体 ID ${id}`);
      ids.add(id);
    }
    for (const [i, edge] of graph.relationships.entries()) {
      const location = `${filename} relationships[${i}]`;
      field(edge?.type, `${location}.type`, 200);
      edges.push({location, source: field(edge?.source, `${location}.source`, 500), target: field(edge?.target, `${location}.target`, 500)});
    }
  }
  if (!ids.size || ids.size > 5000 || edges.length > 10000) throw new CaseError("共同输入需要 1 至 5000 个实体、最多 10000 条关系");
  for (const {source, target, location} of edges) if (!ids.has(source) || !ids.has(target)) throw new CaseError(`${location}：端点 ${!ids.has(source) ? source : target} 未引用共同输入中的实体 ID`);
}

function assertUniqueJsonKeys(text: string, filename: string): void {
  // JSON.parse has already validated syntax. Scan tokens without interpreting string contents as structure.
  const containers: Array<Set<string> | null> = [];
  for (let index = 0; index < text.length; index++) {
    const character = text[index];
    if (character === "{") containers.push(new Set());
    else if (character === "[") containers.push(null);
    else if (character === "}" || character === "]") containers.pop();
    else if (character === '"') {
      const start = index++;
      while (text[index] !== '"') {
        if (text[index] === "\\") index++;
        index++;
      }
      let next = index + 1;
      while (/[ \t\r\n]/.test(text[next] ?? "")) next++;
      const keys = containers[containers.length - 1];
      if (text[next] === ":" && keys) {
        const key = JSON.parse(text.slice(start, index + 1)) as string;
        if (keys.has(key)) throw new CaseError(`${filename}：JSON 对象中存在重复字段名，不会覆盖原值；请删除重复字段后重试`);
        keys.add(key);
      }
    }
  }
}

function validateSchemaDocuments(documents: {filename: string; text: string}[]): void {
  if (documents.length !== 1) throw new CaseError("单表术语提取需要且仅接受 1 份 JSON 附件；不会合并或忽略其他输入，请调整共同输入选择。");
  const {filename, text} = documents[0];
  if (!/\.json$/i.test(filename)) throw new CaseError(`${filename}：单表术语提取需要 JSON 文件`);
  if (text.length > 100_000) throw new CaseError(`${filename}：表结构超过 100000 个字符`);
  if (text.startsWith("\uFEFF")) throw new CaseError(`${filename}：JSON 不能包含 BOM，请另存为无 BOM 的 UTF-8 文件`);
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new CaseError(`${filename}：JSON 格式错误`); }
  assertUniqueJsonKeys(text, filename);
  const object = (value: unknown, location: string, keys: string[]): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new CaseError(`${location} 必须是对象`);
    if (Object.keys(value).some(key => !keys.includes(key))) throw new CaseError(`${location} 包含不支持的字段；仅接受 ${keys.join("、")}`);
    return value as Record<string, unknown>;
  };
  const field = (value: unknown, location: string, limit: number, empty = false): string => {
    if (typeof value !== "string" || (!empty && !value.trim()) || value.length > limit) throw new CaseError(`${location} 必须是${empty ? "" : "非空"}文本（最多 ${limit} 字符）`);
    return value.trim();
  };
  const schema = object(parsed, filename, ["table"]);
  const table = object(schema.table, `${filename} table`, ["name", "description", "columns"]);
  field(table.name, `${filename} table.name`, 200);
  field(table.description, `${filename} table.description`, 10_000);
  if (!Array.isArray(table.columns) || table.columns.length < 1 || table.columns.length > 16) throw new CaseError(`${filename}：单表需要 1 至 16 列，不会截取或忽略多余字段`);
  const names = new Set<string>();
  table.columns.forEach((value, index) => {
    const location = `${filename} table.columns[${index}]`;
    const column = object(value, location, ["name", "data_type", "description"]);
    const name = field(column.name, `${location}.name`, 200);
    if (column.name !== name) throw new CaseError(`${location}：字段名不能包含首尾空白，请修正源 JSON；不会自动改写列名`);
    if (names.has(name)) throw new CaseError(`${location}：列名重复（按去除首尾空白后的名称判断）`);
    names.add(name);
    field(column.data_type, `${location}.data_type`, 100);
    if (column.description !== undefined) field(column.description, `${location}.description`, 4_000, true);
  });
}

export function readComparisonDocuments(run: Pick<ComparisonRun, "snapshot" | "case_id">): Array<{id: string; filename: string; sha256: string; text: string}> {
  if (!run.snapshot.documents.length) throw new CaseError("本轮没有可用于平台建模的原始资料");
  let totalCharacters = 0;
  return run.snapshot.documents.map((document) => {
    const extension = path.extname(document.filename).toLowerCase();
    if (![".txt", ".md", ".markdown", ".json", ".csv", ".ttl", ".nt", ".nq", ".n3"].includes(extension)) {
      throw new CaseError(`“${document.filename}”不是支持的文本格式。请转换为 UTF-8 文本，并在共同输入中选中文本、排除此附件，或导入平台已有结果；原件始终保留。`);
    }
    const {document: actual, bytes} = downloadDocument(run.case_id, document.id);
    if (actual.sha256 !== document.sha256 || createHash("sha256").update(bytes).digest("hex") !== document.sha256) {
      throw new CaseError(`“${document.filename}”与本轮冻结的资料指纹不一致，已停止发送`);
    }
    let content: string;
    try { content = new TextDecoder("utf-8", {fatal: true, ignoreBOM: true}).decode(bytes); }
    catch { throw new CaseError(`“${document.filename}”不是有效 UTF-8 文本`); }
    if (!content.trim()) throw new CaseError(`“${document.filename}”没有可用于建模的文本，请选择有内容的共同输入；原件仍保留`);
    if (content.includes("\0")) throw new CaseError(`“${document.filename}”包含二进制内容，不能作为文本发送`);
    totalCharacters += content.length;
    if (totalCharacters > 100_000) throw new CaseError("本轮全部资料超过 100000 个字符，请缩小共同输入范围后重试");
    return {id: document.id, filename: document.filename, sha256: document.sha256, text: content};
  });
}
