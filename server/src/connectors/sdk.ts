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

export type ConnectorConfigFieldType = 'string' | 'url' | 'secret';

export interface ConnectorConfigFieldDefinition {
  readonly key: string;
  readonly label: string;
  readonly type: ConnectorConfigFieldType;
  readonly required?: boolean;
  readonly placeholder?: string;
}

export interface ConnectorDefinition {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly configFields?: readonly ConnectorConfigFieldDefinition[];
}

export function defineConnector(
  definition: ConnectorDefinition,
): ConnectorDefinition {
  return definition;
}
