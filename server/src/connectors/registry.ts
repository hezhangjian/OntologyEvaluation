import type { Connector, ConnectorPage } from '@ontology-evaluation/api/types';
import { builtinConnectors } from './builtin/index.js';
import { customConnectors } from './custom/index.js';
import {
  type ConnectorDefinition,
  type ConnectorEvaluationPackage,
  type ConnectorExecutionCallbacks,
  ConnectorNotImplementedError,
  type ConnectorProbeResult,
} from './sdk.js';

function buildConnectorMap(
  definitions: readonly ConnectorDefinition<any>[],
): ReadonlyMap<string, ConnectorDefinition<any>> {
  const map = new Map<string, ConnectorDefinition<any>>();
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

function toPublicConnector(definition: ConnectorDefinition<any>): Connector {
  return {
    id: definition.id,
    name: definition.name,
    description: definition.description,
    supportsAutomatedRun: Boolean(
      definition.supportsAutomatedRun ?? definition.executeEvaluation,
    ),
  };
}

const orderedConnectors: readonly Connector[] = Array.from(
  connectorMap.values(),
  toPublicConnector,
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
  return definition ? toPublicConnector(definition) : null;
}

export function getConnectorDefinition(
  id: string,
): ConnectorDefinition<any> | null {
  return connectorMap.get(id) ?? null;
}

export async function probeConnectorBinding(
  connectorId: string,
  config: unknown,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<ConnectorProbeResult> {
  const definition = connectorMap.get(connectorId);
  if (!definition || !definition.probeConnection) {
    throw new ConnectorNotImplementedError(connectorId, 'probeConnection');
  }
  return definition.probeConnection(config, fetchImpl);
}

export async function executeConnectorBinding(
  connectorId: string,
  config: unknown,
  pkg: ConnectorEvaluationPackage,
  callbacks: ConnectorExecutionCallbacks,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<void> {
  const definition = connectorMap.get(connectorId);
  if (!definition || !definition.executeEvaluation) {
    throw new ConnectorNotImplementedError(connectorId, 'executeEvaluation');
  }
  return definition.executeEvaluation(config, pkg, callbacks, fetchImpl);
}
