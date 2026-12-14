import type { ConnectorId } from '@ontology-evaluation/api/types';
import type { SubmittedQaAnswer } from '../shared/scorer.js';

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

export interface ConnectorTaskContext {
  readonly taskId: string;
  readonly datasetId: string;
  readonly platformId: string;
  readonly config: unknown;
  readonly signal: AbortSignal;
  readonly reportProgress: (detail: string) => void;
}

export interface ConnectorLifecycle {
  prepareData?: (ctx: ConnectorTaskContext) => Promise<void>;
  buildOntology?: (ctx: ConnectorTaskContext) => Promise<unknown>;
}

export interface ConnectorProbeResult {
  ok: boolean;
  latencyMs: number | null;
  message: string;
}

export interface ConnectorDocumentPayload {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  contentText?: string;
  contentBase64: string;
}

export interface ConnectorQaCasePayload {
  id: string;
  question: string;
  category?: string;
  difficulty?: string;
}

export interface ConnectorEvaluationPackage {
  evaluationId: string;
  runId: string;
  documents: readonly ConnectorDocumentPayload[];
  qaCases: readonly ConnectorQaCasePayload[];
  callbackUrl: string;
  callbackToken?: string;
}

export type ConnectorStageKey =
  | 'prepare'
  | 'before_qa'
  | 'modeling'
  | 'after_qa'
  | 'grading';

export type ConnectorLogLevel = 'info' | 'warning' | 'error';

export interface ConnectorExecutionResult {
  answers: SubmittedQaAnswer[];
  modelingSummary: string;
  ontologyText?: string;
  ontologyFileName?: string;
}

export interface ConnectorExecutionCallbacks {
  abortSignal?: AbortSignal;
  isStillRunning: () => boolean;
  onLog?: (
    stage: ConnectorStageKey,
    level: ConnectorLogLevel,
    message: string,
  ) => void;
  onBeforeStageComplete?: (params: {
    beforeMap: ReadonlyMap<string, string>;
    elapsedMs: number;
  }) => void;
  onModelingStageComplete?: (params: {
    sessionId: string;
    modelingSummary: string;
    elapsedMs: number;
  }) => void;
  onAfterStageComplete?: (params: {
    afterMap: ReadonlyMap<string, string>;
    elapsedMs: number;
  }) => void;
  onExternalTaskId?: (taskId: string) => void;
  onComplete: (result: ConnectorExecutionResult) => void;
  onFail: (errorMessage: string) => void;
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
  executeEvaluation?: (
    config: TConfig,
    pkg: ConnectorEvaluationPackage,
    callbacks: ConnectorExecutionCallbacks,
    fetchImpl?: typeof globalThis.fetch,
  ) => Promise<void>;
}

export function defineConnector<TConfig = unknown>(
  definition: ConnectorDefinition<TConfig>,
): ConnectorDefinition<TConfig> {
  return definition;
}
