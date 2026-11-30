# 操作与开发手册

本文记录当前页面的使用步骤、平台接入、数据存储与开发验证。产品定位、功能层次及后续设计原则见 [项目 README](../README.md)。下文所有命令均从工作树根目录执行。

技术栈：TypeScript、React、React Router、Vite、Fastify、HeroUI、SQLite、本地文件、Adapter 插件。

## 从建模评估开始

首页默认进入 **平台功能对比**，对照自研平台、Semantica、Auto-Ontology、Palantir Foundry 和 Protégé 的功能范围与证据。**建模评估**位于 `/modeling`；侧边栏还保留 **答题评估** 和 **平台设置**。桌面可以折叠侧边栏，窄屏可从顶部菜单打开。功能矩阵不是实测排名，领导演示步骤见 [演示手册](leader-demo.md)。

点击 **新建评估**，不必先选生成、检查或对比：

1. **建模前**：先看原始表结构或实体关系图；也可以手动选择初始保存的模型。展开「目标与预期」「检查要求」补充通过标准和要核对的关系。
2. **资料**：上传原件，勾选已配置平台和本次使用的资料，点击 **开始建模**。已有本体时可跳过这一步。
3. **建模后**：左边选原件或对照版本，右边选平台结果或修订版本。点节点（或按 Tab 后回车）看详情、关系方向与出处。也可直接 **导入或粘贴本体**。检查已有结果不会调用模型；用 **检查报告 / 人工复核** 留下结论，修订后再检查。

新建时只需填写评估名称和重点检查内容，通过标准与来源说明可后补。下方的 **继续已有评估** 显示最近记录，**查看全部评估** 进入完整列表。

### 查看和比较图谱

- 桌面并排，窄屏上下排列。图内可滚动、放大缩小或「适应窗口」。节点详情的 JSON 路径定位到原件或保存产物；完整内容收在「查看原始结果／资料」。图谱选择写入当前 URL，切换、刷新和浏览器后退不重新生成或保存结果。
- 支持单表结构、Auto-Ontology 术语与字段映射、带 ID 的实体关系图，以及简单类/关系和 Semantica 类、继承、对象属性及数据属性。多定义域或值域按属性归属展示，不生成两两业务关系。名称严格区分大小写，未解析引用用虚线保留原名。
- 同一层次按精确标识比较节点、关系和模型信息（例如 `cause_status`）。不同层次只展示转换，不计算节点增减。变化不等于改进；检查规则与人工判断仍是独立证据。
- 文字与 Markdown 显示片段，不自动从文字抽取节点。TTL、其他 JSON 或超出图谱预览上限的文件可查看原文或下载（预览上限 512 KB、80 个节点、180 条连线）。附件只从当前应用读取。平台结果的默认来源来自该产物关联的原件或解析产物；历史报告的结果来自本轮快照，不拿当前资料补缺。

## 在网页上比较平台答题

1. 侧边栏选 **答题评估**，再从顶部选 **准备问题**。新建评测集只需名称。逐题添加，或下载填写「问题编号、问题、标准答案」CSV 模板后批量导入。一行有误整批不写入。标准答案可以留空，有实际回答时会标为待复核。
2. 点 **开始评测**，确认所选集和题数。勾选一个或多个本地答题平台（在「平台设置」中可添加）。对每个平台逐题录入实际答案，或下载空白答案模板，填写后导入。模板不含标准答案，不会调用外部平台。至少填写一条，其余空白计为未回答。
3. 点 **开始评测** 提交本轮输入。任务和输入快照在同一 SQLite 事务内保存；网页答案不写入 `runs/`。在「答题任务记录」点 **查看本轮结果**，也可以收藏 `/results?task_id=任务ID`。
4. 本轮显示每个平台的预期题数、完成数、待复核数和失败状态。参考得分是按全部预期题数计算的文字匹配初评，并非语义正确率。可筛选待复核、错误等结果；选择人工结论、可选填写理由后点 **保存复核**。初评和人工结论分别保留并随 CSV 导出。
5. **重新评测**另建任务，沿用本轮评测集、题目、平台配置与已提交答案；高级「已有本地产物」模式会重新读取文件。要使用最新题库或换一批实际答案，从「答题评测」新建任务。

