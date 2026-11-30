import type { ComparisonDetail, ComparisonVariant, PlatformConfig } from "ontology-evaluation-server/shared/comparison-types";
import type { CaseDetail } from "ontology-evaluation-server/shared/case-types";

export type PlatformProfile = Omit<PlatformConfig, "params"> & { params_json: string | null };

export function profileConfig({ params_json, ...profile }: PlatformProfile): PlatformConfig {
  let params: Record<string, unknown> = {};
  try { params = JSON.parse(params_json || "{}") ?? {}; } catch { /* The API will reject invalid stored settings. */ }
  return { ...profile, params };
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function reusableVariant(variants: ComparisonVariant[], config: PlatformConfig) {
  return variants.findLast(variant => {
    const frozen = variant.platform_snapshot;
    return variant.platform_id === config.id && frozen && frozen.adapter_type === config.adapter_type
      && frozen.endpoint === config.endpoint && frozen.model_name === config.model_name
      && frozen.secret_env_name === config.secret_env_name && canonical(frozen.params) === canonical(config.params);
  });
}

export function nextModelingVersion(variants: ComparisonVariant[], platformId: string) {
  const versions = new Set(variants.filter(variant => variant.platform_id === platformId).map(variant => variant.version));
  let number = 1;
  while (versions.has(`建模 ${number}`) || (number === 1 && versions.has("建模"))) number++;
  return `建模 ${number}`;
}

export function platformResultLabels(variants: readonly ComparisonVariant[]) {
  const byName = new Map<string, ComparisonVariant[]>();
  for (const variant of variants) {
    const siblings = byName.get(variant.name);
    if (siblings) siblings.push(variant);
    else byName.set(variant.name, [variant]);
  }
  const labels = new Map<string, string>();
  for (const siblings of byName.values()) siblings.forEach((variant, index) => {
    const model = variant.platform_snapshot?.model_name;
    labels.set(variant.id, siblings.length === 1 ? variant.name : `${variant.name} · 第 ${index + 1} 版${model ? `（${model}）` : ""}`);
  });
  return labels;
}

export function platformCheckIsStale(run: Pick<ComparisonDetail["runs"][number], "input_hash" | "snapshot">, inputHash: string, data: Pick<CaseDetail, "case" | "rules">) {
  const currentRules = data.rules.filter(rule => rule.enabled);
  const checkedRules = run.snapshot.rules;
  return run.input_hash !== inputHash || data.case.expected_outcome !== run.snapshot.case.expected_outcome
    || checkedRules.length !== currentRules.length || currentRules.some(rule => !checkedRules.some(old => old.id === rule.id && old.kind === rule.kind && old.stage === rule.stage && old.expected === rule.expected && old.label === rule.label));
}

export function platformOutputs(detail: Pick<ComparisonDetail, "artifacts" | "variants" | "runs">) {
  return detail.variants.map(variant => {
    const all = detail.artifacts.filter(artifact => artifact.variant_id === variant.id);
    const artifacts = all.filter((artifact, index) => all.findIndex(item => item.stage === artifact.stage) === index);
    const attempts = detail.runs.flatMap(run => run.members.filter(member => member.variant.id === variant.id).map(member => ({run, member})));
    const generation = attempts.find(({run, member}) => run.mode === "live" && member.provenance === "live");
    const check = attempts.find(({member}) => member.execution_status === "completed" && artifacts.length > 0
      && member.artifacts.length === artifacts.length && artifacts.every(artifact => member.artifacts.some(item => item.id === artifact.id)));
    return { variant, all, artifacts, generation, check };
  });
}

export function storedPlatformRun(ids: string[], baseline: string | null = null) {
  return { mode: "stored" as const, variant_ids: ids, baseline_variant_id: ids.length > 1 ? baseline : null };
}
