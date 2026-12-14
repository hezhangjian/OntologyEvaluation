import { defineConnector } from '../sdk.js';

export const semanticaConnector = defineConnector({
  id: 'semantica',
  name: 'Semantica',
  description:
    'Connector for Semantica graph-native ontology engine and deterministic reasoning service.',
  configFields: [
    {
      key: 'baseUrl',
      label: 'Base URL',
      type: 'url',
      required: true,
      placeholder: 'http://localhost:8000',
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
