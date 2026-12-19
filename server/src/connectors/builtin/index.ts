import type { ConnectorDefinition } from '../sdk.js';
import { autoontologyConnector } from './autoontology.js';
import { dataartsConnector } from './dataarts.js';
import { semanticaConnector } from './semantica.js';

export const builtinConnectors: readonly ConnectorDefinition<any>[] = [
  autoontologyConnector,
  dataartsConnector,
  semanticaConnector,
];
