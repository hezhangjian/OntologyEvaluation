import { expectedFramework, generationMode, modeLabel } from "ontology-evaluation-server/shared/platform-catalog";
import type { ComparisonMember } from "ontology-evaluation-server/shared/comparison-types";

type Source = Pick<ComparisonMember, "metadata" | "platform" | "provenance">;

const termEntrypoint = "auto_ontology.semantic.term_extractor.extract_term";
const identifier = (value: unknown) => typeof value === "string" && value.length <= 200
  && /^[a-z0-9][a-z0-9._+-]*(?:[/:][a-z0-9][a-z0-9._+-]*)*$/i.test(value)
  && !/(?:^|[/:])(?:sk[-_]|rk[-_]|xox[baprs]-|gh[pousr]_|github_pat_|eyJ|AIza|AKIA|ASIA|bearer(?:$|[/:]))/i.test(value) ? value : null;
const release = (value: unknown) => typeof value === "string" && value.length <= 64
  && /^\d+(?:\.\d+){1,3}(?:[.-]?(?:a|b|rc|alpha|beta|dev|post|pre|preview)\.?\d*)?$/i.test(value) ? value : null;
const count = (value: unknown) => typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
const commitHash = (value: unknown) => typeof value === "string" && /^[0-9a-f]{40}$/i.test(value) ? value : null;

export function memberMode({metadata, platform}: Source) {
  const frozenMode = generationMode(platform);
  if (frozenMode !== null) return frozenMode;
  const mode = metadata?.mode;
  return mode === "graph_to_ontology" || mode === "text_to_ontology" || mode === "schema_to_terms" ? mode : null;
}

function usageLine(value: unknown, cumulative: boolean, incomplete = false) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const {total_tokens, prompt_tokens, completion_tokens} = value as Record<string, unknown>;
  const total = count(total_tokens);
  const prompt = count(prompt_tokens);
  const completion = count(completion_tokens);
  if (total === null && prompt === null && completion === null) return null;
  const label = cumulative ? "模型用量（tokens）" : "提供方回执用量（tokens）";
  return `${label}：${total === null ? "总量未报告" : `${cumulative ? "累计" : "总量"} ${total}`}${prompt === null ? "" : ` · 输入 ${prompt}`}${completion === null ? "" : ` · 输出 ${completion}`}${incomplete ? "（回执不完整）" : ""}`;
}

export function generationReceipt(source: Source) {
  const {metadata, platform, provenance} = source;
  if (!metadata && provenance !== "live") return null;
  const {framework, framework_version, actual_model} = metadata ?? {};
  const expected = expectedFramework(platform?.adapter_type ?? "");
  const reportedFramework = expected && framework !== expected ? null : identifier(framework);
  const version = release(framework_version);
  const mode = memberMode(source);
  const header = [`框架：${reportedFramework ?? "未报告"}${reportedFramework && version ? ` ${version}` : ""}`, modeLabel(mode)];
  if (mode === "graph_to_ontology") return { summary: [...header, "无需模型，未做文本抽取"].join(" · "), details: [] };

  if ((expected ?? reportedFramework) !== "AutoOntology") {
    const usage = reportedFramework === "Semantica" && mode === "text_to_ontology" ? usageLine(metadata?.usage, false) : null;
    return {
      summary: [...header, `回执模型：${identifier(actual_model) ?? "未报告"}`].join(" · "),
      details: usage ? [usage] : [],
    };
  }

  const models = Array.isArray(metadata?.actual_models) ? metadata.actual_models.slice(0, 16).map(identifier).filter(Boolean) : [];
  const reportedModels = models.length ? [...new Set(models)].join("、") : null;
  const commit = commitHash(metadata?.upstream_commit);
  const calls = count(metadata?.llm_calls);
  const sdkVersion = release(metadata?.provider_sdk_version);
  const incomplete = metadata?.usage_complete === false;
  return {
    summary: [...header, `回执模型：${reportedModels ?? "未报告"}`].join(" · "),
    details: [
      `${metadata?.scope === "single_table_terms" ? "回执范围" : "连接范围"}：单表元数据 → 原生 TableTermsResult JSON（术语、源列与显示名）；不是完整语义编译。`,
      `上游提交：${commit ?? "未报告"}`,
      ...(metadata?.entrypoint === termEntrypoint ? [`上游入口：${termEntrypoint}`] : []),
      ...(sdkVersion ? [`提供方 SDK 版本：${sdkVersion}`] : []),
      `模型调用：${calls === null ? "未报告" : `${calls} 次`}`,
      usageLine(metadata?.usage, true, incomplete) ?? `模型用量（tokens）：未报告${incomplete ? "（回执不完整）" : ""}`,
    ],
  };
}
