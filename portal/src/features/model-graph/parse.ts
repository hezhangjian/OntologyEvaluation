type Fields = Record<string, unknown>;
export type GraphLayer = "table" | "terms" | "entities" | "ontology";
export type GraphNode = { id: string; name: string; type: string; description?: string; fields: Fields; paths: string[]; unresolved?: true };
export type GraphEdge = { id: string; from: string; to: string; label: string; path: string; fields: Fields };
export type ModelGraph = { layer: GraphLayer; nodes: GraphNode[]; edges: GraphEdge[]; facts: Fields };
export type GraphPreview = { graph?: ModelGraph; message?: string; raw?: string };

export const PREVIEW_LIMIT = 512 * 1024;
const MAX_NODES = 80;
const MAX_EDGES = 180;
export const LAYERS: Record<GraphLayer, string> = { table: "原始表结构", terms: "术语与字段映射", entities: "实体关系图", ontology: "本体结构" };

const key = (...parts: string[]) => JSON.stringify(parts);
const isRecord = (value: unknown): value is Fields => !!value && typeof value === "object" && !Array.isArray(value);
const text = (value: unknown): value is string => typeof value === "string" && !!value.trim();
const omit = (record: Fields, ...keys: string[]) => Object.fromEntries(Object.entries(record).filter(([name]) => !keys.includes(name)));
function invalid(path: string): never { throw new Error(`结构不完整或无法唯一识别：${path}。请核对原始结果。`); }
function record(value: unknown, path: string) { return isRecord(value) ? value : invalid(path); }
function required(value: unknown, path: string) { return text(value) ? value : invalid(path); }
function list(value: unknown, path: string) { return Array.isArray(value) ? value as unknown[] : invalid(path); }
function refs(value: unknown, path: string): string[] {
  const items = Array.isArray(value) ? value : [value];
  if (!items.length) invalid(path);
  return [...new Set(items.map(item => required(item, path)))].sort();
}

export function parseGraph(raw: string, format: string): GraphPreview {
  if (raw.length > PREVIEW_LIMIT || new TextEncoder().encode(raw).length > PREVIEW_LIMIT) return { message: "内容超过 512 KB，无法在图上预览。请下载原件或查看保存结果。" };
  if (format !== "json") return { raw, message: format === "text" || format === "markdown" ? "这份资料是文字，没有可直接展示的结构。" : "此格式暂不支持画图，请查看原始内容。" };
  let value: unknown;
  try { value = JSON.parse(raw); } catch { return { raw, message: "这不是有效的 JSON。请核对原始内容及格式。" }; }
  try {
    // Bound recursion and details rendering as well as the visible graph size.
    const pending: [unknown, number][] = [[value, 0]];
    let count = 0;
    while (pending.length) {
      const [item, depth] = pending.pop()!;
      if (++count > 20000 || depth > 32) throw new Error("数据结构过大或嵌套过深，无法画图。请查看原始结果。");
      if (item && typeof item === "object") for (const child of Object.values(item)) pending.push([child, depth + 1]);
    }
    const graph = isRecord(value) ? normalize(value) : undefined;
    if (!graph) return { raw, message: "未识别这份 JSON 结构，请查看原始内容；不会从中猜测节点。" };
    if (!graph.nodes.length) return { raw, message: "这份结构没有可展示的节点，请查看原始结果。" };
    return { raw, graph };
  } catch (error) { return { raw, message: (error as Error).message }; }
}

