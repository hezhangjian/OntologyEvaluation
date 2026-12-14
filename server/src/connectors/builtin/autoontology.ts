import { defineConnector } from '../sdk.js';

export const autoontologyConnector = defineConnector({
  id: 'autoontology',
  name: 'AutoOntology',
  description:
    'Connector for NVIDIA AutoOntology semantic layer and natural-language analytics service.',
});
