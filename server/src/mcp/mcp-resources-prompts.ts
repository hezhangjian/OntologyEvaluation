import { listConnectors } from '../connectors/registry.js';
import { getDataset, listDatasets } from '../datasets/dataset-store.js';
import { loadDatasetDocumentsWithContent } from '../datasets/document-store.js';
import { listAllDatasetQaPairs } from '../datasets/qa-pair-store.js';
import { getReport, listReports } from '../reports/report-store.js';
import { getSystemHealth } from '../system/health.js';
import type { McpContext } from './mcp-tool-handlers.js';

export interface McpResourceEntry {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export interface McpPromptDefinition {
  name: string;
  description: string;
  arguments: Array<{
    name: string;
    description: string;
    required: boolean;
  }>;
}

export const MCP_PROMPTS: readonly McpPromptDefinition[] = [
  {
    name: 'evaluate_ontology_before_after',
    description:
      'Guided workflow for an AI agent to run a blind Before-Modeling vs. After-Modeling ontology evaluation on a dataset and seal the comparison report.',
    arguments: [
      {
        name: 'datasetId',
        description: 'Dataset ID to evaluate (from list_datasets).',
        required: true,
      },
      {
        name: 'platformName',
        description:
          'Name of the ontology platform or modeling workflow under test.',
        required: false,
      },
    ],
  },
  {
    name: 'audit_report_regressions',
    description:
      'Guided workflow to inspect regressed or unresolved cases in a sealed report and propose concrete ontology schema/modeling improvements.',
    arguments: [
      {
        name: 'reportId',
        description: 'Report ID to audit (from list_reports).',
        required: true,
      },
    ],
  },
  {
    name: 'improve_ontology_quality',
    description:
      'Guided workflow to diagnose SHACL/structural ontology issues and produce a remediated ontology diff.',
    arguments: [
      {
        name: 'datasetId',
        description: 'Dataset ID containing source ontology/schema documents.',
        required: true,
      },
    ],
  },
];

export function listMcpResources(ctx: McpContext): McpResourceEntry[] {
  const resources: McpResourceEntry[] = [
    {
      uri: 'ontology://system/health',
      name: 'System Health & Runtime Status',
      description:
        'Live SQLite storage metrics, Node.js runtime info, active judge mode, and workspace entity counts.',
      mimeType: 'application/json',
    },
    {
      uri: 'ontology://connectors',
      name: 'Built-in Connectors Index',
      description:
        'Registered built-in Connectors (autoontology, dataarts, semantica, http).',
      mimeType: 'application/json',
    },
    {
      uri: 'ontology://datasets',
      name: 'Evaluation Datasets Index',
      description: 'Paginated index of registered evaluation datasets.',
      mimeType: 'application/json',
    },
    {
      uri: 'ontology://reports',
      name: 'Sealed Comparison Reports Index',
      description: 'Paginated index of Before vs. After comparison reports.',
      mimeType: 'application/json',
    },
  ];

  const datasets = listDatasets(ctx.db, 30, 0).items ?? [];
  for (const ds of datasets) {
    if (!ds.id) continue;
    resources.push({
      uri: `ontology://datasets/${ds.id}`,
      name: `Dataset: ${ds.name || ds.id}`,
      description: `${ds.documentCount ?? 0} document(s), ${ds.qaPairCount ?? 0} QA pair(s).`,
      mimeType: 'application/json',
    });
  }

  const reports = listReports(ctx.db, 30, 0).items ?? [];
  for (const rpt of reports) {
    if (!rpt.id) continue;
    resources.push({
      uri: `ontology://reports/${rpt.id}`,
      name: `Report: ${rpt.name || rpt.id}`,
      description: `${rpt.platformName || 'Platform'} on ${rpt.datasetName || 'Dataset'} (After ${((rpt.summary?.afterAccuracy ?? 0) * 100).toFixed(1)}%).`,
      mimeType: 'application/json',
    });
  }

  return resources;
}

export function readMcpResource(
  ctx: McpContext,
  uri: string,
): {
  uri: string;
  mimeType: string;
  text: string;
} {
  const clean = uri.trim();
  if (clean === 'ontology://system/health') {
    return {
      uri: clean,
      mimeType: 'application/json',
      text: JSON.stringify(getSystemHealth(ctx.db, ctx.dbPath), null, 2),
    };
  }
  if (clean === 'ontology://connectors') {
    return {
      uri: clean,
      mimeType: 'application/json',
      text: JSON.stringify(listConnectors(50, 0), null, 2),
    };
  }
  if (clean === 'ontology://datasets') {
    return {
      uri: clean,
      mimeType: 'application/json',
      text: JSON.stringify(listDatasets(ctx.db, 50, 0), null, 2),
    };
  }
  if (clean === 'ontology://reports') {
    return {
      uri: clean,
      mimeType: 'application/json',
      text: JSON.stringify(listReports(ctx.db, 50, 0), null, 2),
    };
  }
  if (clean.startsWith('ontology://datasets/')) {
    const datasetId = clean.slice('ontology://datasets/'.length).trim();
    const ds = getDataset(ctx.db, datasetId);
    if (!ds) {
      throw new Error(`Dataset '${datasetId}' was not found.`);
    }
    const loadedDocs = loadDatasetDocumentsWithContent(
      ctx.db,
      ctx.storageDir,
      datasetId,
    );
    const qaPairs = listAllDatasetQaPairs(ctx.db, datasetId);
    const payload = {
      datasetId: ds.id,
      name: ds.name,
      description: ds.description,
      documents: loadedDocs.map(({ document, contentText }) => ({
        id: document.id,
        fileName: document.fileName,
        mimeType: document.mimeType,
        sizeBytes: document.sizeBytes,
        content: contentText ?? null,
      })),
      // Never leak reference answers in blind resource reads
      qaPairs: qaPairs.map((qa) => ({
        id: qa.id,
        question: qa.question,
        category: qa.category,
        difficulty: qa.difficulty,
        tags: qa.tags,
      })),
    };
    return {
      uri: clean,
      mimeType: 'application/json',
      text: JSON.stringify(payload, null, 2),
    };
  }
  if (clean.startsWith('ontology://reports/')) {
    const reportId = clean.slice('ontology://reports/'.length).trim();
    const rpt = getReport(ctx.db, reportId);
    return {
      uri: clean,
      mimeType: 'application/json',
      text: JSON.stringify(rpt, null, 2),
    };
  }

  throw new Error(`Unknown MCP resource URI '${clean}'.`);
}

export function getMcpPrompt(
  promptName: string,
  args: Record<string, unknown>,
): {
  description: string;
  messages: Array<{ role: 'user'; content: { type: 'text'; text: string } }>;
} {
  if (promptName === 'evaluate_ontology_before_after') {
    const datasetId = String(args.datasetId ?? '').trim();
    if (!datasetId) {
      throw new Error("Prompt argument 'datasetId' is required.");
    }
    const platformName =
      String(args.platformName ?? '').trim() || 'Ontology Platform';
    return {
      description:
        'Execute Before-Modeling vs. After-Modeling ontology evaluation.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `You are evaluating '${platformName}' on dataset '${datasetId}'.`,
              'Follow these steps strictly:',
              `1. Call get_dataset_context({ datasetId: "${datasetId}", includeAnswers: false }) to fetch raw source documents and blind evaluation QA pairs.`,
              '2. Stage 1 (Before Modeling): Answer every question using ONLY raw source text without ontology construction.',
              '3. Stage 2 (Ontology Modeling): Construct entities, attributes, relations, and cross-table joins from the source documents (exporting W3C Turtle/JSON-LD if available); optionally validate structural quality with analyze_ontology and record a concise modelingSummary.',
              '4. Stage 3 (After Modeling): Answer every question again using your constructed ontology model.',
              `5. Call write_report with datasetId="${datasetId}", platformName="${platformName}", modelingSummary, optional ontologyFileName/ontologyText, and items=[{ qaPairId, beforeAnswer, afterAnswer }].`,
            ].join('\n'),
          },
        },
      ],
    };
  }

  if (promptName === 'audit_report_regressions') {
    const reportId = String(args.reportId ?? '').trim();
    if (!reportId) {
      throw new Error("Prompt argument 'reportId' is required.");
    }
    return {
      description: 'Audit regressed and unresolved cases in a sealed report.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Inspect report '${reportId}' by calling get_report({ reportId: "${reportId}" }).`,
              "Identify every item where change === 'regressed' or afterStatus !== 'correct'.",
              'For each failing case, diagnose whether the failure stems from:',
              '(a) missing ontology entity/attribute/relation,',
              '(b) incorrect join or reasoning path, or',
              '(c) grading false negative (if so, call review_report_item with a clear reviewNote).',
              'Summarize prioritized ontology modeling fixes.',
            ].join('\n'),
          },
        },
      ],
    };
  }

  if (promptName === 'improve_ontology_quality') {
    const datasetId = String(args.datasetId ?? '').trim();
    if (!datasetId) {
      throw new Error("Prompt argument 'datasetId' is required.");
    }
    return {
      description:
        'Audit ontology structural health and produce a remediated Turtle diff.',
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: [
              `Improve the ontology structural quality for dataset '${datasetId}'.`,
              'Follow these steps:',
              `1. Call get_dataset_context({ datasetId: "${datasetId}" }) to inspect uploaded documents and QA pairs.`,
              '2. Inspect existing ontology artifacts via analyze_ontology (or synthesize a baseline draft via synthesize_dataset_ontology if only CSV documents exist).',
              '3. Propose a remediated W3C Turtle ontology fixing missing rdfs:comment annotations, orphan concepts, missing domain/range axioms, or cycles.',
              '4. Verify improvement via diff_ontologies comparing the original and remediated Turtle, and report the qualityScore delta.',
            ].join('\n'),
          },
        },
      ],
    };
  }

  throw new Error(`Unknown MCP prompt '${promptName}'.`);
}