旧任务若无快照，不用当前题干补写历史，也无法从旧的最终记录推断被覆盖的初评。路径锁定只限制修改资料位置，不冻结资料内容，仍可维护题目。

未提交的答案按评测集和平台暂存在本标签页。题库变化后，旧草稿须核对才能继续使用。API 客户端在 `GET /api/eval-sets` 时应保存所选集的 `question_fingerprint`，与该版题目一起使用。`POST /api/tasks` 带 `inputs` 时也须带这个顶层字段；收到 `409` 请重新读取并核对，不要仅替换指纹重试。旧客户端省略 `inputs` 的文件模式仍可用。

## Semantica 与跨平台持续对比

在 **资料** 勾选已配置的平台与输入，在 **建模后** 看产物、检查与复核。每个平台的产物分别保留。版本和调度在「平台版本管理」与「定期平台对比与共同资料」。

1. 在 **资料** 明确勾选输入。PDF/Word 可以只保留为证据；新上传附件不会自动勾选。
2. 点击 **开始建模** 后使用匹配当前设置的已有版本；没有匹配版本时才创建并固定连接、模型和参数。旧版本的设置和结果不会被改写。
3. **检查已有结果** 复查该卡片的已存产物，不再次调用模型。资料或要求变更时，卡片会标注旧结果为上次检查；如果已打开平台报告，复查完成就切到新一轮，仍可后退查看旧报告。要逐项对比，选择 2–8 份平台结果并指定「对照依据」。同名结果显示版次和该版固定的模型（若有），例如「Semantica · 第 2 版（模型 B）」。可在「平台版本管理」手工录入单独的平台结果。
4. 新建模会由后台调用已配置平台，按现有检查要求记录结果。平台失败独立记录，原有产物仍可查看。
5. 修改产物或新增版本后再比较。只有共同资料和检查条件一致，才标识检查改善、退步或补齐覆盖；条件变更会提示不能直接比较。
6. **按本轮固定条件重跑**保留本轮输入、规则及平台连接配置。已存结果模式也保留旧产物；调用模式重新生成。报告保留各平台的中间结果、来源、版本、耗时、错误和输入指纹。
7. 轮次结束后，在已完成版本的结果卡中点 **补充人工判断**，选择结论并写明理由，可选署名。每次提交都追加到该版本的本轮历史，随 Markdown 报告导出，不改变逐项检查或待判断计数。重跑和复查已有结果都要单独记录人工判断。

对比计划单独设置每天/每周和“比较已存结果 / 调用平台生成”，**默认关闭**。新建平台、保存连接配置或打开页面都不会自动向外发送资料。只有明确发起调用或开启调用计划后，后台评测服务才发送该轮冻结输入。规则和参考答案不传给生成服务。

### Semantica 接入

使用项目附带的 [Semantica bridge](../integrations/semantica/README.md)，直接调用官方 Python API，保存 Semantica 规范化后的本体。平台连接页选择 Semantica，填写 bridge 地址（默认 `http://127.0.0.1:8765`），选择文字或已有图。文字模式每次运行时解析服务默认模型；自定义模型名称可固定请求的模型，实际模型以生成回执为准。保存后测试连接，再返回案例创建版本。版本卡的测试使用创建时的快照。健康状态只检查依赖与配置，不调用模型。

- `graph_to_ontology`：从包含 entities / relationships 的结构化 JSON 图生成本体，无需 LLM；这是结构化图到本体的评测。
- `text_to_ontology`：从文本生成本体，需要在 bridge 中配置模型供应商及凭据；保存模式参数不等于模型已可用。

图和文字模式不能在同一轮调用。图文件支持跨文件关系；预检会定位重复实体或无效端点。没有规则时只记录生成结果，不给出质量结论。bridge 不是 Semantica Explorer：不能直接把 Explorer URL 填入本项目连接。原始 PDF/Word 可作为证据保留；当前自动调用只接受 UTF-8 文本、Markdown、JSON、CSV、TTL 等文本附件，合计最多 100000 字符，不会默默丢弃不支持的附件。

其他平台可实现同一个 `ontology-evaluation/v1` HTTP 协议，或直接导入 JSON / TTL / 文本结果。协议、回执与鉴权见 [接入说明](../integrations/semantica/README.md)。手工导入的输入指纹只记录录入时的共同资料，不代表平台实际消耗过这些资料。文字匹配和字段存在检查不等于完整的本体语义质量评分；人工判断继续单独保留。

