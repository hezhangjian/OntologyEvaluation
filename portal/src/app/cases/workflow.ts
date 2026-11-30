import { CASE_STAGES, type CaseDetail, type CaseStage } from "ontology-evaluation-server/shared/case-types";
import type { ComparisonDetail } from "ontology-evaluation-server/shared/comparison-types";

export const CASE_TABS = ["before", "materials", "after"] as const;
export type CaseTab = typeof CASE_TABS[number];
export const START_INTENTS = ["check", "generate", "compare"] as const;
export type StartIntent = typeof START_INTENTS[number];

export function startIntent(query: URLSearchParams): StartIntent {
  return START_INTENTS.find(intent => intent === query.get("intent")) ?? "check";
}

export function caseTab(query: URLSearchParams, fallback: CaseTab = "before"): CaseTab {
  switch (query.get("tab")) {
    case "checks": case "before": return "before";
    case "materials": return "materials";
    case "process": case "history": case "after": return "after";
  }
  if (query.get("intent") === "generate") return "materials";
  if (query.has("intent")) return "after";
  return fallback;
}

export function tabSearch(query: URLSearchParams, tab: CaseTab) {
  const next = new URLSearchParams(query);
  next.set("tab", tab);
  for (const key of ["view", "run", "detail"]) next.delete(key);
  return next;
}

export function legacyComparisonSearch(query: URLSearchParams) {
  const next = tabSearch(query, "after");
  const view = query.get("view");
  if (view === "schedule") next.set("detail", "platform-schedule");
  else if (view === "results" || (view === null && query.has("run"))) {
    next.set("detail", "platform-report");
    const run = query.get("run");
    if (run !== null) next.set("run", run);
  }
  else next.set("detail", "platform-versions");
  return next;
}

export function ruleStage(artifacts: CaseDetail["artifacts"]): CaseStage {
  return artifacts.find(a => a.stage === "candidates")?.stage ?? artifacts[0]?.stage ?? "candidates";
}

export function caseReadiness(data: Pick<CaseDetail, "case" | "artifacts" | "rules" | "documents" | "runs">) {
  const stages = new Map<CaseStage, string>();
  for (const artifact of data.artifacts) if (!stages.has(artifact.stage)) stages.set(artifact.stage, artifact.id);
  const rules = data.rules.filter(rule => rule.enabled);
  const missingStages = CASE_STAGES.filter(stage => rules.some(rule => rule.stage === stage.value) && !stages.has(stage.value));
  const latest = data.runs[0];
  const hasChanges = !!latest && (
    (["title", "concern", "expected_outcome"] as const).some(field => data.case[field] !== latest.snapshot.case[field]) ||
    latest.snapshot.artifacts.length !== stages.size || latest.snapshot.artifacts.some(a => stages.get(a.stage) !== a.id) ||
    latest.snapshot.documents.length !== data.documents.length || latest.snapshot.documents.some(doc => !data.documents.some(d => d.id === doc.id)) ||
    latest.snapshot.rules.filter(rule => rule.enabled).length !== rules.length || rules.some(rule => !latest.snapshot.rules.some(r =>
      r.enabled && r.id === rule.id && r.label === rule.label && r.stage === rule.stage && r.kind === rule.kind && r.expected === rule.expected))
  );
  const next = !stages.size ? "model" : !rules.length ? "rules" : !latest || hasChanges ? "run" : "review";
  return {
    stages: stages.size, ruleCount: rules.length, missingStages, latest, hasChanges, next,
  };
}

export function platformProgress(detail: Pick<ComparisonDetail, "variants" | "artifacts" | "runs">) {
  return detail.artifacts.length ? "results" : detail.runs.length ? "runs" : detail.variants.length ? "versions" : "empty";
}

export interface ComparisonSelection { ids: string[]; baseline: string }
export function cleanComparisonSelection(selection: ComparisonSelection, available: string[]): ComparisonSelection {
  const ids = [...new Set(selection.ids)].filter(id => available.includes(id)).slice(0, 8);
  return { ids, baseline: ids.includes(selection.baseline) ? selection.baseline : "" };
}

export function comparisonRunParticipants({ ids, baseline }: ComparisonSelection) {
  if (ids.length === 1) return { variant_ids: ids, baseline_variant_id: null };
  if (ids.length > 1 && ids.length <= 8 && ids.includes(baseline)) return { variant_ids: ids, baseline_variant_id: baseline };
  return null;
}
