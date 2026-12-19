import { probeHttpEndpoint } from '../http-transport.js';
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
});
