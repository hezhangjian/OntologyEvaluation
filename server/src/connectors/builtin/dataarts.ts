import { defineConnector } from '../sdk.js';

export const dataartsConnector = defineConnector({
  id: 'dataarts',
  name: 'DataArts',
  description:
    'Connector for HuaweiCloud DataArtsPlatform ontology modeling, storage, and data agent services.',
  configFields: [
    {
      key: 'endpoint',
      label: 'Endpoint',
      type: 'url',
      required: true,
      placeholder: 'https://dataarts.cn-north-4.myhuaweicloud.com',
    },
    {
      key: 'projectId',
      label: 'Project ID',
      type: 'string',
      required: true,
      placeholder: 'Enter project ID',
    },
    {
      key: 'workspaceId',
      label: 'Workspace ID',
      type: 'string',
      required: true,
      placeholder: 'Enter workspace ID',
    },
  ],
});
