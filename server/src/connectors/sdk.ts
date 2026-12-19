import type { ConnectorId } from '@ontology-evaluation/api/types';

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

export interface ConnectorTaskDocument {
  readonly id: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly filePath: string;
}

export interface ConnectorTaskTable {
  readonly id: string;
  readonly dataSourceId: string;
  readonly schemaName: string;
  readonly tableName: string;
}

export interface ConnectorTaskContext {
  readonly taskId: string;
  readonly datasetId: string;
  readonly datasetName: string;
  readonly documents: readonly ConnectorTaskDocument[];
  readonly tables: readonly ConnectorTaskTable[];
  readonly platformConfig: unknown;
  readonly abortSignal: AbortSignal;
  readonly onProgress?: (detail: string) => void;
}

export interface ConnectorTaskResult {
  readonly summary?: string;
}

export type ConnectorTaskExecutor = (
  context: ConnectorTaskContext,
) => Promise<ConnectorTaskResult>;

export interface ConnectorDefinition {
  readonly id: ConnectorId;
  readonly name: string;
  readonly description: string;
  readonly executeTask?: ConnectorTaskExecutor;
}

export function defineConnector(
  definition: ConnectorDefinition,
): ConnectorDefinition {
  return definition;
}
