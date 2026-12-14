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

export interface ConnectorDefinition {
  readonly id: ConnectorId;
  readonly name: string;
  readonly description: string;
}

export function defineConnector(
  definition: ConnectorDefinition,
): ConnectorDefinition {
  return definition;
}