function normalize(root: Fields): ModelGraph | undefined {
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();
  function node(id: string, name: string, type: string, path: string, fields: Fields, unresolved?: true) {
    if (nodes.size >= MAX_NODES) throw new Error(`节点超过 ${MAX_NODES} 个，无法完整画图。请查看原始结果。`);
    if (nodes.has(id)) invalid(`${path}（重复标识：${name}）`);
    const description = fields.description ?? fields.comment;
    nodes.set(id, { id, name, type, fields, paths: [path], ...(text(description) && { description }), ...(unresolved && { unresolved }) });
    return id;
  }
  function edge(id: string, from: string, to: string, label: string, path: string, fields: Fields = {}) {
    if (edges.size >= MAX_EDGES) throw new Error(`关系超过 ${MAX_EDGES} 条，无法完整画图。请查看原始结果。`);
    if (edges.has(id)) invalid(`${path}（重复关系：${label}）`);
    edges.set(id, { id, from, to, label, path, fields });
  }
  function finish(layer: GraphLayer, ...represented: string[]): ModelGraph {
    return { layer, nodes: [...nodes.values()], edges: [...edges.values()], facts: omit(root, ...represented) };
  }
  function missing(ref: string, path: string, ambiguous = false) {
    const id = key("unresolved", ref);
    const existing = nodes.get(id);
    if (!existing) node(id, ref, ambiguous ? "引用不唯一" : "未解析引用", path, {}, true);
    else if (!existing.paths.includes(path)) existing.paths.push(path);
    return id;
  }

  const families = ["table", "terms", "entities", "classes"].filter(name => Object.hasOwn(root, name));
  if (families.length > 1) return invalid("$（同时包含多种图结构）");
  switch (families[0]) {
    case "table": {
      const table = record(root.table, "$.table");
      const name = required(table.name, "$.table.name");
      const parent = node(key("table", name), name, "表", "$.table", omit(table, "columns"));
      list(table.columns, "$.table.columns").forEach((item, i) => {
        const path = `$.table.columns[${i}]`;
        const column = record(item, path);
        const name = required(column.name, `${path}.name`);
        const field = node(key("column", parent, name), name, text(column.data_type) ? column.data_type : "字段", path, column);
        edge(key("column", field), parent, field, "字段", path);
      });
      return finish("table", "table");
    }
    case "terms": {
      list(root.terms, "$.terms").forEach((item, i) => {
        const path = `$.terms[${i}]`;
        const term = typeof item === "string" ? { name: item } : record(item, path);
        const name = required(term.name, `${path}.name`);
        const parent = node(key("term", name), name, "术语", path, omit(term, "attributes"));
        list(term.attributes === undefined ? [] : term.attributes, `${path}.attributes`).forEach((entry, j) => {
          const attrPath = `${path}.attributes[${j}]`;
          const attr = record(entry, attrPath);
          const column = required(attr.source_column, `${attrPath}.source_column`);
          const field = node(key("mapping", parent, column), text(attr.display_name) ? attr.display_name : column, "映射字段", attrPath, attr);
          edge(key("mapping", field), parent, field, "映射字段", attrPath);
        });
      });
      return finish("terms", "terms");
    }
    case "entities": {
      list(root.entities, "$.entities").forEach((item, i) => {
        const path = `$.entities[${i}]`;
        const entity = record(item, path);
        const id = required(entity.id, `${path}.id`);
        node(key("entity", id), text(entity.name) ? entity.name : id, text(entity.type) ? entity.type : "实体", path, entity);
      });
      const endpoint = (ref: string, path: string) => nodes.has(key("entity", ref)) ? key("entity", ref) : missing(ref, path);
      list(root.relationships === undefined ? [] : root.relationships, "$.relationships").forEach((item, i) => {
        const path = `$.relationships[${i}]`;
        const rel = record(item, path);
        const source = required(rel.source, `${path}.source`);
        const target = required(rel.target, `${path}.target`);
        const type = required(rel.type, `${path}.type`);
        const id = rel.id === undefined ? key("tuple", source, type, target) : key("id", required(rel.id, `${path}.id`));
        edge(id, endpoint(source, `${path}.source`), endpoint(target, `${path}.target`), type, path, rel);
      });
      return finish("entities", "entities", "relationships");
    }
    case "classes": {
      const aliases = new Map<string, Set<string>>();
      const parents: { id: string; path: string; refs: string[] }[] = [];
      list(root.classes, "$.classes").forEach((item, i) => {
        const path = `$.classes[${i}]`;
        const cls = typeof item === "string" ? { name: item } : record(item, path);
        const name = required(cls.name, `${path}.name`);
        const uri = cls.uri === undefined ? undefined : required(cls.uri, `${path}.uri`);
        const id = node(key("class", uri ?? name), name, "类", path, omit(cls, "parent"));
        for (const alias of [name, ...(uri ? [uri] : [])]) {
          if (!aliases.has(alias)) aliases.set(alias, new Set());
          aliases.get(alias)!.add(id);
        }
        if (cls.parent != null && cls.parent !== "") parents.push({ id, path: `${path}.parent`, refs: refs(cls.parent, `${path}.parent`) });
      });
      const endpoint = (ref: string, path: string) => {
        const matches = aliases.get(ref);
        return matches?.size === 1 ? [...matches][0] : missing(ref, path, !!matches?.size);
      };
      for (const parent of parents) for (const ref of parent.refs) edge(key("parent", parent.id, ref), parent.id, endpoint(ref, parent.path), "继承", parent.path, { parent: ref });

      const properties = new Set<string>();
      for (const collection of ["relationships", "properties"]) {
        list(root[collection] === undefined ? [] : root[collection], `$.${collection}`).forEach((item, i) => {
          const path = `$.${collection}[${i}]`;
          const prop = record(item, path);
          const name = required(prop.name, `${path}.name`);
          const type = prop.type ?? (collection === "relationships" ? "object" : undefined);
          if (type !== "object" && type !== "data") return invalid(`${path}.type`);
          const id = key("property", prop.uri === undefined ? name : required(prop.uri, `${path}.uri`));
          if (properties.has(id)) invalid(`${path}（重复属性标识：${name}）`);
          properties.add(id);
          const domain = refs(prop.domain, `${path}.domain`);
          const range = refs(prop.range, `${path}.range`);
          const fields = { ...prop, type, domain, range };
          if (type === "object" && domain.length === 1 && range.length === 1) {
            edge(id, endpoint(domain[0], `${path}.domain`), endpoint(range[0], `${path}.range`), name, path, fields);
          } else {
            node(id, name, type === "data" ? "数据属性" : "对象属性", path, fields);
            for (const ref of domain) edge(key(id, "domain", ref), endpoint(ref, `${path}.domain`), id, type === "data" ? "数据属性" : "定义域", path);
            if (type === "object") for (const ref of range) edge(key(id, "range", ref), id, endpoint(ref, `${path}.range`), "值域", path);
          }
        });
      }
      return finish("ontology", "classes", "relationships", "properties");
    }
  }
}

