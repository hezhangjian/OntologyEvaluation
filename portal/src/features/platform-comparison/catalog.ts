export type PlatformId = "self" | "semantica" | "foundry" | "protege" | "auto-ontology";
export type EvidenceStatus = "documented" | "conditional" | "unknown";

export type Cell = {
  status: EvidenceStatus;
  label: string;
  detail: string;
  sourceIds: string[];
};

export type Platform = {
  id: PlatformId;
  name: string;
  subtitle: string;
  summary: string;
};

export type ComparisonRow = {
  id: string;
  group: string;
  title: string;
  cells: Record<PlatformId, Cell>;
};

export type EvidenceSource = { title: string; url: string };

export const checkedAt = "2026-11-30";
const autoCommit = "db106c3b76111bf8f588a67f0611fb942bdcabdd";
const autoSource = `https://github.com/NVIDIA/auto-ontology/blob/${autoCommit}`;

export const platforms: Platform[] = [
  {
    id: "self", name: "自研平台", subtitle: "待补充版本和证据",
    summary: "通过同一业务案例补充实际产物与验证记录，再判断功能是否满足需求。",
  },
  {
    id: "semantica", name: "Semantica", subtitle: "Python SDK + Explorer",
    summary: "本次核查覆盖文本抽取、图到本体、标准导出及 Explorer；组件能力分别注明。",
  },
  {
    id: "foundry", name: "Palantir Foundry", subtitle: "Ontology + AIP 配套能力",
    summary: "本次核查覆盖数据映射、对象查询、权限和业务动作；LLM 抽取需要 AIP。",
  },
  {
    id: "protege", name: "Protégé", subtitle: "Desktop + WebProtégé",
    summary: "桌面端承担 OWL 编辑和推理；网页端承担协作与历史，不能视为同一部署的能力。",
  },
  {
    id: "auto-ontology", name: "Auto-Ontology", subtitle: `NVIDIA · ${autoCommit.slice(0, 7)}`,
    summary: "上游从数据库元数据编译语义模型；本工具仅接入单表术语与字段映射，未实测完整产品。",
  },
];

export const sources: Record<string, EvidenceSource> = {
  "s-extract": { title: "Semantica · Semantic Extract", url: "https://github.com/semantica-agi/semantica/blob/main/docs/reference/semantic_extract.md" },
  "s-ontology": { title: "Semantica · Ontology Module", url: "https://github.com/semantica-agi/semantica/blob/main/docs/reference/ontology.md" },
  "s-explorer": { title: "Semantica · Explorer", url: "https://github.com/semantica-agi/semantica/blob/main/docs/reference/explorer.md" },
  "f-llm": { title: "Foundry · Use LLM node", url: "https://www.palantir.com/docs/foundry/pipeline-builder/pipeline-builder-llm" },
  "f-map": { title: "Foundry · 创建对象类型与属性映射", url: "https://www.palantir.com/docs/foundry/object-link-types/create-object-type" },
  "f-manager": { title: "Foundry · Ontology Manager", url: "https://www.palantir.com/docs/foundry/ontology-manager/overview" },
  "f-query": { title: "Foundry · Object Explorer 搜索对象", url: "https://www.palantir.com/docs/foundry/object-explorer/search-objects" },
  "f-permission": { title: "Foundry · 对象权限", url: "https://www.palantir.com/docs/foundry/object-permissioning/overview" },
  "f-branch": { title: "Foundry · 本体分支与审查", url: "https://www.palantir.com/docs/foundry/ontologies/branching-ontology" },
  "f-actions": { title: "Foundry · 对象编辑与业务动作", url: "https://www.palantir.com/docs/foundry/object-edits/overview" },
  "p-software": { title: "Protégé · 官方软件功能说明", url: "https://protege.stanford.edu/software/" },
  "p-query": { title: "Protégé · DL Query", url: "https://protegewiki.stanford.edu/wiki/DLQueryTab" },
  "a-product": { title: "NVIDIA/auto-ontology · 官方 README：语义编译与问答", url: `${autoSource}/README.md#how-it-works` },
  "a-extractor": { title: "NVIDIA/auto-ontology · extract_term 源码", url: `${autoSource}/auto_ontology/semantic/term_extractor.py` },
  "a-auth": { title: "NVIDIA/auto-ontology · 鉴权与角色", url: `${autoSource}/docs/authentication.md` },
};

