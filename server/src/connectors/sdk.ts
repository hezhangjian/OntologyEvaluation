import type { ConnectorId } from '@ontology-evaluation/api/types';
import type { DataSourceInspector } from '../data-sources/data-source-inspector.js';
import type { AppDatabase } from '../db/index.js';

export class ConnectorNotImplementedError extends Error {
  readonly connectorId: string;
  readonly operation: string;

  constructor(connectorId: string, operation: string) {
    super(
      `Operation '${operation}' is not implemented for connector '${connectorId}'.`,
    );
    this.name = 'ConnectorNotImplementedError';
    this.connectorId = connectorId;
    this.operation = operation;
  }
}

export interface ConnectorBuildResult {
  ontologyFileName?: string;
  ontologyText?: string;
  modelingSummary?: string;
}

export interface ConnectorTaskContext {
  readonly taskId: string;
  readonly datasetId: string;
  readonly platformId: string;
  readonly config: unknown;
  readonly signal: AbortSignal;
  readonly reportProgress: (detail: string) => void;
  readonly db?: AppDatabase;
  readonly storageDir?: string;
  readonly dataSourceInspector?: DataSourceInspector;
  readonly fetchImpl?: typeof globalThis.fetch;
}

export interface ConnectorLifecycle {
  prepareData?: (ctx: ConnectorTaskContext) => Promise<void>;
  buildOntology?: (
    ctx: ConnectorTaskContext,
  ) => Promise<ConnectorBuildResult | unknown>;
}

export interface ConnectorProbeResult {
  ok: boolean;
  latencyMs: number | null;
  message: string;
}

export interface ConnectorDefinition<TConfig = unknown>
  extends ConnectorLifecycle {
  readonly id: ConnectorId;
  readonly name: string;
  readonly description: string;
  readonly supportsAutomatedRun?: boolean;
  probeConnection?: (
    config: TConfig,
    fetchImpl?: typeof globalThis.fetch,
  ) => Promise<ConnectorProbeResult>;
}

export function defineConnector<TConfig = unknown>(
  definition: ConnectorDefinition<TConfig>,
): ConnectorDefinition<TConfig> {
  return definition;
}
