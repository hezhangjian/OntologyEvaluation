# Semantica 评测 bridge

这是 OntologyEvaluation 自带的薄 HTTP 适配服务，直接调用官方 Semantica Python API。它不是 Semantica Explorer，平台地址不能填写原生 Explorer 地址来代替。

已核验并固定的上游源码：[Semantica 0.8.0 / 084a6d4](https://github.com/semantica-agi/semantica/tree/084a6d440ed12efbd47e4951887bb43193e2cbaf)。bridge 的健康检查与每轮回执都记录实际安装的 Semantica 版本。

## 两种输入模式

| 模式 | 实际调用 | 输入 | 模型要求 |
| --- | --- | --- | --- |
| `graph_to_ontology` | `OntologyGenerator.generate_ontology` | 每份资料均为 `entities` / `relationships` JSON 图 | 无 LLM；不下载 NLP 模型 |
| `text_to_ontology` | `OntologyEngine.from_text` | 本轮冻结的 UTF-8 文本资料 | 配置 provider、model 和其 SDK / 凭证 |

图模式比较“相同结构化图如何生成本体”，不衡量原始文档抽取质量。文本模式与图模式应建成不同实验条件，不把二者得分直接排成优劣。

`graph_to_ontology` 默认 `min_occurrences=1`，显式调用 `validate=False`，不宣称运行了可选的 Java 推理器或证明语义正确。返回的 JSON 保留官方生成结果。候选模型放在 `candidates` 阶段，输入整理记录放在 `parsing` 阶段；不会自动标记为人工确认模型。

## 本地启动

要求 Python 3.11–3.13（本机实测环境为独立 Python 3.13 venv）。从项目根目录运行：

```bash
OE_SEMANTICA_ENV="$(mktemp -d)/venv"
/opt/homebrew/bin/python3.13 -m venv "$OE_SEMANTICA_ENV"
"$OE_SEMANTICA_ENV/bin/python" -m pip install -r integrations/semantica/requirements.txt
PYTHONDONTWRITEBYTECODE=1 "$OE_SEMANTICA_ENV/bin/python" integrations/semantica/bridge.py --port 8765
```

这里只安装官方核心依赖，不安装 `semantica[all]`。上面的虚拟环境放在系统临时目录，避免改动项目或其他 worktree。部署时可另选专用环境目录；不要混用 PATH 中恰好存在的旧 Semantica 安装。非 macOS 环境请替换 Python 可执行路径，版本须在 3.11.5–3.13 范围内。

容器部署时，应把 bridge 地址设置为 worker 能访问的服务地址；容器中的 `127.0.0.1` 指向容器本身。bridge 绑定到非本机地址前要求配置 `OE_BRIDGE_TOKEN`。

在“平台配置”选择 **Semantica bridge**：

- 服务地址：`http://127.0.0.1:8765`
- 参数：`{"mode":"graph_to_ontology","min_occurrences":1}`
- 模型名：留空
- bridge 密钥环境变量：本机无认证运行可留空；启用认证后填写 Node 服务端保存该 token 的环境变量名。

图输入样例见 [fixtures/maintenance-graph.json](fixtures/maintenance-graph.json)，全部为合成数据。上传到测试案例后，为候选模型配置共同检查规则，再启动对比。官方生成器可能规范化类名；应该记录实际输出，不把预期标签替换进结果。

## 文本生成模式

以 OpenAI 为例，在相同虚拟环境额外安装官方 provider SDK，并在 **bridge 服务进程**配置：

```bash
"$OE_SEMANTICA_ENV/bin/python" -m pip install -r integrations/semantica/requirements-openai.txt
# 通过你的环境/secret 管理方式设置 OPENAI_API_KEY，不写入平台参数或版本记录。
export SEMANTICA_PROVIDER=openai
export SEMANTICA_MODEL=your-configured-model
"$OE_SEMANTICA_ENV/bin/python" integrations/semantica/bridge.py --port 8765
```

平台参数改为 `{"mode":"text_to_ontology","provider":"openai"}`，模型名使用同一目标模型。平台中的 `model_name` 和 `params.provider` 可以覆盖服务默认值。支持的 provider 为 openai、anthropic、gemini、groq、deepseek、ollama；需另外安装对应 SDK。Ollama 需显式设置 `SEMANTICA_PROVIDER=ollama`，并自行启动本地模型服务。

`/health` 的文本模式 ready 仅在服务默认 provider、model、SDK 与所需凭证已配置时为 true；不会调用付费模型，也不证明模型在线或可用。现在可使用 `GET /health?mode=text_to_ontology&provider=openai&model=目标模型` 检查平台覆盖配置：返回 `configuration: {mode, provider, model, ready, reasons}`，同时更新该模式的 `readiness`。未传入的 provider/model 使用服务默认值；显式覆盖不会改变默认值。不带 query 的 `/health` 保持原有默认配置检查。图模式不需要 provider/model。请求地址中不得放入密钥，bridge 也不记录 query 值。

ready 仅验证 SDK、凭据存在性和模型名非空，不查询模型是否存在或是否有权限。具体模型能力仍须实际运行验证。固定版本通过 Chat Completions 调用并请求 JSON；不能把仅支持 Responses API 的模型直接视为兼容。核心安装测试没有调用云模型，不能视为文本模式端到端验收。

认证分为两层：

1. `OE_BRIDGE_TOKEN`：保护本 bridge，调用方发送 `Authorization: Bearer ...`；Node 平台配置只存 token 的环境变量名。
2. `OPENAI_API_KEY` 等：供 Semantica 调用模型，仅存在 bridge 进程环境中。

默认只监听本机。绑定非本机地址时必须设置 `OE_BRIDGE_TOKEN`，并在部署层提供 TLS。bridge 不会自动解析 PDF/Word；这些资料先整理为共同输入文本，或通过手动导入已有产物参与对比。

## 通用 HTTP 协议：ontology-evaluation/v1

其他平台可以实现同一协议，在平台配置中选择“通用评测 HTTP bridge”。

`GET /health`：

```json
{
  "protocol": "ontology-evaluation/v1",
  "ok": true,
  "framework": {"name": "Semantica", "version": "0.8.0"},
  "capabilities": ["graph_to_ontology", "text_to_ontology"],
  "readiness": {"graph_to_ontology": true, "text_to_ontology": false}
}
```

`POST /evaluate` 请求：

```json
{
  "protocol": "ontology-evaluation/v1",
  "request_id": "unique-run-member-id",
  "case": {"id": "case-id", "title": "案例名称", "concern": "反馈问题"},
  "input_hash": "frozen-input-fingerprint",
  "documents": [
    {"id": "document-id", "filename": "graph.json", "sha256": "sha256-of-exact-utf8-text", "text": "..."}
  ],
  "configuration": {"model_name": null, "params": {"mode": "graph_to_ontology"}}
}
```

不会发送评分规则、参考答案、`expected_outcome` 或其他平台的输出。Semantica bridge 独立核对每份文档文本的 SHA-256。请求最多 1 MB；所有资料合计最多 100,000 字符。图模式最多 5,000 个实体、10,000 条关系，每个实体必须有唯一 `id`、`type`，每条关系须有 `source`、`target`、`type`，端点必须存在。所有输入都必须符合模式，不能悄悄丢弃不支持的文档。

响应必须回传同一 `request_id` 和 `input_hash`：

```json
{
  "protocol": "ontology-evaluation/v1",
  "request_id": "unique-run-member-id",
  "input_hash": "frozen-input-fingerprint",
  "artifacts": [{
    "stage": "candidates",
    "title": "生成结果",
    "format": "json",
    "content": "{\"classes\":[],\"properties\":[]}",
    "explanation": "记录所使用的实际方法和结果限制。",
    "source_document_ids": ["document-id"],
    "source_location": "本轮输入资料"
  }],
  "metadata": {"framework_version": "0.8.0", "mode": "graph_to_ontology", "elapsed_ms": 123}
}
```

此响应仅展示结构，空 `classes` 不会被 Semantica bridge 接受为成功模型。阶段可为 parsing、candidates、fusion、evaluation、confirmed、other；格式可为 text、json、markdown、ttl。返回 1–20 条产物，每条内容不超过 250,000 字符，总响应不超过 2 MB。所有来源 ID 必须属于本轮资料，元信息不能包含凭证。

Node 客户端不跟随重定向，请求总超时最多 60 秒（可用 `params.timeout_ms` 下调），不会自动重试。文本生成在独立子进程执行，默认本地硬截止 50 秒；OpenAI/DeepSeek/Groq 的 SDK 网络超时为 45 秒、连接超时最多 5 秒、SDK 自动重试为 0。下调 `timeout_ms` 时，bridge 同步缩短预算。硬截止会结束并等待本地生成子进程，释放 bridge；远端已接受的请求仍可能继续计费，不能把本地停止理解为远端取消，应核查后再决定是否重跑。其他 provider 也受本地硬截止约束，但不宣称改写了其 SDK 默认重试策略。

bridge 同时只执行一次生成，忙碌返回 503；输入错误返回 422，未配置框架/模型返回 503，本地或 SDK 超时返回 504，文本 provider 失败返回经过脱敏的 502，其他框架运行失败返回 500。一个平台失败不会阻止其他平台留下结果。

文本执行器使用上游 `engine.llm.set_provider(..., use_pool=False)` 为本次调用创建独立实例，再用 SDK `with_options` 配置预算；没有修改已安装框架。调用 `from_text` 时不重复传 provider，避免上游重新创建实例覆盖预算。若 provider 实际回传模型名和数值 usage，回执会附带 `actual_model` / `usage`，这些字段没有返回时就缺省；不根据请求模型名推算实际模型或费用。`model` 仍表示请求模型，Semantica 的本体是其规范化结果，不是完整原始模型响应。

## 验证

```bash
PYTHONDONTWRITEBYTECODE=1 "$OE_SEMANTICA_ENV/bin/python" integrations/semantica/test_bridge.py
PYTHONDONTWRITEBYTECODE=1 "$OE_SEMANTICA_ENV/bin/python" integrations/semantica/test_model_runtime.py
```

适配器测试使用合成 HTTP 响应验证协议安全边界；Python 测试的 graph 生成测试调用实际安装的 Semantica，缺少该包会跳过并明确显示，不能作为真实连接成功的证据。`test_model_runtime.py` 检查真实 SDK 实例的预算配置，以及离线失败/诊断边界，不调用真实模型；其中合成响应不作为模型成功证据。Node 适配器与案例联调使用根目录 README 中的 pnpm 检查入口。

运行中的本机 bridge 可用以下入口验证真实生成。脚本不会自动安装依赖，不接触 OpenAI key，只向本机 bridge 发送合成资料；使用无认证的 loopback bridge，或在部署测试工具中单独处理 bridge token。

```bash
"$OE_SEMANTICA_ENV/bin/python" integrations/semantica/live_check.py \
  --url http://127.0.0.1:8765 --mode graph_to_ontology

# This explicitly performs one real model call and may incur provider charges.
"$OE_SEMANTICA_ENV/bin/python" integrations/semantica/live_check.py \
  --url http://127.0.0.1:8765 --mode text_to_ontology \
  --provider openai --model your-configured-model --allow-paid
```

文本模式缺少 `--allow-paid` 或 `--model` 会直接拒绝运行。可用 `--output /absolute/tmp/path/result.json` 保存完整合成输入回执；默认仅输出生成的类/属性名称与真实元信息。检查包括输入回执、来源、非空类和属性、模式与本地预算；文字模式不假定特定类名，也不自动证明业务语义正确。图模式与文本模式应在独立案例中分别参与共同规则评测。

本轮验证环境可从上述 requirements 重建。若为节省下载复用了同 Python 版本、同固定提交的既有临时环境依赖，应记录该事实，并执行 `pip check` 和真实图生成测试，不能称作全新网络安装。

### 本次实测记录（2026-11-29）

在独立 Python 3.13 环境中，Semantica 0.8.0 与 OpenAI SDK 2.7.1 的真实验证已通过：

- 图模式使用仓库的合成图，经 HTTP bridge 得到 `Device`、`Repairrecord` 及 `repairsDevice`；未调用模型。
- 文本模式使用仓库的合成维护文本，通过 `OntologyEngine.from_text` 实际调用 OpenAI。provider 回传的 `actual_model` 为 `gpt-6.2-sol`，usage 为 297 输入 + 887 输出 = 1,184 tokens，bridge 记录用时 15,776 ms。实际生成包含 `Factory`、`Device`、`MaintenanceRecord` 与 `operates`、`repairedDevice` 等属性。
- 回执记录本地截止 50,000 ms、SDK 超时 45,000 ms、SDK 重试 0。以上耗时、token 数和标签仅属于这次调用，不作为后续调用的固定预期或质量分数。

本次复用了同 Python 版本的既有临时环境依赖，并在新环境单独安装固定 OpenAI SDK；不是全量重新下载。`pip check` 通过，安装的 Semantica 源文件与固定提交的干净 checkout 逐文件 SHA-256 一致。模型调用使用进程注入凭证，未把凭证写入仓库或测试产物。

这验证了两条真实生成路径、协议及实际回执采集；不证明任意模型兼容、业务语义正确或相对其他平台的质量优势。业务规则评测与人工复核仍应分别留存。