## Auto-Ontology 单表术语与字段映射

平台设置选择 **Auto-Ontology**，填写本项目 bridge 地址（本机默认 `http://127.0.0.1:8766`）和明确的 OpenAI 模型名。OpenAI 密钥只由 bridge 进程使用；连接测试不调用模型。完整启动步骤和固定上游源码见 [Auto-Ontology 接入说明](../integrations/auto-ontology/README.md)。

1. 在 **资料** 勾选 Auto-Ontology 后，可下载示例表结构 JSON。每轮只选一份 JSON，描述一张表和 1–16 个字段；其他资料可保留为证据。
2. 点击 **开始建模**，先检查附件数量、格式和字段，预检失败不会调用模型。
3. 到 **建模后** 查看原生 `TableTermsResult`；生成报告中的「查看生成回执」保留实际模型、上游提交、调用次数和累计 tokens。
4. 已有产物通过 **检查已有结果** 复查；术语是否准确、下单日期与交付日期是否混淆，仍需人工判断。

当前连接执行 NVIDIA 官方 `extract_term` 的单表术语与字段映射，未运行完整跨表语义编译、关系推断和 SQL 查询。表结构、文本、已有图属于不同任务，不能在同一轮自动生成中混跑，也不把这些不同条件下的通过数排成平台优劣。每轮最多两次模型调用，总本地截止 50 秒，关闭自动重试；失败和占位补全会明确记录。

## 建模评估案例

没有原始资料也可评估。到 **建模后** 导入 JSON、TTL、Markdown 或 UTF-8 文本，或者粘贴本体。无效 JSON 不覆盖现有草稿。在 **建模前** 添加要求；「检查方式与阶段」可设置 JSON 路径、不含指定文字等高级选项。报告冻结当时的资料、结果和要求，区分通过、未通过及待判断。人工判断和修订均追加保存，不会覆盖旧产物或已评审的报告。

未提交的模型、检查要求和目标编辑草稿按案例暂存在本浏览器标签页；切换页签或刷新后可继续。页签写入 URL，浏览器前进/后退可回到原位置。未上传的原始文件在刷新后需重新选择。平台比较的已选版本与基线也在本标签页保留；删除版本后需要核对当前选择。

### 定期复评的范围

每个案例可以设置每天或每周复评，默认关闭，由使用者选择首个运行时间并开启。运行时间按 ISO 时间保存，页面按浏览器所在时区显示。每天/每周表示经过 24 小时/7 天。

定期任务对**最新录入的中间结果**执行已配置检查，不会自动重新运行外部建模系统。缺少材料、没有规则、需要语义判断时会明确显示待复核；检查通过与人工认可分别记录。关闭网页后，只要独立 worker 持续运行，复评仍会执行。worker 暂停期间的过期计划在恢复时补执行一次，不堆积重复批次。

启动 worker：

```bash
pnpm worker
```

页面显示 worker 心跳和下一次运行时间，便于确认定期任务是否实际在运行。部署时 `docker compose up --build` 会一起启动 web 和 worker。

## 包布局与启动边界

- `portal/`：React + HeroUI，使用 React Router 导航。Vite 开发服务器监听 **15051**，将 `/api` 代理到 Fastify（默认 **15052**）。浏览器只使用 HTTP API 和浏览器可用的共享契约（`server/src/shared`）。
- `server/`：Fastify API、SQLite、Adapter 与独立 worker。生产模式由 Fastify 在同源提供 `portal/dist`，仅对已知页面的 HTML 导航返回 SPA 入口；未知 API 和缺失静态资源返回 404。
- `pnpm dev` 同时启动 Vite 和 API；`pnpm dev:ui`（`dev:portal`）与 `pnpm dev:backend`（`dev:server`）可分别启动它们。`pnpm start` 在 15052 启动生产 API 和已构建的 portal，默认不启动 worker。API 可用 `HOST`、`PORT` 覆盖监听设置；开发时由 `pnpm dev` 启动两端即可共享 `PORT`。
- `pnpm worker` 显式启动后台评测，处理排队的建模比较和已开启的计划，不自动开启计划。`pnpm dev:all` / `pnpm start:all` 同时启动开发 / 生产网页、API 和 worker。

