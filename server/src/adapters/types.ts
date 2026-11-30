export type Capability =
  | "supports_sparql"
  | "supports_cypher"
  | "supports_nl_qa"
  | "supports_export_owl"
  | "supports_external_build";

export type Health = {
  ok: boolean;
  message: string;
  capabilities: Capability[];
};

export type AdapterAnswer = {
  text: string | null;
  bindings: Record<string, unknown> | null;
  evidence: string[] | null;
  latency_ms: number;
  raw: unknown | null;
};

export type AdapterContext = {
  /** Absolute path to locked corpus docs. */
  docsRoot: string;
  /** Absolute path for this platform's run artifacts. */
  runsRoot: string;
  endpoint?: string | null;
  modelName?: string | null;
  params?: Record<string, unknown>;
  /** Env var name that holds the secret; never the secret itself. */
  secretEnvName?: string | null;
};

/**
 * Platform adapter contract (TypeScript port of adapter-protocol-v0.1).
 * Long-running work should stay in adapters/runner — not in UI handlers.
 */
export interface PlatformAdapter {
  readonly platformId: string;

  health(): Health | Promise<Health>;

  ingest(corpusVersion: string, docsRoot: string): void | Promise<void>;

  /** Trigger or validate build; returns ontology_or_build_version. */
  build(): string | Promise<string>;

  exportOntology(buildVersion: string, destPath: string): boolean | Promise<boolean>;

  answer(
    cqId: string,
    question: string,
    buildVersion: string,
  ): AdapterAnswer | Promise<AdapterAnswer>;
}

export type AdapterFactory = (
  platformId: string,
  ctx: AdapterContext,
) => PlatformAdapter;