function unknown(detail = "本次未找到足够官方证据；不代表不支持。"): Cell {
  return { status: "unknown", label: "待验证", detail, sourceIds: [] };
}

function documented(label: string, detail: string, ...sourceIds: string[]): Cell {
  return { status: "documented", label, detail, sourceIds };
}

function conditional(label: string, detail: string, ...sourceIds: string[]): Cell {
  return { status: "conditional", label, detail, sourceIds };
}

function cells(semantica: Cell, foundry: Cell, protege: Cell, autoOntology: Cell): Record<PlatformId, Cell> {
  return {
    self: unknown("待补充自研平台版本、功能证据与实测结果。"),
    semantica, foundry, protege, "auto-ontology": autoOntology,
  };
}

export const rows: ComparisonRow[] = [
  {
    id: "text-extraction", group: "资料与建模", title: "从文字提取实体和信息",
    cells: cells(
      documented("实体 / 关系抽取", "提供实体、关系和三元组抽取；可选规则、HuggingFace 或 LLM，依赖各自配置。", "s-extract"),
      conditional("AIP 流水线抽取", "Pipeline Builder 的 Use LLM 节点提供实体提取模板；需要管理员授予 AIP 能力权限。", "f-llm"),
      unknown(),
      unknown("单表元数据中的术语提议不等于从任意文字资料抽取实体与关系。"),
    ),
  },
  {
    id: "table-mapping", group: "资料与建模", title: "把表字段映射为本体属性",
    cells: cells(
      unknown("本次未核实表字段到本体属性的交互式映射能力。"),
      documented("数据列映射到对象属性", "创建对象类型时可选择数据源，将列映射为属性，也可批量添加尚未映射的列。", "f-map"),
      unknown(),
      documented("业务术语与列属性映射", "上游用列属性将术语关联到源表和字段。本工具仅运行 extract_term，返回单表的原生 TableTermsResult（含源列与显示名），不执行完整语义编译。", "a-product", "a-extractor"),
    ),
  },
  {
    id: "graph-to-ontology", group: "资料与建模", title: "从已有实体关系生成本体",
    cells: cells(
      documented("图数据生成 OWL", "OntologyGenerator 从实体和关系数据生成本体；这是图到本体，不等于原始文档自动建模。", "s-ontology"),
      unknown(), unknown(),
      unknown("上游从数据库元数据编译语义图，不据此认定支持导入现成的实体关系图生成本体。"),
    ),
  },
  {
    id: "visual-modeling", group: "资料与建模", title: "在界面中查看和维护模型",
    cells: cells(
      conditional("Explorer 本体编辑", "需启动 Explorer；其 Ontology Hub 文档列出可视化编辑器。", "s-explorer"),
      documented("Ontology Manager", "在界面中创建和维护对象类型、动作类型及数据连接。", "f-manager"),
      documented("桌面 / 网页编辑", "桌面端可编辑 OWL 并可视化结构；WebProtégé 支持浏览器协作编辑。", "p-software"),
      documented("语义图查看与术语维护", "上游 Web UI 可浏览语义图并修订术语、描述和 SQL 属性；本工具的单表连接不包含该界面。", "a-product"),
    ),
  },
  {
    id: "owl-rdf", group: "标准与验证", title: "交换 OWL / RDF 标准文件",
    cells: cells(
      documented("OWL / RDF 导出", "提供 Turtle、RDF/XML、JSON-LD 序列化。", "s-ontology"),
      unknown("本次未核实 Foundry Ontology 原生 OWL/RDF 往返交换能力。"),
      documented("OWL 2 / RDF", "支持 OWL 2；WebProtégé 可上传下载 RDF/XML、Turtle、OWL/XML 等格式。", "p-software"),
      unknown("上游文档描述的是 Ossie YAML 导入导出；本次未核实 OWL/RDF 交换。"),
    ),
  },
  {
    id: "shacl", group: "标准与验证", title: "按 SHACL 检查数据约束",
    cells: cells(
      documented("SHACL 形状与校验", "生成 SHACL shapes、验证图并返回违规报告；不等于证明业务语义正确。", "s-ontology"),
      unknown("业务规则或类型检查不能直接当作 SHACL 支持。"),
      unknown("OWL 推理与 SHACL 数据校验不同；插件支持需另行核实。"),
      unknown("上游查询与目录检查不能视为 SHACL 数据约束校验。"),
    ),
  },
  {
    id: "owl-reasoning", group: "标准与验证", title: "做 OWL 逻辑推理",
    cells: cells(
      unknown("本次未完成 OWL DL 推理能力核实；不能将其他推理模块直接等同于该能力。"),
      unknown(),
      conditional("桌面端连接推理器", "Protégé Desktop 可连接 HermiT、Pellet 等描述逻辑推理器；适用范围取决于推理器。", "p-software"),
      unknown("未核实 OWL 逻辑推理；从表结构推断连接不等同于 OWL 推理。"),
    ),
  },
  {
    id: "query", group: "查询与业务使用", title: "查询对象和关系",
    cells: cells(
      conditional("Explorer 搜索与路径", "Explorer 提供图搜索与节点间路径查找；需装配并运行该组件。", "s-explorer"),
      documented("对象搜索与关联探索", "Object Explorer 可搜索对象、筛选并沿关联查找其他对象。", "f-query"),
      conditional("桌面端 DL Query", "DL Query 使用 Manchester OWL 表达式查询；须先运行推理器完成分类。", "p-query"),
      conditional("语义检索与关联查询", "上游问答检索术语、列与连接路径，再检查并执行 SQL；依赖数据源、语义编译和模型服务。本工具未接入 text-to-SQL。", "a-product"),
    ),
  },
  {
    id: "business-actions", group: "查询与业务使用", title: "通过业务动作修改对象",
    cells: cells(
      unknown(),
      documented("Actions 业务动作", "通过动作修改属性、建立或删除链接、创建或删除对象；依照动作配置执行。", "f-actions"),
      unknown("编辑本体文件不等于业务应用中的事务动作。"),
      unknown("维护术语定义并不等同于通过业务动作修改源数据对象。"),
    ),
  },
  {
    id: "permissions", group: "治理与协作", title: "控制谁能查看或修改",
    cells: cells(
      unknown("API key 鉴权不能直接等同于按用户、对象或属性授权。"),
      documented("资源 / 对象权限", "区分本体资源与对象数据权限；对象和属性安全策略需按实际配置验证。", "f-permission"),
      conditional("Web 项目共享权限", "WebProtégé 支持项目共享和权限；不能据此宣称具有 Foundry 同粒度的对象数据权限。", "p-software"),
      documented("按调用者角色授权", "上游 Web/API 按用户角色授权，API 令牌沿用其所有者权限；不据此推断任意对象或字段粒度的授权。", "a-auth"),
    ),
  },
  {
    id: "change-history", group: "治理与协作", title: "追踪修改并协作审查",
    cells: cells(
      unknown("图的时间快照不等于本体协作分支与审批；本次未核实同等能力。"),
      documented("分支 / 提案 / 审查", "Ontology 集成 Global Branching，支持隔离修改、冲突处理、提案审查与合并。", "f-branch"),
      conditional("Web 修改历史", "WebProtégé 提供修改追踪、完整修订历史和讨论；未据此宣称 Git 式分支合并。", "p-software"),
      unknown("上游文档描述专家认证与保留人工修改；尚未核实完整修订历史、分支或协作审查流程。"),
    ),
  },
];
