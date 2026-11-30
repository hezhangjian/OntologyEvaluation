export function autoOntologyParams(value: unknown): {mode: "schema_to_terms"; provider: "openai"; timeout_ms?: number} {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("AutoOntology 参数必须是 JSON 对象。");
  const params = value as Record<string, unknown>;
  if (Object.keys(params).some(key => !["mode", "provider", "timeout_ms"].includes(key))) throw new Error("AutoOntology 参数只接受 mode、provider、timeout_ms。");
  if (params.mode !== undefined && params.mode !== "schema_to_terms") throw new Error("AutoOntology 当前仅支持单表术语与字段映射。");
  if (params.provider !== undefined && params.provider !== "openai") throw new Error("AutoOntology 当前仅支持 OpenAI。");
  const timeout = params.timeout_ms;
  if (timeout !== undefined && (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout < 100 || timeout > 60000)) throw new Error("请求超时预算必须是 100 至 60000 毫秒。");
  return {mode: "schema_to_terms", provider: "openai", ...(typeof timeout === "number" ? {timeout_ms: timeout} : {})};
}
