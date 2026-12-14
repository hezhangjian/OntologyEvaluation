import { defineConnector } from '../sdk.js';

export const autoontologyConnector = defineConnector({
  id: 'autoontology',
  name: 'AutoOntology',
  description:
    'Connector for NVIDIA AutoOntology semantic layer and natural-language analytics service.',
  configFields: [
    {
      key: 'baseUrl',
      label: 'Base URL',
      type: 'url',
      required: true,
      placeholder: 'http://localhost:3001',
    },
    {
      key: 'apiKey',
      label: 'API Key',
      type: 'secret',
      required: false,
      placeholder: 'Enter API key',
    },
  ],
});