开始前以 `git worktree list` 和当前分支为准。开发约定见 [AGENTS.md](../AGENTS.md)。

## 快速开始

需要 Node.js 22.22+ 与 pnpm 10.33.0：

```bash
pnpm install --frozen-lockfile
export ONTOLOGY_DATA_ROOT=/absolute/path/to/your/evaluation-data
pnpm dev
```

打开 [http://localhost:15051](http://localhost:15051)。首次访问 API 会自动写入种子评测集（X200 焊接异常，10 道 CQ）与 `local-ref` 本地参考适配器。需要后台任务时，在另一终端设置**同一个** `ONTOLOGY_DATA_ROOT` 再运行 `pnpm worker`。

生产启动：`pnpm build && pnpm start`，打开 [http://localhost:15052](http://localhost:15052)。生产 API 与 worker 也须使用同一数据根。

也可手动种子：

```bash
pnpm seed
```

### Headless smoke

```bash
export PLAYWRIGHT_BROWSERS_PATH="${TMPDIR:-/tmp}/ontology-playwright"
pnpm exec playwright install chromium # Linux CI uses --with-deps
pnpm build
pnpm smoke:modeling                  # 从空案例导入、检查、人工复核、修订、再检查及历史保留
pnpm smoke:core                      # 合成题集、提交、评分、复核、重评、导出、浏览器刷新
pnpm smoke:core -- --with-regressions # 再验证种子 10/10、case（含调度）和 comparison
pnpm smoke:local                     # 只验证种子 10/10，不需要浏览器
```

这些命令启动独立的生产服务，使用操作系统分配的回环端口和新的绝对临时数据根，正常退出时清理。`smoke:modeling` 从空案例经网页完成导入、失败检查、人工判断、修订和复查；`smoke:core` 在无窗口的 Chromium 中验证答题结果链接、复核刷新和浏览器历史；可用 `SMOKE_CHROME_PATH` 指定已安装的 Chrome / Chromium。默认 smoke 不调用真实生成服务，也不代表完整的跨浏览器或辅助技术验收。

## 页面

| 路径 | 作用 |
|------|------|
| `/`、`/platform-comparison` | 五个平台的功能矩阵、来源证据、筛选与报告导出 |
| `/modeling` | 新建评估或继续最近评估；按建模前、资料、建模后推进 |
| `/cases` | 建模问题案例、原始资料与过程证据、检查规则、定期复评与解释报告 |
| `/eval-sets` | 新建评测集、增删改题、导入问题与标准答案、管理资料路径 |
| `/platforms` | 平台 / 适配器配置（密钥只存环境变量名） |
| `/tasks?eval_set_id=…` | 提交各平台答案，启动评测，查看任务记录 |
| `/results?task_id=…` | 本轮汇总、答案对照、筛选、人工复核、CSV 导出与重评 |

## 本地参考适配器

网页提交答案模式无需任何本地构建文件。种子 10 题演示：选择 X200 评测集和本地参考平台，在「高级：答案来源」选择「从已有本地产物读取」。仅在这一模式下 `local-manual` 读取：

```text
runs/<platform_id>/<build_version>/ontology.ttl   # 必需
runs/<platform_id>/<build_version>/answers.csv    # 可选，列：cq_id,answer
```

种子数据已放在 `runs/local-ref/x200-weld-20260816/`。

## 数据落盘

| 路径 | 内容 |
|------|------|
| `data/ontology-evaluation.sqlite` | 元数据与结果 |
| `docs/corpus/` | 资料目录（可锁定路径） |
| `runs/` | 各平台构建产物与答题 CSV |

以上可变目录位于工作区根并已 gitignore。

案例附件保存在 `data/case-files/`，案例记录及不可变评测快照保存在同一个 SQLite 数据库的新表中。升级只追加表，保留原有评测集、任务和结果。初始化种子不会覆盖已有文档和答案。

可设置 `ONTOLOGY_DATA_ROOT=/absolute/path`，将以上所有可变目录放在指定目录下。默认沿用工作区根（从根、`portal/`、`server/` 启动均相同），兼容已有数据。备份 SQLite 时应使用 SQLite backup API，或在停止所有读写进程后一起备份数据库和附件。

## 验证

```bash
pnpm typecheck
pnpm lint
pnpm build
pnpm test:unit
```

`pnpm smoke:local` 会创建独立临时数据目录，不再清空项目中的 `data/`、`runs/` 或 `docs/corpus/`。已有服务上的 smoke 会创建演示任务，只应对隔离测试服务运行。

案例集成检查只针对独立测试数据执行，例如：

```bash
CASE_TEST_ROOT=$(mktemp -d)
ONTOLOGY_DATA_ROOT="$CASE_TEST_ROOT" PORT=3011 pnpm start # after pnpm build
# 另一终端，把下面路径换成上一步 CASE_TEST_ROOT 的值
ONTOLOGY_DATA_ROOT=/absolute/path/to/test-root BASE_URL=http://127.0.0.1:3011 \
  CASE_SMOKE_ALLOW_WRITE=1 CASE_SMOKE_SCHEDULER=1 pnpm test:cases
```

它验证材料上传、阶段结果、失败后改进、历史快照、人工复核、报告导出及定时计划。`test:unit` 在临时目录验证自动规则、案例隔离、快照冻结、计划幂等及种子文件保护。

跨平台验收也须使用同一个隔离服务和数据目录：

```bash
ONTOLOGY_DATA_ROOT=/absolute/path/to/test-root BASE_URL=http://127.0.0.1:3011 \
  COMPARISON_SMOKE_ALLOW_WRITE=1 SEMANTICA_BRIDGE_URL=http://127.0.0.1:8765 \
  pnpm test:comparisons
```

此脚本创建合成维修图案例，检查多版本隔离、修改后复评、历史快照、固定条件重跑、调度去重及故障隔离。设置 `SEMANTICA_BRIDGE_URL` 时会调用真实 Semantica 图生成模式；未设置时明确跳过实机接入部分。单元测试中的 HTTP mock 仅验证接口协议，不能替代实际平台生成测试。

### 真实 Semantica 联调（显式选择）

先按 bridge 说明启动真实服务，文本模型凭据只交给该服务。将示例端口 8765 替换为已启动 bridge 的端口。以下命令在系统临时目录新建案例和 SQLite，调用同一个 worker 业务流程；没有选择模式会输出 SKIP，显式选择后服务缺失、未就绪或生成失败均以非零退出。

```bash
SEMANTICA_BRIDGE_URL=http://127.0.0.1:8765 pnpm test:semantica --graph
SEMANTICA_BRIDGE_URL=http://127.0.0.1:8765 pnpm test:semantica --text
```

`--text` 会将合成维修文本发给 bridge，可能产生模型费用。两条命令均验证冻结来源、回执和非空候选本体。若 bridge 需要 bearer 鉴权，可指定 `SEMANTICA_BRIDGE_TOKEN_ENV`（只填环境变量名）；不要在 URL 或 JSON 中填写密钥。默认 `smoke:core` 使用白名单环境，刻意不转发真实 bridge 地址；其 PASS 不代表实机生成。

## Docker

```bash
docker compose up --build
```

打开 [http://localhost:15052](http://localhost:15052)。Compose 分别启动 web 和 worker，使用共享的数据卷。

## Runner / Adapter notes (MVP)

- **In-process jobs**: `startTaskInBackground` runs the eval loop inside the Fastify HTTP process via `setImmediate`. Long-running tasks are not handed off to a worker queue; they share the server process and can be interrupted by process restart or deploy. That is intentional for MVP simplicity.
- **Do not block the request**: task `POST /api/tasks` only inserts rows and schedules work; HTTP returns immediately with `{ id, status: "pending" }`.
- **Adapter boundary**: UI and API talk to SQLite + `createAdapter(...)` only. Concrete platform I/O lives under `server/src/adapters/` (`local-manual` today). Keep that seam when adding HTTP/LLM adapters or when splitting a future `apps/api` / worker.
- **Scoring**: normalized expected-answer comparison; manual conclusions are stored separately from the original score. No durable queue: a process restart can leave a task pending/running; it is not automatically resumed or marked complete.
- **Buffered HTTP transfers**: document uploads (up to 20 MiB plus bounded multipart overhead) and API exports/downloads are buffered, not streamed.
- **Follow-ups**: durable job queue and out-of-process adapters for heavy builds.
