import type {
  Connector,
  ConnectorConfigField,
  ConnectorPage,
} from '@ontology-evaluation/api/types';
import { builtinConnectors } from './builtin/index.js';
import { customConnectors } from './custom/index.js';
import type {
  ConnectorConfigFieldDefinition,
  ConnectorDefinition,
} from './sdk.js';

function buildConnectorMap(
  definitions: readonly ConnectorDefinition[],
): ReadonlyMap<string, ConnectorDefinition> {
  const map = new Map<string, ConnectorDefinition>();
  for (const definition of definitions) {
    if (map.has(definition.id)) {
      throw new Error(`Duplicate connector id '${definition.id}'.`);
    }
    map.set(definition.id, definition);
  }
  return map;
}

function toPublicConfigField(
  field: ConnectorConfigFieldDefinition,
): ConnectorConfigField {
  return {
    key: field.key,
    label: field.label,
    type: field.type,
    required: Boolean(field.required),
    ...(field.placeholder ? { placeholder: field.placeholder } : {}),
  };
}

function toPublicConnector(definition: ConnectorDefinition): Connector {
  return {
    id: definition.id,
    name: definition.name,
    description: definition.description,
    configFields: (definition.configFields ?? []).map(toPublicConfigField),
  };
}

const connectorMap = buildConnectorMap([
  ...builtinConnectors,
  ...customConnectors,
]);

const orderedConnectors: readonly Connector[] = Array.from(
  connectorMap.values(),
  toPublicConnector,
);

export function getConnectorDefinition(id: string): ConnectorDefinition | null {
  return connectorMap.get(id) ?? null;
}

export function listConnectors(limit: number, offset: number): ConnectorPage {
  return {
    items: orderedConnectors.slice(offset, offset + limit),
    total: orderedConnectors.length,
    limit,
    offset,
  };
}

export function getConnector(id: string): Connector | null {
  const definition = connectorMap.get(id);
  return definition ? toPublicConnector(definition) : null;
}
