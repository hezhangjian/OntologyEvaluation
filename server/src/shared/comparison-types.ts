/** Shared, browser-safe contracts for cross-platform modeling comparisons. */
import type {
  CaseArtifact,
  CaseCheckResult,
  CaseDocument,
  CaseReview,
  CaseRule,
  CaseRunSummary,
  CaseWorkerStatus,
  ModelingCase,
} from "./case-types";

export interface ComparisonVariant {
  id: string;
  case_id: string;
  name: string;
  platform_id: string | null;
  /** Undefined on legacy versions: never infer a historical configuration. */
  platform_snapshot?: PlatformConfig | null;
  platform_label: string;
  version: string;
  notes: string;
  created_at: string;
}

export interface ComparisonArtifact extends CaseArtifact {
  variant_id: string;
  input_hash: string;
  origin: "manual" | "live";
}

export interface PlatformConfig {
  id: string;
  platform_id: string;
  name: string;
  adapter_type: string;
  endpoint: string | null;
  model_name: string | null;
  params: Record<string, unknown>;
  secret_env_name: string | null;
}

export interface ComparisonMember {
  variant: ComparisonVariant;
  platform: PlatformConfig | null;
  artifacts: ComparisonArtifact[];
  execution_status: "pending" | "running" | "completed" | "failed";
  error: string | null;
  elapsed_ms: number | null;
  provenance: "manual" | "live";
  input_matches: boolean;
  summary: CaseRunSummary;
  results: CaseCheckResult[];
  reviews?: CaseReview[];
  /** Non-secret framework/model execution metadata returned by the bridge. */
  metadata?: Record<string, unknown>;
}

export type ComparisonMode = "stored" | "live";
export type ComparisonStatus = "queued" | "running" | "completed" | "partial" | "failed";

export interface ComparisonRun {
  id: string;
  case_id: string;
  baseline_variant_id: string | null;
  mode: ComparisonMode;
  trigger: "manual" | "scheduled";
  status: ComparisonStatus;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  benchmark_hash: string;
  input_hash: string;
  previous_run_id: string | null;
  snapshot: {
    case: ModelingCase;
    documents: CaseDocument[];
    rules: CaseRule[];
  };
  members: ComparisonMember[];
  error: string | null;
}

export interface ComparisonSchedule {
  case_id: string;
  enabled: boolean;
  cadence: "daily" | "weekly";
  mode: ComparisonMode;
  variant_ids: string[];
  baseline_variant_id: string | null;
  next_run_at: string | null;
  last_run_at: string | null;
  last_error: string | null;
}

export interface ComparisonDetail {
  variants: ComparisonVariant[];
  artifacts: ComparisonArtifact[];
  runs: ComparisonRun[];
  schedule: ComparisonSchedule;
  worker: CaseWorkerStatus;
  input_hash: string;
  input_document_ids: string[];
  input_selection_explicit: boolean;
}
