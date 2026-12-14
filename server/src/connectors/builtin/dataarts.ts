import {
  executeHttpProtocolEvaluation,
  probeHttpEndpoint,
} from '../http-transport.js';
import { defineConnector } from '../sdk.js';

export interface DataArtsConnectorConfig {
  endpoint: string;
  projectId: string;
  workspaceId: string;
}

export const dataartsConnector = defineConnector<DataArtsConnectorConfig>({
  id: 'dataarts',
  name: 'DataArts',
  description:
    'Connector for HuaweiCloud DataArtsPlatform ontology modeling, storage, and data agent services.',
  supportsAutomatedRun: true,
  probeConnection: (config, fetchImpl) =>
    probeHttpEndpoint(
      {
        baseUrl: config.endpoint,
        apiKey: '',
        customHeaders: {
          'X-Project-Id': config.projectId,
          'X-Workspace-Id': config.workspaceId,
        },
      },
      fetchImpl,
    ),
  executeEvaluation: (config, pkg, callbacks, fetchImpl) =>
    executeHttpProtocolEvaluation(
      {
        protocol: 'sync',
        baseUrl: config.endpoint,
        apiKey: '',
        timeoutSeconds: 180,
        maxRetries: 2,
        customHeaders: {
          'X-Project-Id': config.projectId,
          'X-Workspace-Id': config.workspaceId,
        },
      },
      pkg,
      callbacks,
      fetchImpl,
    ),
});
