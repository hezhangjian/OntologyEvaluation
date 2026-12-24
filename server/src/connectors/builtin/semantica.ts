import {
  extractDatasetModelingInputs,
  formatDatasetModelingContext,
} from '../../datasets/document-text.js';
import { safeOutboundFetch } from '../../shared/url-guard.js';
import { probeHttpEndpoint } from '../http-transport.js';
import {
  defineConnector,
  type ConnectorBuildResult,
  type ConnectorTaskContext,
} from '../sdk.js';

export interface SemanticaConnectorConfig {
  baseUrl: string;
  apiKey: string;
}

function coerceSemanticaConfig(raw: unknown): SemanticaConnectorConfig {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Missing Semantica connector configuration.');
  }
  const cfg = raw as Partial<SemanticaConnectorConfig>;
  const baseUrl = (cfg.baseUrl ?? '').trim().replace(/\/+$/, '');
  if (!baseUrl) {
    throw new Error('Semantica connector requires baseUrl.');
  }
  return {
    baseUrl,
    apiKey: (cfg.apiKey ?? '').trim(),
  };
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

  async prepareData(ctx: ConnectorTaskContext): Promise<void> {
    if (!ctx.db || !ctx.storageDir) {
      return;
    }
    const inputs = await extractDatasetModelingInputs({
      db: ctx.db,
      storageDir: ctx.storageDir,
      datasetId: ctx.datasetId,
      inspector: ctx.dataSourceInspector,
    });
    if (inputs.documents.length === 0 && inputs.tables.length === 0) {
      throw new Error(
        'Dataset has no readable documents or bound tables for Semantica.',
      );
    }
    const totalChars = inputs.documents.reduce(
      (acc, d) => acc + d.text.length,
      0,
    );
    ctx.reportProgress(
      `Prepared ${inputs.documents.length} document(s) (${totalChars} chars) for Semantica OntologyEngine.`,
    );
  },

  async buildOntology(
    ctx: ConnectorTaskContext,
  ): Promise<ConnectorBuildResult> {
    if (!ctx.db || !ctx.storageDir) {
      throw new Error(
        'Database and storage context are required for Semantica modeling.',
      );
    }
    const config = coerceSemanticaConfig(ctx.config);
    const inputs = await extractDatasetModelingInputs({
      db: ctx.db,
      storageDir: ctx.storageDir,
      datasetId: ctx.datasetId,
      inspector: ctx.dataSourceInspector,
    });
    const combinedText = formatDatasetModelingContext(inputs);
    const fetchFn = ctx.fetchImpl ?? globalThis.fetch;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
    };

    ctx.reportProgress(
      `Submitting ${inputs.documents.length} document(s) to Semantica (${config.baseUrl})...`,
    );

    const buildRes = await safeOutboundFetch(
      `${config.baseUrl}/api/ontology/build`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          name: inputs.datasetName,
          description: inputs.datasetDescription,
          text: combinedText,
          documents: inputs.documents.map((d) => ({
            fileName: d.fileName,
            mimeType: d.mimeType,
            pageCount: d.pageCount,
            text: d.text,
          })),
        }),
        signal: ctx.signal,
      },
      fetchFn,
    );

    if (buildRes.ok) {
      const data = (await buildRes.json()) as {
        ontologyFileName?: string;
        ontologyText?: string;
        modelingSummary?: string;
      };
      if (!data.ontologyText?.trim()) {
        throw new Error('Semantica returned an empty ontology artifact.');
      }
      if (data.modelingSummary) {
        ctx.reportProgress(data.modelingSummary);
      }
      return {
        ontologyFileName: data.ontologyFileName || 'semantica-ontology.ttl',
        ontologyText: data.ontologyText,
        modelingSummary:
          data.modelingSummary ||
          'Generated OWL/Turtle ontology via Semantica OntologyEngine.',
      };
    }

    const errBody = await buildRes.text().catch(() => '');
    throw new Error(
      `Semantica endpoint returned HTTP ${buildRes.status}${
        errBody ? `: ${errBody.slice(0, 240)}` : '.'
      }`,
    );
  },
});
