import { randomUUID } from "node:crypto";
import { getDb, type PlatformRow } from "./db";
import { CaseError, objectInput } from "./cases";
import type { PlatformConfig } from "../shared/comparison-types";
import { platformType } from "../shared/platform-catalog";

function stringValue(value: unknown, field: string, max = 200): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > max) throw new CaseError(`${field} 格式或长度无效`);
  return value.trim();
}
function rejectSecrets(value: unknown, depth = 0): void {
  if (depth > 12) throw new CaseError("参数层级过深");
  if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (/^(api[_-]?key|access[_-]?token|auth[_-]?token|bearer[_-]?token|secret|token|password|authorization|credentials?)$/i.test(key)) {
        throw new CaseError("请把密钥放在服务端环境变量中；参数 JSON 不接受明文密钥");
      }
      rejectSecrets(child, depth + 1);
    }
  }
}
export function getPlatform(id: string): PlatformRow {
  const row = getDb().prepare("SELECT * FROM platforms WHERE id=?").get(id) as PlatformRow | undefined;
  if (!row) throw new CaseError("平台配置不存在", 404);
  return row;
}
export function toPlatformConfig(row: PlatformRow): PlatformConfig {
  return {
    id: row.id, platform_id: row.platform_id, name: row.name,
    adapter_type: row.adapter_type, endpoint: row.endpoint,
    model_name: row.model_name, secret_env_name: row.secret_env_name,
    params: row.params_json ? JSON.parse(row.params_json) as Record<string, unknown> : {},
  };
}
export function savePlatform(value: unknown, id?: string): PlatformRow {
  const input = objectInput(value);
  const existing = id ? getPlatform(id) : undefined;
  const body = { ...existing, ...input };
  const platformId = id ?? randomUUID();
  const suppliedKey = stringValue(body.platform_id, "平台标识", 80);
  const key = suppliedKey || (existing ? "" : `platform-${platformId}`);
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(key)) throw new CaseError("平台标识只能包含字母、数字、短横线和下划线");
  if (existing && key !== existing.platform_id) throw new CaseError("平台标识不能修改，请新建独立配置");
  const name = stringValue(body.name, "平台名称");
  if (!name) throw new CaseError("请填写平台名称");
  const adapter = stringValue(body.adapter_type, "接入方式");
  const definition = platformType(adapter);
  if (!definition) throw new CaseError("不支持该接入方式");
  const endpoint = stringValue(body.endpoint, "服务地址", 2000);
  if (definition.supports_comparison && !endpoint) throw new CaseError("自动运行需要服务地址；仅导入结果可直接在案例中创建平台版本");
  if (endpoint) {
    let parsed: URL;
    try { parsed = new URL(endpoint); } catch { throw new CaseError("服务地址必须是完整 HTTP/HTTPS URL"); }
    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password || parsed.hash || parsed.search) {
      throw new CaseError("服务地址仅支持 HTTP/HTTPS，不能包含账号、密码、查询串或片段");
    }
  }
  const model = stringValue(body.model_name, "模型名称");
  const envName = stringValue(body.secret_env_name, "密钥环境变量", 128);
  if (envName && !/^[A-Z_][A-Z0-9_]*$/.test(envName)) throw new CaseError("请填写大写的环境变量名称，而不是密钥值");
  const params = input.params === undefined
    ? (existing?.params_json ? JSON.parse(existing.params_json) as unknown : {})
    : input.params;
  const fields = objectInput(params);
  if (adapter === "semantica-bridge") {
    if (fields.mode !== undefined && !["graph_to_ontology", "text_to_ontology"].includes(String(fields.mode))) throw new CaseError("不支持的生成模式");
    if (fields.provider !== undefined) stringValue(fields.provider, "模型供应商", 80);
  }
  if (adapter === "auto-ontology-bridge") {
    if (Object.keys(fields).some(key => !["mode", "provider", "timeout_ms"].includes(key))) throw new CaseError("AutoOntology 参数仅支持 mode、provider、timeout_ms");
    if (fields.mode !== undefined && fields.mode !== "schema_to_terms") throw new CaseError("AutoOntology 当前仅支持单表术语与字段映射（schema_to_terms）");
    if (fields.provider !== undefined && fields.provider !== "openai") throw new CaseError("AutoOntology 当前仅支持 openai 模型供应商");
    if (fields.timeout_ms !== undefined && (typeof fields.timeout_ms !== "number" || !Number.isFinite(fields.timeout_ms) || fields.timeout_ms < 100 || fields.timeout_ms > 60_000)) throw new CaseError("AutoOntology timeout_ms 必须是 100 至 60000 的有限数值");
  }
  const serialized = JSON.stringify(params);
  if (serialized.length > 20_000) throw new CaseError("参数 JSON 超出长度限制");
  rejectSecrets(params);
  try {
    if (id) {
      getDb().prepare(`UPDATE platforms SET name=?,adapter_type=?,endpoint=?,model_name=?,params_json=?,secret_env_name=? WHERE id=?`)
        .run(name, adapter, endpoint || null, model || null, serialized, envName || null, id);
    } else {
      getDb().prepare(`INSERT INTO platforms(id,platform_id,name,adapter_type,endpoint,model_name,params_json,secret_env_name,created_at) VALUES(?,?,?,?,?,?,?,?,?)`)
        .run(platformId, key, name, adapter, endpoint || null, model || null, serialized, envName || null, new Date().toISOString());
    }
  } catch (error) {
    if ((error as { code?: string }).code === "SQLITE_CONSTRAINT_UNIQUE") throw new CaseError("平台标识已存在", 409);
    throw error;
  }
  return getPlatform(platformId);
}

export function listPlatforms() {
  return getDb().prepare("SELECT * FROM platforms ORDER BY created_at DESC").all() as PlatformRow[];
}
export function listAnswerPlatforms() {
  return getDb().prepare("SELECT id,name FROM platforms WHERE adapter_type='local-manual' ORDER BY created_at DESC").all() as {id:string;name:string}[];
}