// Object key order and source array locations do not define structural identity.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map(name => `${JSON.stringify(name)}:${canonical(value[name])}`).join(",")}}`;
  return JSON.stringify(value);
}

export type GraphChange = { kind: "新增" | "移除" | "变更"; category: "节点" | "关系" | "模型信息"; label: string };
export function diffGraphs(before: ModelGraph, after: ModelGraph): GraphChange[] | null {
  if (before.layer !== after.layer) return null;
  const changes: GraphChange[] = [];
  function compare<T>(category: GraphChange["category"], left: T[], right: T[], id: (item: T) => string, label: (item: T, graph: ModelGraph) => string, data: (item: T) => unknown) {
    const a = new Map(left.map(item => [id(item), item]));
    const b = new Map(right.map(item => [id(item), item]));
    for (const [k, item] of a) {
      if (!b.has(k)) changes.push({ kind: "移除", category, label: label(item, before) });
      else if (canonical(data(item)) !== canonical(data(b.get(k)!))) changes.push({ kind: "变更", category, label: label(b.get(k)!, after) });
    }
    for (const [k, item] of b) if (!a.has(k)) changes.push({ kind: "新增", category, label: label(item, after) });
  }
  compare("节点", before.nodes.filter(n => !n.unresolved), after.nodes.filter(n => !n.unresolved), n => n.id,
    n => n.name + (text(n.fields.id ?? n.fields.uri) ? ` [${n.fields.id ?? n.fields.uri}]` : ""), n => [n.name, n.type, n.fields]);
  compare("关系", before.edges, after.edges, e => e.id, (e, graph) => {
    const name = (id: string) => graph.nodes.find(n => n.id === id)?.name ?? id;
    return `${name(e.from)} —${e.label}→ ${name(e.to)}`;
  }, e => [e.from, e.to, e.label, e.fields]);
  compare("模型信息", Object.entries(before.facts), Object.entries(after.facts), ([name]) => name, ([name]) => name, ([, value]) => value);
  return changes;
}
