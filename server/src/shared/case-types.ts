/** Browser-safe contracts for the modeling review workspace. */
export const CASE_STAGES = [
  { value: "parsing", label: "资料解析" },
  { value: "candidates", label: "候选模型" },
  { value: "fusion", label: "模型融合" },
  { value: "evaluation", label: "模型评估" },
  { value: "confirmed", label: "确认模型" },
  { value: "other", label: "其他" },
] as const;
export type CaseStage = (typeof CASE_STAGES)[number]["value"];
export type CaseStatus = "open" | "tracking" | "resolved";
export type ArtifactFormat = "text" | "json" | "markdown" | "ttl";
export type RuleKind = "contains" | "not_contains" | "json_path" | "manual";
export type CheckStatus = "pass" | "fail" | "pending";
export type ReviewVerdict = "accepted" | "needs_work" | "inconclusive";
export const VERDICT_LABELS: Record<ReviewVerdict, string> = { accepted: "本轮认可", needs_work: "仍需改进", inconclusive: "证据不足" };
export interface ModelingCase {
  id: string; title: string; concern: string; expected_outcome: string;
  reporter: string; status: CaseStatus; created_at: string; updated_at: string;
}
export interface CaseDocument {
  id: string; case_id: string; filename: string; mime_type: string;
  size: number; sha256: string; source_note: string; created_at: string;
}
export interface CaseArtifact {
  id: string; case_id: string; stage: CaseStage; title: string;
  format: ArtifactFormat; content: string; explanation: string;
  source_document_ids: string[]; source_location: string; created_at: string;
}
export interface CaseRule {
  id: string; case_id: string; label: string; stage: CaseStage; kind: RuleKind;
  expected: string; enabled: boolean; created_at: string;
}
export interface CaseCheckResult {
  rule_id: string; label: string; stage: CaseStage; kind: RuleKind;
  status: CheckStatus; message: string; artifact_id: string | null;
}
export interface CaseRunSummary { pass: number; fail: number; pending: number; total: number; }
export interface CaseSnapshot {
  case: ModelingCase; documents: CaseDocument[]; artifacts: CaseArtifact[]; rules: CaseRule[];
}
export interface CaseReview {
  id: string; verdict: ReviewVerdict; explanation: string; reviewer: string; created_at: string;
}
export interface CaseRun {
  id: string; case_id: string; trigger: "manual" | "scheduled"; created_at: string;
  scheduled_for: string | null; snapshot_hash: string; previous_run_id: string | null;
  summary: CaseRunSummary; results: CaseCheckResult[]; snapshot: CaseSnapshot; reviews: CaseReview[];
}
export interface CaseSchedule {
  case_id: string; enabled: boolean; cadence: "daily" | "weekly";
  next_run_at: string | null; last_run_at: string | null; last_error: string | null;
}
export interface CaseWorkerStatus { online: boolean; last_seen_at: string | null; }
export interface CaseSummary extends ModelingCase {
  document_count: number; artifact_count: number; run_count: number;
  latest_summary: CaseRunSummary | null; next_run_at: string | null;
}
export interface CaseDetail {
  case: ModelingCase; documents: CaseDocument[]; artifacts: CaseArtifact[];
  rules: CaseRule[]; runs: CaseRun[]; schedule: CaseSchedule; worker: CaseWorkerStatus;
}
export type CaseRecord = ModelingCase;
export type WorkerStatus = CaseWorkerStatus;
