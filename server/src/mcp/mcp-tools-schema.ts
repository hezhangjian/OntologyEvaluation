export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: 'write_report',
    description:
      'Writes or updates a Before-Modeling vs. After-Modeling comparison report in OntologyEvaluation. ' +
      'Supports standalone one-shot reports (pass question, answer, beforeAnswer, afterAnswer in each item) ' +
      'or reports bound to an existing datasetId. Automatically grades answers (using blind LLM-as-Judge semantic grading when enabled, or deterministic text grading otherwise) unless explicit beforeStatus/afterStatus overrides are provided.',
    inputSchema: {
      type: 'object',
      required: ['name', 'items'],
      properties: {
        name: {
          type: 'string',
          description: "Report title (e.g. 'Sales Order Ontology V2 Eval').",
        },
        platformName: {
          type: 'string',
          description:
            "Name of the evaluated ontology platform (e.g. 'DataArts Ontology').",
        },
        platformId: {
          type: 'string',
          description: 'Optional registered platform ID.',
        },
        connectorId: {
          type: 'string',
          enum: ['autoontology', 'dataarts', 'semantica', 'http'],
          description:
            'Optional built-in connector identifier associated with the evaluated platform.',
        },
        datasetId: {
          type: 'string',
          description:
            'Optional existing dataset ID to match QA pairs and source documents against.',
        },
        datasetName: {
          type: 'string',
          description:
            'Optional dataset display name when writing a standalone report without datasetId.',
        },
        modelingSummary: {
          type: 'string',
          description:
            'Optional summary of what ontology was constructed (e.g. entity classes, attributes, relations).',
        },
        ontologyText: {
          type: 'string',
          description:
            'Optional generated ontology or schema text (Turtle, OWL/RDF-XML, JSON-LD, or SQL DDL) attached to the report for graph inspection and diffing.',
        },
        ontologyFileName: {
          type: 'string',
          description:
            "Optional file name for ontologyText (e.g. 'sales-ontology.ttl').",
        },
        sourceDocumentNames: {
          type: 'array',
          description:
            'Optional list of source document file names used for modeling in standalone mode.',
          items: { type: 'string' },
        },
        items: {
          type: 'array',
          minItems: 1,
          description:
            'Question-by-question before-modeling and after-modeling answers.',
          items: {
            type: 'object',
            properties: {
              qaPairId: {
                type: 'string',
                description:
                  'Dataset QA pair ID (when bound to datasetId/evaluationId).',
              },
              question: {
                type: 'string',
                description:
                  'Evaluation question text (required for standalone reports).',
              },
              answer: {
                type: 'string',
                description:
                  'Reference ground-truth answer (auto-loaded if bound to a dataset).',
              },
              beforeAnswer: {
                type: 'string',
                description:
                  'Answer produced BEFORE ontology modeling (baseline).',
              },
              afterAnswer: {
                type: 'string',
                description: 'Answer produced AFTER ontology modeling.',
              },
              beforeStatus: {
                type: 'string',
                enum: ['correct', 'partial', 'wrong'],
                description:
                  'Optional explicit judgment override for beforeAnswer.',
              },
              afterStatus: {
                type: 'string',
                enum: ['correct', 'partial', 'wrong'],
                description:
                  'Optional explicit judgment override for afterAnswer.',
              },
              beforeScore: {
                type: 'number',
                minimum: 0,
                maximum: 1,
                description:
                  'Optional numeric score override (0..1) for beforeAnswer.',
              },
              afterScore: {
                type: 'number',
                minimum: 0,
                maximum: 1,
                description:
                  'Optional numeric score override (0..1) for afterAnswer.',
              },
            },
          },
        },
      },
    },
  },
  {
    name: 'list_datasets',
    description:
      'Lists available evaluation datasets in OntologyEvaluation with document counts and QA pair counts.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        offset: { type: 'integer', minimum: 0, default: 0 },
        q: { type: 'string', description: 'Optional search substring.' },
      },
    },
  },
  {
    name: 'get_dataset_context',
    description:
      "Gets a dataset's uploaded source documents (including inline text content) and evaluation QA pairs so an agent can execute before-modeling and after-modeling tests.",
    inputSchema: {
      type: 'object',
      required: ['datasetId'],
      properties: {
        datasetId: {
          type: 'string',
          description: "Dataset identifier (e.g. 'ds_xxxx').",
        },
        includeAnswers: {
          type: 'boolean',
          default: false,
          description:
            'Set false during blind QA generation; set true only when inspecting reference ground truth for grading.',
        },
      },
    },
  },
  {
    name: 'create_dataset',
    description:
      'Creates a new dataset via MCP with optional inline text documents and evaluation QA pairs.',
    inputSchema: {
      type: 'object',
      required: ['name'],
      properties: {
        name: { type: 'string', description: 'Dataset name.' },
        description: {
          type: 'string',
          description: 'Optional dataset description.',
        },
        documents: {
          type: 'array',
          description: 'Optional inline text source documents to upload.',
          items: {
            type: 'object',
            required: ['fileName', 'content'],
            properties: {
              fileName: { type: 'string' },
              content: { type: 'string' },
            },
          },
        },
        qaPairs: {
          type: 'array',
          description: 'Optional evaluation QA pairs with reference answers.',
          items: {
            type: 'object',
            required: ['question', 'answer'],
            properties: {
              question: { type: 'string' },
              answer: { type: 'string' },
              category: { type: 'string' },
              difficulty: {
                type: 'string',
                enum: ['easy', 'medium', 'hard'],
              },
              tags: {
                type: 'array',
                items: { type: 'string' },
              },
              gradingRubric: { type: 'string' },
            },
          },
        },
      },
    },
  },
  {
    name: 'seed_sample_dataset',
    description:
      "Creates a pre-populated built-in sample dataset ('sales_orders', 'x200_weld', 'supply_chain', 'healthcare_clinical', 'financial_risk', or 'data_governance') with source documents, schemas/ontologies, and rich evaluation QA pairs.",
    inputSchema: {
      type: 'object',
      required: ['template'],
      properties: {
        template: {
          type: 'string',
          enum: [
            'sales_orders',
            'x200_weld',
            'supply_chain',
            'healthcare_clinical',
            'financial_risk',
            'data_governance',
          ],
        },
        name: {
          type: 'string',
          description: 'Optional custom dataset name override.',
        },
      },
    },
  },
  {
    name: 'generate_dataset_qa_pairs',
    description:
      "Deterministically synthesizes grounded cross-table CSV join, numeric aggregation, lookup, and ontology hierarchy competency QA pairs from a dataset's uploaded documents.",
    inputSchema: {
      type: 'object',
      required: ['datasetId'],
      properties: {
        datasetId: { type: 'string' },
        maxCount: {
          type: 'integer',
          description:
            'Maximum number of QA pairs to generate (1–30, default 10).',
        },
        dryRun: {
          type: 'boolean',
          description:
            'If true (default), previews generated QA pairs without persisting them to the dataset.',
        },
      },
    },
  },
  {
    name: 'synthesize_dataset_ontology',
    description:
      "Deterministically synthesizes a draft W3C Turtle (.ttl) ontology with owl:Class, owl:DatatypeProperty, and cross-table owl:ObjectProperty foreign-key links from a dataset's CSV documents, optionally saving it to the dataset.",
    inputSchema: {
      type: 'object',
      required: ['datasetId'],
      properties: {
        datasetId: { type: 'string' },
        fileName: { type: 'string' },
        saveToDataset: { type: 'boolean', default: false },
      },
    },
  },
  {
    name: 'list_dataset_snapshots',
    description:
      'Lists immutable version snapshots archived for a benchmark dataset.',
    inputSchema: {
      type: 'object',
      required: ['datasetId'],
      properties: {
        datasetId: { type: 'string' },
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        offset: { type: 'integer', minimum: 0, default: 0 },
      },
    },
  },
  {
    name: 'create_dataset_snapshot',
    description:
      "Creates an immutable version snapshot of a dataset's current QA pairs and document manifest before editing or running new experiments.",
    inputSchema: {
      type: 'object',
      required: ['datasetId', 'label'],
      properties: {
        datasetId: { type: 'string' },
        label: {
          type: 'string',
          description: "Snapshot label (e.g. 'v1.0-frozen').",
        },
        notes: { type: 'string' },
      },
    },
  },
  {
    name: 'list_connectors',
    description:
      'Lists built-in platform Connectors (autoontology, dataarts, semantica, http) available for binding and automated evaluation.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        offset: { type: 'integer', minimum: 0, default: 0 },
      },
    },
  },
  {
    name: 'list_platforms',
    description:
      'Lists registered ontology platforms and their bound Connector configurations.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        offset: { type: 'integer', minimum: 0, default: 0 },
        q: { type: 'string', description: 'Optional search substring.' },
      },
    },
  },
  {
    name: 'list_reports',
    description:
      'Lists Before-Modeling vs. After-Modeling comparison reports with summary accuracy metrics.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
        offset: { type: 'integer', minimum: 0, default: 0 },
        q: { type: 'string', description: 'Optional search substring.' },
      },
    },
  },
  {
    name: 'get_report',
    description:
      'Gets full details of a Before-Modeling vs. After-Modeling report including summary scorecard and per-item comparison results.',
    inputSchema: {
      type: 'object',
      required: ['reportId'],
      properties: {
        reportId: {
          type: 'string',
          description: "Report identifier (e.g. 'rpt_xxxx').",
        },
      },
    },
  },
  {
    name: 'compare_reports',
    description:
      'Compares two or more Reports side by side across overall accuracy/uplift metrics and aligned evaluation questions.',
    inputSchema: {
      type: 'object',
      required: ['reportIds'],
      properties: {
        reportIds: {
          type: 'array',
          minItems: 2,
          maxItems: 6,
          items: { type: 'string' },
          description:
            'Ordered list of report IDs; the first report is used as the baseline.',
        },
      },
    },
  },
  {
    name: 'regrade_report',
    description:
      'Regrades an existing report using the active LLM-as-Judge or deterministic text grading configuration, optionally retrying only fallback items.',
    inputSchema: {
      type: 'object',
      required: ['reportId'],
      properties: {
        reportId: {
          type: 'string',
          description: "Report identifier (e.g. 'rpt_xxxx').",
        },
        onlyFallback: { type: 'boolean', default: false },
        preserveHumanReviewed: { type: 'boolean', default: true },
      },
    },
  },
  {
    name: 'review_report_item',
    description:
      'Applies a human/auditor verdict override and review note to a specific QA pair item in a report and recalculates summary metrics.',
    inputSchema: {
      type: 'object',
      required: ['reportId', 'qaPairId'],
      properties: {
        reportId: { type: 'string' },
        qaPairId: { type: 'string' },
        beforeStatus: {
          type: 'string',
          enum: ['correct', 'partial', 'wrong'],
        },
        beforeScore: { type: 'number', minimum: 0, maximum: 1 },
        afterStatus: {
          type: 'string',
          enum: ['correct', 'partial', 'wrong'],
        },
        afterScore: { type: 'number', minimum: 0, maximum: 1 },
        reviewNote: { type: 'string' },
      },
    },
  },
  {
    name: 'create_failure_dataset_from_report',
    description:
      'Spins off failing or regressed QA pairs from an evaluation report into a brand-new focused hard-case regression dataset, preserving source documents, categories, difficulties, tags, and grading rubrics.',
    inputSchema: {
      type: 'object',
      required: ['reportId'],
      properties: {
        reportId: {
          type: 'string',
          description: "Source report identifier (e.g. 'rpt_xxxx').",
        },
        name: {
          type: 'string',
          description: 'Optional custom name (max 32 chars).',
        },
        mode: {
          type: 'string',
          enum: ['failed_after', 'regressed', 'all_non_correct'],
          default: 'failed_after',
        },
        qaPairIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional subset of qaPairIds to include.',
        },
        includeSourceDocuments: {
          type: 'boolean',
          default: true,
        },
      },
    },
  },
  {
    name: 'analyze_ontology',
    description:
      'Analyzes Turtle (.ttl), OWL/RDF-XML (.owl/.rdf), JSON-LD, or SQL DDL content and returns structural quality metrics, graph nodes/edges, and SHACL-inspired diagnostics.',
    inputSchema: {
      type: 'object',
      required: ['content'],
      properties: {
        content: {
          type: 'string',
          description: 'Raw ontology or schema text content.',
        },
        fileName: {
          type: 'string',
          description:
            "Optional file name hint (e.g. 'ontology.ttl', 'schema.sql').",
        },
        format: {
          type: 'string',
          enum: ['turtle', 'rdf_xml', 'json_ld', 'sql_ddl'],
        },
      },
    },
  },
  {
    name: 'diff_ontologies',
    description:
      'Structurally compares two ontology or SQL DDL documents (base vs candidate) and returns added/removed classes, relations, and quality score deltas.',
    inputSchema: {
      type: 'object',
      required: ['baseContent', 'candidateContent'],
      properties: {
        baseContent: { type: 'string' },
        baseFileName: { type: 'string' },
        candidateContent: { type: 'string' },
        candidateFileName: { type: 'string' },
      },
    },
  },
  {
    name: 'get_analytics_overview',
    description:
      'Returns workspace-wide analytics overview across all archived reports: accuracy trend, platform benchmark matrix, global category/difficulty breakdown, and top hardest recurring questions.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'get_system_health',
    description:
      'Returns live workspace diagnostics including SQLite record counts, active LLM/Judge configuration status, uptime, and mock connector availability.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];
