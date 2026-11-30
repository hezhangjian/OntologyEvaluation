import { CASE_STAGES, type ArtifactFormat, type CaseStage, type ModelingCase } from "../shared/case-types";
import type { PlatformConfig } from "../shared/comparison-types";
import { expectedFramework, generationMode, supportsComparisonAdapter } from "../shared/platform-catalog";
import { artifactContentError } from "../shared/artifact-validation";

export const COMPARISON_PROTOCOL = "ontology-evaluation/v1";
const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

export interface ComparisonAdapterInput {
  request_id: string;
  case: ModelingCase;
  documents: Array<{ id: string; filename: string; sha256: string; text: string }>;
  input_hash: string;
}

export interface ComparisonAdapterArtifact {
  stage: CaseStage;
  title: string;
  format: ArtifactFormat;
  content: string;
  explanation: string;
  source_document_ids: string[];
  source_location: string;
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function endpoint(platform: PlatformConfig, suffix: string): URL {
  if (!supportsComparisonAdapter(platform.adapter_type)) throw new Error("该平台适配器不支持自动建模对比，请导入已有产物。");
  if (!platform.endpoint) throw new Error("请先配置平台服务地址。");
  let url: URL;
  try { url = new URL(platform.endpoint); } catch { throw new Error("平台服务地址不是有效 URL。"); }
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error("平台地址须为 HTTP(S) 地址，不能包含账号、密码、查询参数或片段。");
  }
  url.pathname = `${url.pathname.replace(/\/$/, "")}/${suffix}`;
  return url;
}

function credential(platform: PlatformConfig): string | null {
  if (!platform.secret_env_name) return null;
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(platform.secret_env_name)) throw new Error("密钥环境变量名称无效。");
  const secret = process.env[platform.secret_env_name]?.trim();
  if (!secret) throw new Error(`服务端尚未设置环境变量 ${platform.secret_env_name}。`);
  if (/[\r\n]/.test(secret)) throw new Error("认证密钥格式无效。");
  return secret;
}

function requestTimeout(platform: PlatformConfig, health: boolean): number {
  const configured = platform.params.timeout_ms;
  return typeof configured === "number" && Number.isFinite(configured)
    ? Math.max(100, Math.min(60_000, configured))
    : health ? 10_000 : 60_000;
}

function redact(value: unknown, secret: string | null): unknown {
  if (!secret) return value;
  if (typeof value === "string") return value.replaceAll(secret, "[REDACTED]");
  if (Array.isArray(value)) return value.map((item) => redact(item, secret));
  if (record(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key.replaceAll(secret, "[REDACTED]"), redact(item, secret)]));
  return value;
}

async function boundedJson(response: Response): Promise<unknown> {
  if (Number(response.headers.get("content-length") || 0) > MAX_RESPONSE_BYTES) {
    await response.body?.cancel();
    throw new Error("平台返回内容超过 2 MB，请减少本轮产物大小。");
  }
  if (!response.body) throw new Error("平台未返回结果。");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();
        throw new Error("平台返回内容超过 2 MB，请减少本轮产物大小。");
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new Error("平台未返回有效 JSON；请确认地址是评测 bridge，而不是原生 Explorer 或网页地址。"); }
}

