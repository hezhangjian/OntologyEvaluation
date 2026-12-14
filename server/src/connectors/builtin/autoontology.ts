import {
  executeHttpProtocolEvaluation,
  probeHttpEndpoint,
} from '../http-transport.js';
import { defineConnector } from '../sdk.js';

export interface AutoOntologyConnectorConfig {
  baseUrl: string;
  apiKey: string;
}

export const autoontologyConnector = defineConnector<AutoOntologyConnectorConfig>({
  id: 'autoontology',
  name: 'AutoOntology',
  description:
    'Connector for NVIDIA AutoOntology semantic layer and natural-language analytics service.',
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
