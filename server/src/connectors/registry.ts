import type { Connector, ConnectorPage } from '@ontology-evaluation/api/types';
import { builtinConnectors } from './builtin/index.js';
import { customConnectors } from './custom/index.js';
import type { ConnectorDefinition } from './sdk.js';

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

const connectorMap = buildConnectorMap([
  ...builtinConnectors,
  ...customConnectors,
]);

const orderedConnectors: readonly Connector[] = Array.from(
  connectorMap.values(),
  (definition) => ({
    id: definition.id,
    name: definition.name,
    description: definition.description,
  }),
);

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
  if (!definition) {
    return null;
  }
  return {
    id: definition.id,
    name: definition.name,
    description: definition.description,
  };
}

export function getConnectorDefinition(id: string): ConnectorDefinition | null {
  return connectorMap.get(id) ?? null;
}