async function call(platform: PlatformConfig, suffix: "health" | "evaluate", body?: unknown, legacy = false): Promise<Record<string, unknown>> {
  const url = endpoint(platform, suffix);
  const queryHealth = suffix === "health" && expectedFramework(platform.adapter_type) !== null && !legacy;
  if (queryHealth) {
    url.searchParams.set("mode", generationMode(platform)!);
    if (generationMode(platform) !== "graph_to_ontology") {
      if (platform.adapter_type === "auto-ontology-bridge") url.searchParams.set("provider", "openai");
      if (typeof platform.params.provider === "string" && platform.params.provider) url.searchParams.set("provider", platform.params.provider);
      if (platform.model_name) url.searchParams.set("model", platform.model_name);
    }
  }
  const secret = credential(platform);
  const signal = AbortSignal.timeout(requestTimeout(platform, suffix === "health"));
  let response: Response;
  try {
    response = await fetch(url, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal,
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}), ...(secret ? { Authorization: `Bearer ${secret}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 404 && queryHealth && platform.adapter_type === "semantica-bridge") return call(platform, "health", undefined, true);
      // Remote error bodies can contain credentials or source material; use local guidance only.
      const hints: Record<number, string> = {
        400: "请检查共同输入、必填字段和生成模式参数，再重新提交。",
        401: "请检查 bridge 的认证配置与服务端密钥环境变量。",
        403: "请检查 bridge 的认证配置及当前凭据的访问权限。",
        404: "请确认地址指向评测 bridge，且提供 /health 与 /evaluate 接口。",
        413: "请求内容过大，请缩小共同输入范围后重试。",
        422: "共同输入或生成参数未通过校验，请核对文件格式、必填字段与所选生成模式。",
        429: "平台请求受到限流，请稍后再发起；本系统不会自动重试。",
        500: "生成服务发生内部错误，请检查服务日志；本轮其他平台会继续执行。",
        502: "生成服务调用失败，请核对模型供应商、模型名称和模型服务状态。",
        503: "服务尚未就绪或正在处理其他任务。请先测试连接，检查框架、模型配置及服务占用情况。",
        504: "生成服务执行超时；远端可能仍在执行，请核查后再重跑。",
      };
      throw new Error(`平台请求失败（HTTP ${response.status}）。${hints[response.status] ?? "请检查评测 bridge 的服务状态与日志。"}`);
    }
    const result = redact(await boundedJson(response), secret);
    if (!record(result) || result.protocol !== COMPARISON_PROTOCOL) throw new Error("平台协议不兼容，需要 ontology-evaluation/v1 bridge。");
    const expected = expectedFramework(platform.adapter_type);
    if (expected) {
      const actual = suffix === "health" ? (record(result.framework) ? result.framework.name : undefined) : (record(result.metadata) ? result.metadata.framework : undefined);
      if (actual !== expected) {
        const reported = actual === "AutoOntology" || actual === "Semantica" ? actual : actual ? "其他框架" : "未报告框架身份";
        throw new Error(`平台身份不匹配：此接入方式要求 ${expected}，服务报告 ${reported}。请核对 bridge 地址与接入方式，结果未采纳。`);
      }
      if (suffix === "evaluate" && (!record(result.metadata) || result.metadata.mode !== generationMode(platform))) throw new Error("平台返回的生成模式与固定配置不匹配，结果未采纳。");
    }
    return result;
  } catch (error) {
    if (signal.aborted) throw new Error("平台请求超时；远端可能仍在执行，请核查后再重跑。");
    if (error instanceof TypeError) throw new Error("无法连接平台，或平台返回了不允许的重定向。请检查地址及服务状态。");
    throw error;
  }
}

export async function checkComparisonConnection(platform: PlatformConfig): Promise<{ ok: boolean; message: string; version?: string; capabilities?: string[] }> {
  try {
    const data = await call(platform, "health");
    const capabilities = Array.isArray(data.capabilities) ? data.capabilities.filter((item): item is string => typeof item === "string").slice(0, 20) : [];
    const version = record(data.framework) && typeof data.framework.version === "string" ? data.framework.version : typeof data.version === "string" ? data.version : undefined;
    const mode = generationMode(platform);
    const cfg = data.configuration;
    const scoped = expectedFramework(platform.adapter_type) !== null && cfg !== undefined;
    if (platform.adapter_type === "auto-ontology-bridge" && !scoped) return {ok: false, version, capabilities, message: "AutoOntology bridge 未报告此生成配置的就绪状态，请检查 bridge 版本与地址。"};
    const provider = platform.params.provider ?? (platform.adapter_type === "auto-ontology-bridge" ? "openai" : null);
    const ready = scoped ? record(cfg) && cfg.mode === mode && cfg.ready === true && (mode === "graph_to_ontology" ||
      ((!platform.model_name || cfg.model === platform.model_name) && (!provider || cfg.provider === provider)))
      : mode && record(data.readiness) ? data.readiness[mode] === true : data.ok === true;
    if (scoped && !ready) return { ok: false, version, capabilities, message: "此生成配置尚未就绪。" + (record(cfg) && Array.isArray(cfg.reasons) ? cfg.reasons.filter(r => typeof r === "string").join("；") : "请核对服务配置。") };
    if (!scoped && platform.adapter_type === "semantica-bridge" && data.ok === true && ready) return {ok: true, version, capabilities, message: "旧版 bridge 已连接；仅确认默认模式状态，未验证具体模型。"};
    return { ok: data.ok === true && ready, message: data.ok !== true ? "bridge 已响应，但框架尚未就绪。" : !ready ? "bridge 已连接，当前模式尚未就绪；请配置对应模型及依赖。" : "bridge 已连接；实际生成能力以本轮运行结果为准。", ...(version ? { version } : {}), capabilities };
  } catch (error) { return { ok: false, message: error instanceof Error ? error.message : "连接检查失败" }; }
}

export async function executeComparisonAdapter(platform: PlatformConfig, input: ComparisonAdapterInput): Promise<{ artifacts: ComparisonAdapterArtifact[]; metadata?: Record<string, unknown> }> {
  // Deliberately construct the public generation payload: never send expected_outcome,
  // scoring rules, earlier scores, reference outputs, or secret environment values.
  const body = {
    protocol: COMPARISON_PROTOCOL,
    request_id: input.request_id,
    case: { id: input.case.id, title: input.case.title, concern: input.case.concern },
    documents: input.documents,
    input_hash: input.input_hash,
    configuration: { model_name: platform.model_name, params: platform.params },
  };
  const result = await call(platform, "evaluate", body);
  if (result.request_id !== input.request_id || result.input_hash !== input.input_hash) throw new Error("平台返回的请求或输入指纹不匹配，结果未采纳。");
  if (!Array.isArray(result.artifacts) || result.artifacts.length === 0 || result.artifacts.length > 20) throw new Error("平台必须返回 1 至 20 条阶段产物。");
  const documentIds = new Set(input.documents.map((doc) => doc.id));
  const artifacts = result.artifacts.map((value): ComparisonAdapterArtifact => {
    if (!record(value) || !CASE_STAGES.some((stage) => stage.value === value.stage) || !["text", "json", "markdown", "ttl"].includes(String(value.format))) throw new Error("平台产物的阶段或格式无效。");
    for (const [key, limit] of [["title", 200], ["content", 250_000], ["explanation", 20_000], ["source_location", 2_000]] as const) {
      if (typeof value[key] !== "string" || value[key].length > limit || (key !== "source_location" && !value[key].trim())) throw new Error(`平台产物字段 ${key} 无效或过长。`);
    }
    const contentError = artifactContentError(value.format as ArtifactFormat, value.content as string);
    if (contentError) throw new Error(`平台产物无效：${contentError}`);
    if (!Array.isArray(value.source_document_ids) || value.source_document_ids.some((id) => typeof id !== "string" || !documentIds.has(id))) throw new Error("平台产物引用了不属于本轮的资料。");
    return { stage: value.stage as CaseStage, title: value.title as string, format: value.format as ArtifactFormat, content: value.content as string, explanation: value.explanation as string, source_document_ids: [...new Set(value.source_document_ids as string[])], source_location: value.source_location as string };
  });
  const metadata = record(result.metadata) ? result.metadata : undefined;
  if (metadata && JSON.stringify(metadata).length > 20_000) throw new Error("平台元信息过长。");
  return { artifacts, ...(metadata ? { metadata } : {}) };
}
