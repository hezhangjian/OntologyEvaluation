import { createHash, randomUUID } from "node:crypto";
import { readComparisonDocuments, validateGenerationMode } from "./comparison-input";
import { generationMode, supportsComparisonAdapter } from "../shared/platform-catalog";
import { artifactContentError } from "../shared/artifact-validation";
import {
  CaseError, evaluateCaseSnapshot, getArtifacts, getCaseById, getCaseDb,
  getDocuments, getRules, getWorkerStatus, objectInput,
} from "./cases";
import { CASE_STAGES, VERDICT_LABELS, type CaseStage, type CaseRule } from "../shared/case-types";
import type {
  ComparisonArtifact, ComparisonDetail, ComparisonMember,
  ComparisonRun, ComparisonSchedule, ComparisonVariant, PlatformConfig,
} from "../shared/comparison-types";

const initialized = new WeakSet<object>();
const STAGES = CASE_STAGES.map((stage) => stage.value);
const MODES = ["stored", "live"] as const;
const DAY_MS = 86_400_000;

export function getComparisonDb() {
  const db = getCaseDb();
  if (!initialized.has(db)) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS comparison_variants (
        id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES modeling_cases(id),
        data_json TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS comparison_artifacts (
        id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES modeling_cases(id),
        variant_id TEXT NOT NULL REFERENCES comparison_variants(id), stage TEXT NOT NULL,
        data_json TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS comparison_runs (
        id TEXT PRIMARY KEY, case_id TEXT NOT NULL REFERENCES modeling_cases(id),
        status TEXT NOT NULL, scheduled_for TEXT, data_json TEXT NOT NULL,
        lease_token TEXT, lease_expires_at TEXT, created_at TEXT NOT NULL,
        UNIQUE(case_id, scheduled_for)
      );
      CREATE TABLE IF NOT EXISTS comparison_inputs (
        case_id TEXT PRIMARY KEY REFERENCES modeling_cases(id), document_ids_json TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS comparison_schedules (
        case_id TEXT PRIMARY KEY REFERENCES modeling_cases(id), enabled INTEGER NOT NULL DEFAULT 0,
        next_run_at TEXT, data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS comparison_variants_case ON comparison_variants(case_id);
      CREATE INDEX IF NOT EXISTS comparison_artifacts_variant ON comparison_artifacts(case_id,variant_id);
      CREATE INDEX IF NOT EXISTS comparison_runs_case ON comparison_runs(case_id,created_at);
      CREATE INDEX IF NOT EXISTS comparison_runs_queue ON comparison_runs(status,created_at);
      CREATE INDEX IF NOT EXISTS comparison_schedules_due ON comparison_schedules(enabled,next_run_at);
    `);
    initialized.add(db);
  }
  return db;
}

function text(body: Record<string, unknown>, field: string, max = 200, required = false): string {
  const value = body[field];
  if (value === undefined || value === null) {
    if (required) throw new CaseError(`请填写 ${field}`);
    return "";
  }
  if (typeof value !== "string" || value.length > max) throw new CaseError(`${field} 必须是长度不超过 ${max} 的文本`);
  if (required && !value.trim()) throw new CaseError(`请填写 ${field}`);
  return value.trim();
}

function choice<T extends string>(value: unknown, values: readonly T[], field: string): T {
  if (typeof value !== "string" || !values.includes(value as T)) throw new CaseError(`${field} 取值无效`);
  return value as T;
}

function hash(value: unknown): string {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

/** Ignores mutable status/notes, but includes exactly the shared modeling brief and documents. */
export function comparisonInputHash(snapshot: ComparisonRun["snapshot"]): string {
  return hash({
    case: {
      title: snapshot.case.title,
      concern: snapshot.case.concern,
      expected_outcome: snapshot.case.expected_outcome,
    },
    documents: [...snapshot.documents].sort((a, b) => a.id.localeCompare(b.id)).map((doc) => ({
      id: doc.id, filename: doc.filename, sha256: doc.sha256,
    })),
  });
}

function benchmarkHash(inputHash: string, rules: CaseRule[]): string {
  return hash({
    input_hash: inputHash,
    rules: [...rules].sort((a, b) => a.id.localeCompare(b.id)).map((rule) => ({
      id: rule.id, label: rule.label, stage: rule.stage, kind: rule.kind, expected: rule.expected,
    })),
  });
}

function inputSelection(caseId: string): { ids: string[]; explicit: boolean } {
  getCaseById(caseId);
  const row = getComparisonDb().prepare("SELECT document_ids_json FROM comparison_inputs WHERE case_id=?")
    .get(caseId) as { document_ids_json: string } | undefined;
  return row ? { ids: JSON.parse(row.document_ids_json) as string[], explicit: true }
    : { ids: getDocuments(caseId).map((document) => document.id), explicit: false };
}

/** Saves a deliberate common-input selection; the original attachments remain intact. */
export function updateComparisonInputs(caseId: string, value: unknown): ComparisonDetail {
  const body = objectInput(value);
  if (Object.keys(body).some((key) => key !== "document_ids") || !Array.isArray(body.document_ids)
    || body.document_ids.length > 100 || body.document_ids.some((id) => typeof id !== "string")) {
    throw new CaseError("请选择最多 100 份共同输入资料；document_ids 必须是文件 ID 数组");
  }
  const ids = [...new Set(body.document_ids as string[])];
  getComparisonDb().transaction(() => {
    getCaseById(caseId);
    const available = new Set(getDocuments(caseId).map((document) => document.id));
    if (ids.some((id) => !available.has(id))) throw new CaseError("共同输入资料必须属于当前案例");
    getComparisonDb().prepare(`INSERT INTO comparison_inputs(case_id,document_ids_json) VALUES(?,?)
      ON CONFLICT(case_id) DO UPDATE SET document_ids_json=excluded.document_ids_json`)
      .run(caseId, JSON.stringify(ids));
  }).immediate();
  return getComparisonDetail(caseId);
}

function currentSnapshot(caseId: string): ComparisonRun["snapshot"] {
  const selected = new Set(inputSelection(caseId).ids);
  return {
    case: getCaseById(caseId),
    documents: getDocuments(caseId).filter((document) => selected.has(document.id)),
    rules: getRules(caseId).filter((rule) => rule.enabled),
  };
}

export function getComparisonInputHash(caseId: string): string {
  return comparisonInputHash(currentSnapshot(caseId));
}

const SECRET_KEY = /^(?:api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password|authorization|credentials?|bearer[_-]?token)$/i;
function requireNonSecretConfig(value: unknown): void {
  if (!value || typeof value !== "object") return;
  for (const [key, nested] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) throw new CaseError("平台参数不能包含密钥；请使用密钥环境变量名");
    requireNonSecretConfig(nested);
  }
}

export function getComparisonPlatform(id: string): PlatformConfig {
  const row = getComparisonDb().prepare("SELECT * FROM platforms WHERE id=?").get(id) as {
    id: string; platform_id: string; name: string; adapter_type: string; endpoint: string | null;
    model_name: string | null; params_json: string | null; secret_env_name: string | null;
  } | undefined;
  if (!row) throw new CaseError("平台配置不存在", 404);
  let params: Record<string, unknown> = {};
  try {
    params = row.params_json ? objectInput(JSON.parse(row.params_json)) : {};
  } catch {
    throw new CaseError("平台参数不是有效的 JSON 对象");
  }
  requireNonSecretConfig(params);
  if (row.endpoint) {
    let endpoint: URL;
    try { endpoint = new URL(row.endpoint); } catch { throw new CaseError("平台服务地址无效"); }
    if (endpoint.username || endpoint.password || [...endpoint.searchParams.keys()].some((key) => SECRET_KEY.test(key))) {
      throw new CaseError("平台地址不能包含密钥，请使用密钥环境变量名");
    }
  }
  return {
    id: row.id, platform_id: row.platform_id, name: row.name,
    adapter_type: row.adapter_type, endpoint: row.endpoint, model_name: row.model_name,
    params, secret_env_name: row.secret_env_name,
  };
}

export function getComparisonVariants(caseId: string): ComparisonVariant[] {
  getCaseById(caseId);
  return (getComparisonDb().prepare("SELECT data_json FROM comparison_variants WHERE case_id=? ORDER BY rowid").all(caseId) as Array<{data_json: string}>)
    .map((row) => JSON.parse(row.data_json) as ComparisonVariant);
}

export function getComparisonVariant(caseId: string, variantId: string): ComparisonVariant {
  const row = getComparisonDb().prepare("SELECT data_json FROM comparison_variants WHERE id=? AND case_id=?").get(variantId, caseId) as {data_json: string} | undefined;
  if (!row) throw new CaseError("该案例中不存在指定的平台版本", 404);
  return JSON.parse(row.data_json) as ComparisonVariant;
}

function latestArtifacts(artifacts: ComparisonArtifact[]): ComparisonArtifact[] {
  const latest = new Map<CaseStage, ComparisonArtifact>();
  for (const artifact of artifacts) if (!latest.has(artifact.stage)) latest.set(artifact.stage, artifact);
  return CASE_STAGES.flatMap(({value}) => latest.has(value) ? [latest.get(value)!] : []);
}

export function getComparisonArtifacts(caseId: string, variantId?: string): ComparisonArtifact[] {
  const db = getComparisonDb();
  const rows = (variantId
    ? db.prepare("SELECT data_json FROM comparison_artifacts WHERE case_id=? AND variant_id=? ORDER BY rowid DESC").all(caseId, variantId)
    : db.prepare("SELECT data_json FROM comparison_artifacts WHERE case_id=? ORDER BY rowid DESC").all(caseId)) as Array<{data_json: string}>;
  return rows.map((row) => JSON.parse(row.data_json) as ComparisonArtifact);
}

function validateArtifact(caseId: string, variantId: string, value: unknown, documentIds: Set<string>, inputHash: string, origin: ComparisonArtifact["origin"]): ComparisonArtifact {
  const body = objectInput(value);
  const stage = choice(body.stage, STAGES, "建模阶段");
  const format = choice(body.format ?? "text", ["text", "json", "markdown", "ttl"] as const, "结果格式");
  const title = text(body, "title", 200, true);
  if (typeof body.content !== "string" || !body.content.trim() || body.content.length > 250_000) {
    throw new CaseError("中间结果须为非空文本，最多 250000 个字符");
  }
  const contentError = artifactContentError(format, body.content);
  if (contentError) throw new CaseError(contentError);
  const refs = body.source_document_ids ?? [];
  if (!Array.isArray(refs) || refs.length > 50 || refs.some((id) => typeof id !== "string" || !documentIds.has(id))) {
    throw new CaseError("资料引用必须来自当前案例、本轮冻结的原始资料");
  }
  return {
    id: randomUUID(), case_id: caseId, variant_id: variantId, stage, title, format,
    content: body.content, explanation: text(body, "explanation", 30_000),
    source_document_ids: [...new Set(refs as string[])], source_location: text(body, "source_location", 2000),
    created_at: new Date().toISOString(), input_hash: inputHash, origin,
  };
}

function insertArtifact(artifact: ComparisonArtifact): void {
  getComparisonDb().prepare(`INSERT INTO comparison_artifacts
    (id,case_id,variant_id,stage,data_json,created_at) VALUES (?,?,?,?,?,?)`).run(
    artifact.id, artifact.case_id, artifact.variant_id, artifact.stage, JSON.stringify(artifact), artifact.created_at,
  );
}

export function createComparisonVariant(caseId: string, value: unknown): ComparisonVariant {
  const body = objectInput(value);
  const db = getComparisonDb();
  return db.transaction(() => {
    getCaseById(caseId);
    const platformId = text(body, "platform_id", 100) || null;
    const platform = platformId ? getComparisonPlatform(platformId) : null;
    const variant: ComparisonVariant = {
      id: randomUUID(), case_id: caseId, name: text(body, "name", 200, true),
      platform_id: platformId, platform_snapshot: platform ? structuredClone(platform) : null, platform_label: text(body, "platform_label", 200) || platform?.name || "手动导入",
      version: text(body, "version", 200, true), notes: text(body, "notes", 20_000),
      created_at: new Date().toISOString(),
    };
    if (body.copy_case_artifacts !== undefined && typeof body.copy_case_artifacts !== "boolean") {
      throw new CaseError("copy_case_artifacts 必须是布尔值");
    }
    db.prepare("INSERT INTO comparison_variants (id,case_id,data_json,created_at) VALUES (?,?,?,?)")
      .run(variant.id, caseId, JSON.stringify(variant), variant.created_at);
    if (body.copy_case_artifacts) {
      const snapshot = currentSnapshot(caseId);
      const inputHash = comparisonInputHash(snapshot);
      const documentIds = new Set(snapshot.documents.map((doc) => doc.id));
      const stages = new Set<CaseStage>();
      for (const existing of getArtifacts(caseId)) {
        if (stages.has(existing.stage)) continue;
        stages.add(existing.stage);
        insertArtifact(validateArtifact(caseId, variant.id, existing, documentIds, inputHash, "manual"));
      }
    }
    return variant;
  }).immediate();
}

export function addComparisonArtifact(caseId: string, variantId: string, value: unknown): ComparisonArtifact {
  return getComparisonDb().transaction(() => {
    getComparisonVariant(caseId, variantId);
    const snapshot = currentSnapshot(caseId);
    const artifact = validateArtifact(caseId, variantId, value,
      new Set(snapshot.documents.map((doc) => doc.id)), comparisonInputHash(snapshot), "manual");
    insertArtifact(artifact);
    return artifact;
  }).immediate();
}

/** Used only with outputs of the claimed run, after its lease is checked by the worker. */
export function makeLiveComparisonArtifacts(run: ComparisonRun, variantId: string, values: unknown[]): ComparisonArtifact[] {
  if (!values.length || values.length > 30) throw new CaseError("平台须返回 1 至 30 条中间结果");
  const documentIds = new Set(run.snapshot.documents.map((doc) => doc.id));
  return values.map((value) => validateArtifact(run.case_id, variantId, value, documentIds, run.input_hash, "live"));
}

export function evaluateComparisonMember(run: Pick<ComparisonRun, "snapshot" | "input_hash">, member: ComparisonMember): ComparisonMember {
  const artifacts = latestArtifacts([...member.artifacts].reverse());
  const evaluated = evaluateCaseSnapshot({...run.snapshot, artifacts});
  return {
    ...member, artifacts, execution_status: "completed", error: null,
    input_matches: artifacts.length > 0 && artifacts.every((artifact) => artifact.input_hash === run.input_hash),
    ...evaluated,
  };
}

function selectedVariants(caseId: string, input: unknown, baseline: unknown, single = false): ComparisonVariant[] {
  if (!Array.isArray(input) || input.length < (single ? 1 : 2) || input.length > 8 || input.some((id) => typeof id !== "string")) {
    throw new CaseError(`请选择 ${single ? 1 : 2} 至 8 个平台版本`);
  }
  if (new Set(input).size !== input.length) throw new CaseError("平台版本不能重复");
  if (input.length > 1 && (typeof baseline !== "string" || !input.includes(baseline))) throw new CaseError("基线必须是本轮选中的平台版本");
  return input.map((id) => getComparisonVariant(caseId, id));
}

function versionPlatform(variant: ComparisonVariant): PlatformConfig | null {
  if (!variant.platform_id) return null;
  if (variant.platform_snapshot === undefined) {
    throw new CaseError(`“${variant.name}”是未保存生成配置的旧版本。请按当前配置新建平台版本；旧版仍可比较已存结果或按已有轮次的固定条件重跑。`, 409);
  }
  return structuredClone(variant.platform_snapshot);
}

function assertLivePlatforms(members: Array<Pick<ComparisonMember, "variant" | "platform">>): void {
  let callable = 0;
  for (const member of members) {
    if (!member.platform || !supportsComparisonAdapter(member.platform.adapter_type)) continue;
    if (!member.platform.endpoint) throw new CaseError(`${member.variant.name} 的桥接服务尚未填写地址`);
    callable++;
  }
  if (!callable) throw new CaseError("至少选择一个已配置地址的建模桥接服务；手工平台可作为冻结的对比基线");
}

function decodeRun(row: {data_json: string}): ComparisonRun {
  return JSON.parse(row.data_json) as ComparisonRun;
}

export function getComparisonRun(caseId: string, runId: string): ComparisonRun {
  const row = getComparisonDb().prepare("SELECT data_json FROM comparison_runs WHERE id=? AND case_id=?").get(runId, caseId) as {data_json: string} | undefined;
  if (!row) throw new CaseError("对比轮次不存在", 404);
  return decodeRun(row);
}

export function getComparisonRuns(caseId: string): ComparisonRun[] {
  return (getComparisonDb().prepare("SELECT data_json FROM comparison_runs WHERE case_id=? ORDER BY rowid DESC").all(caseId) as Array<{data_json: string}>).map(decodeRun);
}

export function appendComparisonReview(caseId: string, runId: string, value: unknown): ComparisonRun {
  const body = objectInput(value);
  const variantId = text(body, "variant_id", 100, true);
  const verdict = choice(body.verdict, ["accepted", "needs_work", "inconclusive"] as const, "人工判断");
  const explanation = text(body, "explanation", 20_000, true);
  const reviewer = text(body, "reviewer", 200);
  const db = getComparisonDb();
  return db.transaction(() => {
    const run = getComparisonRun(caseId, runId);
    const member = run.members.find(item => item.variant.id === variantId);
    if (!member) throw new CaseError("本轮没有这个平台版本", 404);
    if (!run.finished_at || run.status === "queued" || run.status === "running" || member.execution_status !== "completed") {
      throw new CaseError("只能对已结束轮次中执行完成的平台版本补充人工判断", 409);
    }
    (member.reviews ??= []).push({id: randomUUID(), verdict, explanation, reviewer, created_at: new Date().toISOString()});
    db.prepare("UPDATE comparison_runs SET data_json=? WHERE id=? AND case_id=?").run(JSON.stringify(run), runId, caseId);
    return run;
  }).immediate();
}

/**
 * A connection's current model is not evidence of how an existing artifact was
 * generated. Attribute a stored bundle only when every artifact is traceable to
 * the same successful execution. Mixed/manual bundles retain their per-artifact
 * origin, but cannot claim one generation configuration or execution metadata.
 */
function storedArtifactSource(caseId: string, variantId: string, artifacts: ComparisonArtifact[]): Pick<ComparisonMember, "platform" | "metadata"> {
  if (!artifacts.length || artifacts.some((artifact) => artifact.origin !== "live")) return {platform: null};
  const artifactIds = new Set(artifacts.map((artifact) => artifact.id));
  for (const run of getComparisonRuns(caseId)) {
    const source = run.members.find((member) => member.variant.id === variantId
      && member.provenance === "live" && member.execution_status === "completed"
      && member.artifacts.length === artifacts.length
      && member.artifacts.every((artifact) => artifactIds.has(artifact.id)));
    if (source) return {
      platform: structuredClone(source.platform),
      ...(source.metadata ? {metadata: structuredClone(source.metadata)} : {}),
    };
  }
  return {platform: null};
}

export function createComparisonRun(caseId: string, value: unknown, options: {trigger?: "manual" | "scheduled"; scheduledFor?: string; now?: Date} = {}): ComparisonRun {
  const body = objectInput(value);
  const db = getComparisonDb();
  return db.transaction(() => {
    getCaseById(caseId);
    const trigger = options.trigger ?? "manual";
    if (trigger === "scheduled" && (!options.scheduledFor || !Number.isFinite(Date.parse(options.scheduledFor)))) {
      throw new CaseError("定期比较必须指定有效的计划时间");
    }
    if (options.scheduledFor) {
      const existing = db.prepare("SELECT data_json FROM comparison_runs WHERE case_id=? AND scheduled_for=?").get(caseId, options.scheduledFor) as {data_json: string} | undefined;
      if (existing) return decodeRun(existing);
    }
    const repeatId = text(body, "repeat_run_id", 100);
    const previous = repeatId ? getComparisonRun(caseId, repeatId) : null;
    const snapshot = previous ? structuredClone(previous.snapshot) : currentSnapshot(caseId);
    const mode = previous?.mode ?? choice(body.mode ?? "stored", MODES, "执行方式");
    const inputHash = previous?.input_hash ?? comparisonInputHash(snapshot);
    const variants = previous ? previous.members.map((member) => member.variant)
      : selectedVariants(caseId, body.variant_ids, body.baseline_variant_id, true);
    const baseline = variants.length === 1 ? null : previous?.baseline_variant_id ?? body.baseline_variant_id as string;
    const now = (options.now ?? new Date()).toISOString();
    let members: ComparisonMember[] = variants.map((variant, index) => {
      const prior = previous?.members[index];
      const configuredPlatform = prior ? structuredClone(prior.platform)
        : mode === "live" ? versionPlatform(variant) : null;
      // An exact repeat preserves which members actually called a platform.
      // A reused bundle may carry its historical bridge configuration without
      // turning that frozen baseline into a new remote request.
      const executesLive = mode === "live" && (prior ? prior.provenance === "live"
        : !!configuredPlatform && supportsComparisonAdapter(configuredPlatform.adapter_type));
      const artifacts = executesLive ? [] : prior ? structuredClone(prior.artifacts) : latestArtifacts(getComparisonArtifacts(caseId, variant.id));
      const source = executesLive ? {platform: configuredPlatform}
        : storedArtifactSource(caseId, variant.id, artifacts);
      return {
        variant: structuredClone(variant), ...source, artifacts,
        execution_status: "pending", error: null, elapsed_ms: null,
        provenance: executesLive ? "live" : "manual",
        input_matches: false, summary: {pass: 0, fail: 0, pending: snapshot.rules.length, total: snapshot.rules.length}, results: [],
      };
    });
    if (mode === "live") {
      assertLivePlatforms(members.filter((member) => member.provenance === "live"));
      if (!snapshot.documents.length) throw new CaseError("尚未选择共同文本输入。请先上传文本资料，并在共同输入中选择至少一份后再生成。");
      if (members.some(m => generationMode(m.platform))) validateGenerationMode(members.map(m => m.platform), readComparisonDocuments({case_id: caseId, snapshot}));
      members = members.map((member) => member.provenance === "manual"
        ? evaluateComparisonMember({snapshot, input_hash: inputHash}, member) : member);
    } else {
      members = members.map((member) => evaluateComparisonMember({snapshot, input_hash: inputHash}, member));
    }
    const last = db.prepare("SELECT id FROM comparison_runs WHERE case_id=? ORDER BY rowid DESC LIMIT 1").get(caseId) as {id: string} | undefined;
    const run: ComparisonRun = {
      id: randomUUID(), case_id: caseId, baseline_variant_id: baseline, mode, trigger,
      status: mode === "live" ? "queued" : "completed", created_at: now,
      started_at: mode === "live" ? null : now, finished_at: mode === "live" ? null : now,
      benchmark_hash: previous?.benchmark_hash ?? benchmarkHash(inputHash, snapshot.rules), input_hash: inputHash,
      previous_run_id: previous?.id ?? last?.id ?? null, snapshot, members, error: null,
    };
    db.prepare(`INSERT INTO comparison_runs (id,case_id,status,scheduled_for,data_json,created_at)
      VALUES (?,?,?,?,?,?)`).run(run.id, caseId, run.status, options.scheduledFor ?? null, JSON.stringify(run), now);
    return run;
  }).immediate();
}

export function getComparisonSchedule(caseId: string): ComparisonSchedule {
  getCaseById(caseId);
  const row = getComparisonDb().prepare("SELECT data_json FROM comparison_schedules WHERE case_id=?").get(caseId) as {data_json: string} | undefined;
  return row ? JSON.parse(row.data_json) as ComparisonSchedule : {
    case_id: caseId, enabled: false, cadence: "weekly", mode: "stored", variant_ids: [],
    baseline_variant_id: null, next_run_at: null, last_run_at: null, last_error: null,
  };
}

function saveSchedule(schedule: ComparisonSchedule): void {
  getComparisonDb().prepare(`INSERT INTO comparison_schedules (case_id,enabled,next_run_at,data_json) VALUES (?,?,?,?)
    ON CONFLICT(case_id) DO UPDATE SET enabled=excluded.enabled,next_run_at=excluded.next_run_at,data_json=excluded.data_json`)
    .run(schedule.case_id, Number(schedule.enabled), schedule.next_run_at, JSON.stringify(schedule));
}

export function updateComparisonSchedule(caseId: string, value: unknown, now = new Date()): ComparisonSchedule {
  const body = objectInput(value);
  if (!Object.keys(body).length || Object.keys(body).some((key) => !["enabled", "cadence", "mode", "variant_ids", "baseline_variant_id", "next_run_at"].includes(key))) {
    throw new CaseError("对比计划包含未知字段或为空");
  }
  return getComparisonDb().transaction(() => {
    const prior = getComparisonSchedule(caseId);
    if (body.enabled !== undefined && typeof body.enabled !== "boolean") throw new CaseError("enabled 必须是布尔值");
    const enabled = typeof body.enabled === "boolean" ? body.enabled : prior.enabled;
    const cadence = choice(body.cadence ?? prior.cadence, ["daily", "weekly"] as const, "频率");
    const mode = choice(body.mode ?? prior.mode, MODES, "执行方式");
    const variantIds = body.variant_ids ?? prior.variant_ids;
    const baseline = body.baseline_variant_id ?? prior.baseline_variant_id;
    let variants: ComparisonVariant[] = [];
    if (enabled || body.variant_ids !== undefined || body.baseline_variant_id !== undefined) {
      // A disabled empty setup is allowed; it must still validate provided non-empty selections.
      if (enabled || !Array.isArray(variantIds) || variantIds.length > 0 || baseline) variants = selectedVariants(caseId, variantIds, baseline);
    }
    if (enabled && mode === "live") {
      assertLivePlatforms(variants.map((variant) => ({variant, platform: versionPlatform(variant)})));
      if (!currentSnapshot(caseId).documents.length) throw new CaseError("尚未选择共同文本输入，不能开启自动生成计划");
      validateGenerationMode(variants.map(versionPlatform), readComparisonDocuments({case_id: caseId, snapshot: currentSnapshot(caseId)}));
    }
    let next: string | null = null;
    if (enabled) {
      if (body.next_run_at !== undefined) {
        if (typeof body.next_run_at !== "string" || !/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/i.test(body.next_run_at)) throw new CaseError("下次运行时间必须包含时区");
        const time = Date.parse(body.next_run_at);
        if (!Number.isFinite(time) || time <= now.getTime()) throw new CaseError("下次运行时间必须晚于当前时间");
        next = new Date(time).toISOString();
      } else if (prior.enabled && prior.cadence === cadence && prior.next_run_at) next = prior.next_run_at;
      else next = new Date(now.getTime() + (cadence === "daily" ? DAY_MS : 7 * DAY_MS)).toISOString();
    }
    const schedule: ComparisonSchedule = {
      ...prior, enabled, cadence, mode, variant_ids: variantIds as string[],
      baseline_variant_id: baseline as string | null, next_run_at: next, last_error: null,
    };
    saveSchedule(schedule);
    return schedule;
  }).immediate();
}

/** Atomic enqueue plus schedule advancement; an outage produces only one catch-up. */
export function runDueComparisonSchedules(now = new Date()): {created: number; errors: Array<{case_id: string; message: string}>} {
  const db = getComparisonDb();
  const due = db.prepare("SELECT case_id FROM comparison_schedules WHERE enabled=1 AND next_run_at<=? ORDER BY next_run_at")
    .all(now.toISOString()) as Array<{case_id: string}>;
  const result = {created: 0, errors: [] as Array<{case_id: string; message: string}>};
  for (const {case_id: caseId} of due) {
    try {
      const created = db.transaction(() => {
        const schedule = getComparisonSchedule(caseId);
        if (!schedule.enabled || !schedule.next_run_at || schedule.next_run_at > now.toISOString()) return false;
        const existed = db.prepare("SELECT id FROM comparison_runs WHERE case_id=? AND scheduled_for=?").get(caseId, schedule.next_run_at);
        createComparisonRun(caseId, schedule, {trigger: "scheduled", scheduledFor: schedule.next_run_at, now});
        saveSchedule({...schedule, last_run_at: now.toISOString(), next_run_at: new Date(now.getTime() + (schedule.cadence === "daily" ? DAY_MS : 7 * DAY_MS)).toISOString(), last_error: null});
        return !existed;
      }).immediate();
      if (created) result.created++;
    } catch (error) {
      const message = error instanceof Error ? error.message : "创建定期对比失败";
      result.errors.push({case_id: caseId, message});
      db.transaction(() => saveSchedule({...getComparisonSchedule(caseId), last_error: message.slice(0, 2000)})).immediate();
    }
  }
  return result;
}

export function getComparisonDetail(caseId: string): ComparisonDetail {
  const selection = inputSelection(caseId);
  return {
    variants: getComparisonVariants(caseId), artifacts: getComparisonArtifacts(caseId),
    runs: getComparisonRuns(caseId), schedule: getComparisonSchedule(caseId),
    worker: getWorkerStatus(), input_hash: getComparisonInputHash(caseId),
    input_document_ids: selection.ids, input_selection_explicit: selection.explicit,
  };
}

export function preflightGeneration(caseId: string, value: unknown) {
  const ids = objectInput(value).variant_ids;
  const versions = selectedVariants(caseId, ids, Array.isArray(ids) ? ids[0] : null, true);
  const members = versions.map(variant => ({variant, platform: versionPlatform(variant)}));
  assertLivePlatforms(members);
  const snapshot = currentSnapshot(caseId);
  validateGenerationMode(members.map(m => m.platform), readComparisonDocuments({case_id: caseId, snapshot}));
  return { input_hash: comparisonInputHash(snapshot) };
}

/** Compare only frozen, equivalent benchmarks and never infer a win from missing data. */
export function comparisonChange(current: ComparisonRun, previous: ComparisonRun, variantId: string): {comparable: boolean; improvements: number; regressions: number; coverage_filled: number} {
  const a = current.members.find((member) => member.variant.id === variantId);
  const b = previous.members.find((member) => member.variant.id === variantId);
  const comparable = current.benchmark_hash === previous.benchmark_hash && !!a && !!b
    && a.input_matches && b.input_matches && a.execution_status === "completed" && b.execution_status === "completed";
  const result = {comparable, improvements: 0, regressions: 0, coverage_filled: 0};
  if (!comparable || !a || !b) return result;
  for (const check of a.results) {
    const prior = b.results.find((item) => item.rule_id === check.rule_id);
    if (prior?.status === "fail" && check.status === "pass") result.improvements++;
    if (prior?.status === "pass" && check.status === "fail") result.regressions++;
    if (prior?.status === "pending" && check.status === "pass") result.coverage_filled++;
  }
  return result;
}

function block(content: string): string {
  const fence = "`".repeat(Math.max(3, ...(content.match(/`+/g) ?? []).map((part) => part.length + 1)));
  return `${fence}\n${content}\n${fence}`;
}
function plain(content: string): string { return content.replaceAll("<", "&lt;").replaceAll(">", "&gt;"); }

export function renderComparisonReport(run: ComparisonRun): string {
  const lines = [
    `# ${run.members.length === 1 ? run.mode === "live" ? "生成与检查" : "结果检查" : "平台建模对比"}：${plain(run.snapshot.case.title)}`, "",
    `轮次：${run.id}；状态：${run.status}；时间：${run.created_at}`,
    `共同基准：${run.benchmark_hash}`, `共同输入：${run.input_hash}`,
    `执行方式：${run.mode === "live" ? "调用平台生成" : "复评已保存结果"}`, "",
    "## 共同问题", plain(run.snapshot.case.concern), "",
    "## 共同资料", ...run.snapshot.documents.map((doc) => `- ${plain(doc.filename)} · SHA-256 ${doc.sha256}`), "",
    "检查规则只说明配置条件是否满足，不自动证明语义正确。手动结果的输入指纹仅记录录入上下文，不证明外部平台实际消费了这些资料。",
  ];
  const cell = (value: string) => plain(value).replaceAll("|", "\\|").replace(/[\r\n]+/g, " ");
  const statusLabels = {pass: "通过", fail: "未通过", pending: "待判断"};
  lines.push("", run.members.length === 1 ? "## 逐项规则检查" : "## 同一条件下的逐项对比", "",
    `| 检查项 | ${run.members.map((member) => cell(`${member.variant.name} · ${member.variant.version}${member.variant.id === run.baseline_variant_id ? "（基线）" : ""}`)).join(" | ")} |`,
    `| --- | ${run.members.map(() => "---").join(" | ")} |`);
  for (const rule of run.snapshot.rules) {
    const values = run.members.map((member) => {
      if (member.execution_status === "failed") return "执行失败";
      if (member.execution_status !== "completed") return "尚未完成";
      const result = member.results.find((item) => item.rule_id === rule.id);
      return `${result ? statusLabels[result.status] : "待判断"}${member.input_matches ? "" : "（输入不一致或缺失）"}`;
    });
    lines.push(`| ${cell(rule.label)} | ${values.join(" | ")} |`);
  }
  if (!run.snapshot.rules.length) lines.push("", "本轮未配置检查规则，暂无自动质量结论。");
  for (const member of run.members) {
    lines.push("", `## ${plain(member.variant.name)} · ${plain(member.variant.version)}${member.variant.id === run.baseline_variant_id ? "（基线）" : ""}`,
      `平台：${plain(member.variant.platform_label)}；本轮方式：${member.provenance === "live" ? "调用平台生成" : "使用已存结果"}`,
      `执行状态：${member.execution_status}；耗时：${member.elapsed_ms === null ? "未测量" : `${member.elapsed_ms} ms`}`,
      `输入一致性：${member.input_matches ? "录入或执行输入指纹与本轮一致" : "结果缺失或输入指纹不一致，不能直接比较改善"}`,
      `通过 ${member.summary.pass}；未通过 ${member.summary.fail}；待判断 ${member.summary.pending}`);
    if (member.error) lines.push(`错误：${plain(member.error)}`);
    if (member.platform) lines.push(`${member.provenance === "live" ? "执行配置" : "产物来源配置"}：适配器 ${plain(member.platform.adapter_type)}；模型 ${plain(member.platform.model_name ?? "未指定")}`);
    else if (member.provenance !== "live") lines.push("产物来源配置未记录或混合，不能确认统一的生成模型。");
    if (member.metadata) lines.push(member.provenance === "live" ? "执行元数据：" : "产物来源执行元数据：", block(JSON.stringify(member.metadata, null, 2)));
    for (const check of member.results) lines.push(`- ${plain(check.label)}：${check.status}。${plain(check.message)}`);
    lines.push("", "### 人工判断记录", "");
    if (!member.reviews?.length) lines.push("尚无人工判断。");
    for (const review of member.reviews ?? []) {
      lines.push(`- ${VERDICT_LABELS[review.verdict]} · ${plain(review.reviewer || "未署名")} · ${review.created_at}`, "", block(review.explanation), "");
    }
    for (const artifact of member.artifacts) lines.push("", `### ${artifact.stage} · ${plain(artifact.title)}`, `产物来源：${artifact.origin === "live" ? "平台生成" : "手工导入"}`, block(artifact.content),
      `解释：${plain(artifact.explanation)}`, `出处：${plain(artifact.source_location)}；资料 ID：${artifact.source_document_ids.join(", ")}`);
  }
  lines.push("", "## 本轮共同规则", ...run.snapshot.rules.map((rule) => `- ${plain(rule.label)} · ${rule.stage} · ${rule.kind}\n${block(rule.expected)}`), "");
  return lines.join("\n");
}

export function persistLiveMember(run: ComparisonRun, leaseToken: string, memberIndex: number, member: ComparisonMember): boolean {
  const db = getComparisonDb();
  return db.transaction(() => {
    const row = db.prepare("SELECT data_json FROM comparison_runs WHERE id=? AND status='running' AND lease_token=? AND lease_expires_at>?")
      .get(run.id, leaseToken, new Date().toISOString()) as {data_json: string} | undefined;
    if (!row) return false;
    const current = decodeRun(row);
    current.members[memberIndex] = member;
    db.prepare("UPDATE comparison_runs SET data_json=? WHERE id=? AND lease_token=?").run(JSON.stringify(current), run.id, leaseToken);
    if (member.execution_status === "completed") for (const artifact of member.artifacts) insertArtifact(artifact);
    return true;
  }).immediate();
}
