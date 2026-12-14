import {
  executeHttpProtocolEvaluation,
  type HttpTransportConfig,
  probeHttpEndpoint,
} from '../http-transport.js';
import { defineConnector } from '../sdk.js';

export const httpConnector = defineConnector<HttpTransportConfig>({
  id: 'http',
  name: 'HTTP Protocol',
  description:
    'Generic HTTP connector supporting synchronous (/evaluate), staged (/before, /model, /after), and asynchronous (/tasks) ontology adapters.',
  supportsAutomatedRun: true,
  probeConnection: (config, fetchImpl) => probeHttpEndpoint(config, fetchImpl),
  executeEvaluation: (config, pkg, callbacks, fetchImpl) =>
    executeHttpProtocolEvaluation(config, pkg, callbacks, fetchImpl),
});
