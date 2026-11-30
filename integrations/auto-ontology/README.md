# NVIDIA Auto Ontology 单表组件评测 bridge

此目录调用 [NVIDIA Auto Ontology 官方源码](https://github.com/NVIDIA/auto-ontology/tree/db106c3b76111bf8f588a67f0611fb942bdcabdd)，固定提交 `db106c3b76111bf8f588a67f0611fb942bdcabdd`，源码项目版本 `1.3.0`，上游许可 Apache-2.0。它与 kimtoma 的同名应用封装不是同一个交付范围。

执行范围为 **一张表的业务术语与字段映射**：

1. 官方 `semantic.deterministic.column_attribute_specs(columns, [])` 生成列候选。
2. 官方 `semantic.term_extractor.extract_term(table, {}, specs)` 使用上游原有 prompts、Pydantic schemas、清理和同义词逻辑。
3. 返回原生 `TableTermsResult`，字段为 `terms`、`fallback_reason`，不转换成其他平台的类或关系，不用参考答案补齐。

此模式没有运行完整语义编译、跨表关系推断、OWL 生成、数据库取样或查询验证。完整上游产品需要 PostgreSQL/pgvector、ingest/compile 等流程；安装本目录的依赖不等于安装完整产品。

## 组件与 OpenAI 边界

bridge 只替换官方 extractor 模块的 `get_llm_client` 与 `invoke_with_structured_output` 两个传输边界；不改官方源码文件、提示词、清理算法或返回类型。传输使用官方 OpenAI Python SDK、Chat Completions JSON schema（`strict=false`）与原生 Pydantic 校验。需选择支持该接口和结构化输出的模型；仅支持 Responses API 的模型不在此模式范围内。

官方共享传输器按模型前缀选择 NVIDIA/OpenAI-compatible 客户端，部分默认值及 embedding 参数面向 NVIDIA。本目录显式固定 `https://api.openai.com/v1`，模型 ID 原样发送，不添加 `openai/`。不读取 `.env`；不继承 `OPENAI_BASE_URL`、代理、数据库凭据或其他平台配置，不使用 embedding。

表描述必填，所以每次成功执行应有 **两次模型调用**：术语/映射、描述中明确写出的同义词。SDK 和 bridge 均无自动重试。任意一次异常、拒答、不完整 JSON、输出截断、Pydantic 校验失败，或 `fallback_reason` 非空，都使本次失败。

上游 sanitize 还会修复局部无效名称、自动补齐缺失字段，这些情况不一定设置 `fallback_reason`。因此 bridge 在第一轮原始结构化响应进入 sanitize 前，用官方名称校验函数检查术语名/字段显示名，并要求每个候选列恰好映射一次；任何缺失、重复、未知列或无效名称都直接失败。`deterministic_completion_allowed=false` 记录这个验收边界；不修改上游清理函数，也不把确定性补全包装成模型成功生成。

每次请求在独立子进程执行，从启动起总硬截止最多 50 秒；两次请求分别使用剩余预算。超时会终止并等待本地子进程。已被 OpenAI 接受的请求可能继续执行/计费，本地停止不表示远端取消。

## 源码和最小依赖

要求 Python 3.12 或 3.13。源码放在独立目录，不复用正在运行或带改动的旧 checkout。示例命令只用于新目录：

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/NVIDIA/auto-ontology.git /tmp/auto-ontology-component
git -C /tmp/auto-ontology-component sparse-checkout set auto_ontology
git -C /tmp/auto-ontology-component fetch --depth 1 origin db106c3b76111bf8f588a67f0611fb942bdcabdd
git -C /tmp/auto-ontology-component checkout --detach db106c3b76111bf8f588a67f0611fb942bdcabdd
python3.13 -m venv /tmp/auto-ontology-venv
/tmp/auto-ontology-venv/bin/python -m pip install -r integrations/auto-ontology/requirements.txt
```

`requirements.txt` 仅覆盖这个官方组件的正常 import 链，不运行上游 `uv sync` 或完整包安装。由于上游模块导入关系，它包含 SQLAlchemy、psycopg、langchain-postgres 等库；本组件不连接数据库，也不需要启动 PostgreSQL、Docker、前端或其他上游服务。

`source_guard.py` 校验 31 个组件导入文件和 `pyproject.toml` 的组合 SHA-256。源码缺失或有变化会拒绝生成；不能只修改一个版本字符串绕过检查。运行时先导入 venv SDK，再通过受限导入器执行同一份已校验源码字节，并核对实际模块路径；不把源码根目录加入 `sys.path`，不读取上游 `.pyc` 缓存，也不允许清单外上游模块或同名包遮蔽。上游源码不复制进本仓库。

启动前在服务进程环境配置 `AUTO_ONTOLOGY_SOURCE`、`OPENAI_API_KEY`，可选默认 `AUTO_ONTOLOGY_MODEL`。密钥应通过环境或 secret 管理工具注入，不放入命令参数、平台参数、附件或版本记录。

```bash
export AUTO_ONTOLOGY_SOURCE=/tmp/auto-ontology-component
export AUTO_ONTOLOGY_MODEL=your-configured-openai-model
/tmp/auto-ontology-venv/bin/python integrations/auto-ontology/bridge.py --port 8766
```

默认仅监听本机；绑定其他地址必须配置 `OE_BRIDGE_TOKEN`，调用方通过 Bearer 认证访问 bridge。这与调用 OpenAI 的 `OPENAI_API_KEY` 是两层不同凭证。

## 输入、配置和回执

平台 adapter 使用 `auto-ontology-bridge`，模式 `schema_to_terms`，provider `openai`，服务地址例如 `http://127.0.0.1:8766`。平台模型名覆盖服务默认模型。参数只支持 `mode`、`provider`、`timeout_ms`；后者为 100–60,000 的有限数值。

使用通用 `ontology-evaluation/v1` 协议的 `GET /health` 与 `POST /evaluate`。健康检查支持 `?mode=schema_to_terms&provider=openai&model=模型名`，仅验证固定源码、依赖模块可发现和配置存在；不会实际导入依赖来验证运行时兼容性，也不查询模型权限或调用付费模型。

每次仅接收一个 UTF-8 JSON 附件，文件名须以 `.json` 结尾（不区分大小写），内容见 [合成销售订单样例](fixtures/sales-order-schema.json)：

```json
{"table":{"name":"sales_orders","description":"Sales orders placed by customers, not supplier purchase orders.","columns":[{"name":"order_id","data_type":"integer","description":"Sales order identifier"}]}}
```

根对象仅允许 `table`；表仅允许 `name/description/columns`；列仅允许 `name/data_type/description`。表名最多 200 字符、表描述最多 10,000，且均非空；列数 1–16，列名最多 200、数据类型最多 100 且非空，列描述可省略或为空，最多 4,000。列名不允许首尾空白，按精确大小写判重，不悄悄改写字段名或截断内容。拒绝 BOM、重复 JSON key、非有限数字及未声明字段。全文最多 100,000 字符，请求最多 1 MB，并核对文档 SHA-256。不合并多份附件，不补造外键或关系。

生成结果保存为一个 `candidates/json` 产物，保留上游 `TableTermsResult`，绑定原始 `source_document_ids`。回传请求的 `request_id/input_hash`；不向模型发送案例目标、评分规则、参考答案或其他平台结果。

metadata 包含 `framework=AutoOntology`、`framework_version`、`upstream_commit`、`entrypoint`、`scope=single_table_terms`、`mode=schema_to_terms`、`provider=openai`、请求模型 `model`、provider 实际返回的 `actual_models`、累计 `usage`、`llm_calls`。用量未返回时不估算，并通过 `usage_complete=false` 标明不完整。回执不存请求/响应头、密钥或完整原始 SDK 响应。

错误：输入不符 422；组件/凭据未就绪或忙碌 503；模型或结构化输出失败 502；超时 504。对外错误不转发 provider 原始消息/HTML/请求内容。此 bridge 同时只执行一次生成。

## 检查与对比边界

离线测试（不需要 OpenAI key、数据库或上游依赖）：

```bash
cd integrations/auto-ontology
PYTHONDONTWRITEBYTECODE=1 python3 -m unittest -v test_bridge
```

离线测试只证明输入、传输、失败和回执边界；真实生成仍需单独验收。源码健康检查不计作已成功调用模型。

与 Semantica 并列展示时必须显示输入模式和执行范围。此组件测“表结构到业务术语/列映射”；Semantica `text_to_ontology` 测文本到本体，`graph_to_ontology` 测已有实体关系图到本体。可以围绕同一销售订单业务分别演示，但不将不同输入与任务的分数直接排成平台优劣；如要同任务比较，应建立双方均支持的共同输入、输出映射和明确检查项。
