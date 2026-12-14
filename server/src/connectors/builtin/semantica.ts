import {
  executeHttpProtocolEvaluation,
  probeHttpEndpoint,
} from '../http-transport.js';
import { defineConnector } from '../sdk.js';

export interface SemanticaConnectorConfig {
  baseUrl: string;
  apiKey: string;
}

export const semanticaConnector = defineConnector<SemanticaConnectorConfig>({
  id: 'semantica',
  name: 'Semantica',
  description:
    'Connector for Semantica graph-native ontology engine and deterministic reasoning service.',
  supportsAutomatedRun: true,
  probeConnection: (config, fetchImpl) =>
    probeHttpEndpoint(
      { baseUrl: config.baseUrl, apiKey: config.apiKey, customHeaders: {} },
      fetchImpl,
    ),
  executeEvaluation: (config, pkg, callbacks, fetchImpl) =>
    executeHttpProtocolEvaluation(
      {
        protocol: 'sync',
        baseUrl: config.baseUrl,
        apiKey: config.apiKey,
        timeoutSeconds: 120,
        maxRetries: 2,
        customHeaders: {},
      },
      pkg,
      callbacks,
      fetchImpl,
    ),
});
