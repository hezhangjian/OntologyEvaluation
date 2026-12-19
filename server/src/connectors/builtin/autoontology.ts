import { probeHttpEndpoint } from '../http-transport.js';
import { defineConnector } from '../sdk.js';

export interface AutoOntologyConnectorConfig {
  baseUrl: string;
  apiKey: string;
}

export const autoontologyConnector =
  defineConnector<AutoOntologyConnectorConfig>({
    id: 'autoontology',
    name: 'AutoOntology',
    description:
      'Connector for NVIDIA AutoOntology semantic layer and natural-language analytics service.',
    probeConnection: (config, fetchImpl) =>
      probeHttpEndpoint(
        { baseUrl: config.baseUrl, apiKey: config.apiKey, customHeaders: {} },
        fetchImpl,
      ),
  });
