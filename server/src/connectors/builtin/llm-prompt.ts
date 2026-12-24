import { LlmProvider } from '@ontology-evaluation/api/types';
import {
  extractDatasetModelingInputs,
  formatDatasetModelingContext,
} from '../../datasets/document-text.js';
import {
  callLlmCompletion,
  parseJsonFromModelOutput,
} from '../../settings/llm-client.js';
import {
  fetchLlmModels,
  UpstreamLlmModelsError,
} from '../../settings/llm-models.js';
import {
  defineConnector,
  type ConnectorBuildResult,
  type ConnectorProbeResult,
  type ConnectorTaskContext,
} from '../sdk.js';

export interface LlmPromptConnectorConfig {
  provider: LlmProvider;
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: number;
  timeoutSeconds: number;
  systemPrompt: string;
}

/**
 * Connector-private ontology intermediate representation.
 * Kept strictly local to llm-prompt and compiled directly to OWL/Turtle.
 */
interface LocalOntologyClassIr {
  id: string;
  label: string;
  parentId?: string;
  description: string;
  sourceRef?: string;
}

interface LocalOntologyAttributeIr {
  id: string;
  label: string;
  domain: string;
  dataType: string;
  required?: boolean;
  constraint?: string;
  description: string;
}

interface LocalOntologyRelationIr {
  id: string;
  label: string;
  domain: string;
  range: string;
  cardinality?: string;
  description: string;
}

interface LocalPromptOntologyIr {
  ontologyName: string;
  domainSummary: string;
  classes: LocalOntologyClassIr[];
  attributes: LocalOntologyAttributeIr[];
  relations: LocalOntologyRelationIr[];
}

export const DEFAULT_LLM_PROMPT_SYSTEM_PROMPT = [
  'You are a senior Enterprise Ontology Architect.',
  'Given reference business documents and/or relational table schemas, construct a comprehensive, domain-faithful OWL/RDFS ontology purely from the provided materials.',
  '',
  'Modeling rules:',
  '1. Identify core domain Classes (actors/parties, business documents/orders/schedules, products/materials/assets/tooling, processes/events/inspections, obligations/warranties/remedies, standards/annexes, financial/legal constructs). Use PascalCase ASCII identifiers for `id` and clear bilingual or original-language names for `label`.',
  '2. Establish clean taxonomic `parentId` hierarchy where natural (never create cycles).',
  '3. Capture rich Datatype `attributes` on classes using camelCase ASCII `id`. IMPORTANT: preserve exact quantitative thresholds, deadlines, durations, percentages, unit rates/currencies, notice periods, target codes, and normative conditions from the source text in `constraint` and `description` so no critical domain rule is lost.',
  '4. Capture directed Object `relations` between classes using camelCase ASCII `id`, specifying `domain` (source class id), `range` (target class id), `cardinality` ("1:1", "1:N", "N:1", or "M:N"), and exact trigger/governance conditions in `description`.',
  '5. Never hallucinate tables, columns, or clauses absent from the input; cite source section/clause or table names in `sourceRef` / `description`.',
  '',
  'Return ONLY a valid JSON object matching this exact structure:',
  '{',
  '  "ontologyName": "ConcisePascalCaseOntologyName",',
  '  "domainSummary": "2-4 sentences summarizing domain scope, core entity clusters, and key business rules modeled.",',
  '  "classes": [',
  '    { "id": "ClassId", "label": "Display Label", "parentId": "OptionalParentClassId", "description": "Precise domain definition and key rules", "sourceRef": "Clause / Document / Table reference" }',
  '  ],',
  '  "attributes": [',
  '    { "id": "attributeId", "label": "Display Label", "domain": "ClassId", "dataType": "string|integer|decimal|boolean|date|datetime", "required": true, "constraint": "Exact threshold, deadline, formula, or enum rule", "description": "Attribute semantics and clause/column source" }',
  '  ],',
  '  "relations": [',
  '    { "id": "relationId", "label": "Display Label", "domain": "SourceClassId", "range": "TargetClassId", "cardinality": "1:N", "description": "Relationship semantics, obligation, and source clause/FK" }',
  '  ]',
  '}',
].join('\n');

function sanitizeLocalIdentifier(raw: string, fallbackPrefix: string, index: number): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) {
    return `${fallbackPrefix}_${index + 1}`;
  }
  if (/^[0-9]/.test(cleaned)) {
    return `${fallbackPrefix}_${cleaned}`;
  }
  return cleaned;
}

function escapeTurtleLiteral(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\r/g, '')
    .replace(/\n/g, '\\n');
}

function mapToXsdType(rawType: string): string {
  const lower = rawType.trim().toLowerCase();
  if (lower === 'int' || lower === 'integer' || lower === 'long') {
    return 'xsd:integer';
  }
  if (
    lower === 'decimal' ||
    lower === 'float' ||
    lower === 'double' ||
    lower === 'number' ||
    lower === 'numeric'
  ) {
    return 'xsd:decimal';
  }
  if (lower === 'bool' || lower === 'boolean') {
    return 'xsd:boolean';
  }
  if (lower === 'date') {
    return 'xsd:date';
  }
  if (lower === 'datetime' || lower === 'timestamp') {
    return 'xsd:dateTime';
  }
  return 'xsd:string';
}

function normalizeModelPayloadToLocalIr(
  payload: unknown,
  fallbackName: string,
): LocalPromptOntologyIr {
  if (!payload || typeof payload !== 'object') {
    throw new Error('LLM output did not contain a JSON ontology object.');
  }
  const obj = payload as Record<string, unknown>;
  const rawClasses = Array.isArray(obj.classes)
    ? obj.classes
    : Array.isArray(obj.entities)
      ? obj.entities
      : [];
  const rawAttributes = Array.isArray(obj.attributes)
    ? obj.attributes
    : Array.isArray(obj.datatypeProperties)
      ? obj.datatypeProperties
      : [];
  const rawRelations = Array.isArray(obj.relations)
    ? obj.relations
    : Array.isArray(obj.relationships)
      ? obj.relationships
      : Array.isArray(obj.objectProperties)
        ? obj.objectProperties
        : [];

  const classes: LocalOntologyClassIr[] = [];
  const seenClassIds = new Set<string>();
  const rawToCleanClassId = new Map<string, string>();

  for (let i = 0; i < rawClasses.length; i += 1) {
    const item = rawClasses[i];
    if (!item || typeof item !== 'object') {
      continue;
    }
    const rec = item as Record<string, unknown>;
    const rawId = String(rec.id ?? rec.name ?? '').trim();
    const id = sanitizeLocalIdentifier(rawId, 'Class', i);
    if (seenClassIds.has(id)) {
      continue;
    }
    seenClassIds.add(id);
    if (rawId) {
      rawToCleanClassId.set(rawId, id);
    }
    rawToCleanClassId.set(id, id);

    const label = String(rec.label ?? rec.displayName ?? (rawId || id)).trim();
    const parentRaw = String(rec.parentId ?? rec.parent ?? '').trim();
    const description = String(
      rec.description ?? rec.comment ?? rec.definition ?? '',
    ).trim();
    const sourceRef = String(rec.sourceRef ?? rec.source ?? '').trim();

    classes.push({
      id,
      label: label || id,
      ...(parentRaw ? { parentId: parentRaw } : {}),
      description,
      ...(sourceRef ? { sourceRef } : {}),
    });
  }

  const resolveClassRef = (ref: string): string => {
    const trimmed = ref.trim();
    if (!trimmed) {
      return '';
    }
    const mapped = rawToCleanClassId.get(trimmed);
    if (mapped) {
      return mapped;
    }
    const sanitized = sanitizeLocalIdentifier(trimmed, 'Class', 0);
    if (seenClassIds.has(sanitized)) {
      return sanitized;
    }
    return '';
  };

  for (const cls of classes) {
    if (cls.parentId) {
      const resolvedParent = resolveClassRef(cls.parentId);
      if (resolvedParent && resolvedParent !== cls.id) {
        cls.parentId = resolvedParent;
      } else {
        delete cls.parentId;
      }
    }
  }

  const attributes: LocalOntologyAttributeIr[] = [];
  const seenAttrIds = new Set<string>();
  for (let i = 0; i < rawAttributes.length; i += 1) {
    const item = rawAttributes[i];
    if (!item || typeof item !== 'object') {
      continue;
    }
    const rec = item as Record<string, unknown>;
    const rawId = String(rec.id ?? rec.name ?? '').trim();
    const domain = resolveClassRef(String(rec.domain ?? rec.classId ?? ''));
    const baseId = sanitizeLocalIdentifier(rawId, 'attr', i);
    const id = seenAttrIds.has(baseId) && domain
      ? sanitizeLocalIdentifier(`${domain}_${baseId}`, 'attr', i)
      : baseId;
    if (seenAttrIds.has(id)) {
      continue;
    }
    seenAttrIds.add(id);

    attributes.push({
      id,
      label: String(rec.label ?? (rawId || id)).trim() || id,
      domain,
      dataType: String(rec.dataType ?? rec.type ?? 'string'),
      required: Boolean(rec.required),
      constraint: String(rec.constraint ?? rec.rule ?? '').trim() || undefined,
      description: String(rec.description ?? rec.comment ?? '').trim(),
    });
  }

  const relations: LocalOntologyRelationIr[] = [];
  const seenRelIds = new Set<string>();
  for (let i = 0; i < rawRelations.length; i += 1) {
    const item = rawRelations[i];
    if (!item || typeof item !== 'object') {
      continue;
    }
    const rec = item as Record<string, unknown>;
    const rawId = String(rec.id ?? rec.name ?? '').trim();
    const domain = resolveClassRef(
      String(rec.domain ?? rec.source ?? rec.from ?? ''),
    );
    const range = resolveClassRef(
      String(rec.range ?? rec.target ?? rec.to ?? ''),
    );
    const baseId = sanitizeLocalIdentifier(rawId, 'rel', i);
    const id = seenRelIds.has(baseId) && domain
      ? sanitizeLocalIdentifier(`${domain}_${baseId}`, 'rel', i)
      : baseId;
    if (seenRelIds.has(id)) {
      continue;
    }
    seenRelIds.add(id);

    relations.push({
      id,
      label: String(rec.label ?? (rawId || id)).trim() || id,
      domain,
      range,
      cardinality: String(rec.cardinality ?? '').trim() || undefined,
      description: String(rec.description ?? rec.comment ?? '').trim(),
    });
  }

  if (classes.length === 0) {
    throw new Error('LLM ontology response contained zero valid classes.');
  }

  const ontologyName =
    sanitizeLocalIdentifier(
      String(obj.ontologyName ?? obj.name ?? fallbackName),
      'GeneratedOntology',
      0,
    ) || 'GeneratedOntology';
  const domainSummary = String(
    obj.domainSummary ?? obj.summary ?? obj.description ?? '',
  ).trim();

  return {
    ontologyName,
    domainSummary,
    classes,
    attributes,
    relations,
  };
}

function compileLocalIrToTurtle(ir: LocalPromptOntologyIr): string {
  const lines: string[] = [
    '@prefix : <https://ontology-evaluation.local/llm-prompt#> .',
    '@prefix owl: <http://www.w3.org/2002/07/owl#> .',
    '@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .',
    '@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .',
    '@prefix skos: <http://www.w3.org/2004/02/skos/core#> .',
    '@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .',
    '',
    `:${ir.ontologyName} a owl:Ontology ;`,
    `    rdfs:label "${escapeTurtleLiteral(ir.ontologyName)}"${
      ir.domainSummary
        ? ` ;\n    rdfs:comment "${escapeTurtleLiteral(ir.domainSummary)}"`
        : ''
    } .`,
    '',
  ];

  for (const cls of ir.classes) {
    const statements: string[] = [
      `    rdfs:label "${escapeTurtleLiteral(cls.label)}"`,
    ];
    if (cls.parentId) {
      statements.push(`    rdfs:subClassOf :${cls.parentId}`);
    }
    const commentParts = [
      cls.description,
      cls.sourceRef ? `[Source: ${cls.sourceRef}]` : '',
    ].filter(Boolean);
    if (commentParts.length > 0) {
      statements.push(
        `    rdfs:comment "${escapeTurtleLiteral(commentParts.join(' '))}"`,
      );
    }
    lines.push(`:${cls.id} a owl:Class ;\n${statements.join(' ;\n')} .\n`);
  }

  for (const rel of ir.relations) {
    const statements: string[] = [
      `    rdfs:label "${escapeTurtleLiteral(rel.label)}"`,
    ];
    if (rel.domain) {
      statements.push(`    rdfs:domain :${rel.domain}`);
    }
    if (rel.range) {
      statements.push(`    rdfs:range :${rel.range}`);
    }
    const commentParts = [
      rel.cardinality ? `[Cardinality: ${rel.cardinality}]` : '',
      rel.description,
    ].filter(Boolean);
    if (commentParts.length > 0) {
      statements.push(
        `    rdfs:comment "${escapeTurtleLiteral(commentParts.join(' '))}"`,
      );
    }
    lines.push(
      `:${rel.id} a owl:ObjectProperty ;\n${statements.join(' ;\n')} .\n`,
    );
  }

  for (const attr of ir.attributes) {
    const statements: string[] = [
      `    rdfs:label "${escapeTurtleLiteral(attr.label)}"`,
    ];
    if (attr.domain) {
      statements.push(`    rdfs:domain :${attr.domain}`);
    }
    statements.push(`    rdfs:range ${mapToXsdType(attr.dataType)}`);
    const commentParts = [
      attr.required ? '[Required]' : '',
      attr.constraint ? `[Constraint: ${attr.constraint}]` : '',
      attr.description,
    ].filter(Boolean);
    if (commentParts.length > 0) {
      statements.push(
        `    rdfs:comment "${escapeTurtleLiteral(commentParts.join(' '))}"`,
      );
    }
    lines.push(
      `:${attr.id} a owl:DatatypeProperty ;\n${statements.join(' ;\n')} .\n`,
    );
  }

  return lines.join('\n');
}

function coerceConfig(raw: unknown): LlmPromptConnectorConfig {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Missing llm-prompt connector configuration.');
  }
  const cfg = raw as Partial<LlmPromptConnectorConfig>;
  const baseUrl = (cfg.baseUrl ?? '').trim();
  const model = (cfg.model ?? '').trim();
  if (!baseUrl || !model) {
    throw new Error(
      'llm-prompt connector requires both baseUrl and model to be configured.',
    );
  }
  return {
    provider: cfg.provider ?? LlmProvider['openai-compatible'],
    baseUrl,
    model,
    apiKey: (cfg.apiKey ?? '').trim(),
    temperature:
      typeof cfg.temperature === 'number' && Number.isFinite(cfg.temperature)
        ? cfg.temperature
        : 0.1,
    timeoutSeconds:
      typeof cfg.timeoutSeconds === 'number' &&
      Number.isFinite(cfg.timeoutSeconds)
        ? cfg.timeoutSeconds
        : 240,
    systemPrompt: (cfg.systemPrompt ?? '').trim(),
  };
}

async function probeLlmPromptEndpoint(
  config: LlmPromptConnectorConfig,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<ConnectorProbeResult> {
  const started = Date.now();
  try {
    if (fetchImpl === globalThis.fetch) {
      try {
        const models = await fetchLlmModels({
          provider: config.provider,
          baseUrl: config.baseUrl,
          apiKey: config.apiKey,
        });
        const latencyMs = Date.now() - started;
        const matched = models.some((m) => m.id === config.model);
        return {
          ok: true,
          latencyMs,
          message: matched
            ? `Connected to ${config.provider} (${config.model} verified, ${latencyMs} ms).`
            : `Connected to ${config.provider} (${models.length} models listed, target '${config.model}', ${latencyMs} ms).`,
        };
      } catch (err) {
        // Gateways such as Volcengine Ark often do not expose GET /models (HTTP 404);
        // fall through to a lightweight completion probe.
        if (
          err instanceof UpstreamLlmModelsError &&
          (err.upstreamStatus === 401 || err.upstreamStatus === 403)
        ) {
          return {
            ok: false,
            latencyMs: Date.now() - started,
            message: err.message,
          };
        }
      }
    }

    await callLlmCompletion(
      'Reply with OK.',
      'ping',
      {
        provider: config.provider,
        baseUrl: config.baseUrl,
        model: config.model,
        apiKey: config.apiKey,
        temperature: 0,
        timeoutSeconds: Math.min(20, Math.max(5, config.timeoutSeconds)),
      },
      fetchImpl,
      undefined,
      { maxTokens: 8, responseJson: false },
    );
    const latencyMs = Date.now() - started;
    return {
      ok: true,
      latencyMs,
      message: `Connected to ${config.model} via ${config.provider} (${latencyMs} ms).`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message:
        err instanceof Error
          ? err.message
          : 'Failed to connect to LLM endpoint.',
    };
  }
}

export const llmPromptConnector = defineConnector<LlmPromptConnectorConfig>({
  id: 'llm-prompt',
  name: 'LLM Prompt',
  description:
    'Prompt-only baseline connector for general LLMs (Doubao, DeepSeek, Qwen, OpenAI, Anthropic, Gemini) compiling extracted schema IR into OWL/Turtle.',
  supportsAutomatedRun: true,
  probeConnection: probeLlmPromptEndpoint,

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
        'Dataset has no readable documents or bound relational tables for prompt modeling.',
      );
    }
    const totalChars = inputs.documents.reduce(
      (acc, d) => acc + d.text.length,
      0,
    );
    ctx.reportProgress(
      `Prepared ${inputs.documents.length} document(s) (${totalChars} chars) and ${inputs.tables.length} table(s).`,
    );
  },

  async buildOntology(
    ctx: ConnectorTaskContext,
  ): Promise<ConnectorBuildResult> {
    if (!ctx.db || !ctx.storageDir) {
      throw new Error(
        'Database and storage context are required for llm-prompt modeling.',
      );
    }
    const config = coerceConfig(ctx.config);
    const inputs = await extractDatasetModelingInputs({
      db: ctx.db,
      storageDir: ctx.storageDir,
      datasetId: ctx.datasetId,
      inspector: ctx.dataSourceInspector,
    });
    const serializedContext = formatDatasetModelingContext(inputs);
    const systemPrompt =
      config.systemPrompt || DEFAULT_LLM_PROMPT_SYSTEM_PROMPT;
    const userPrompt = [
      'Construct a complete domain ontology in JSON from the following dataset materials.',
      'Ensure all major entities, hierarchical generalizations, quantitative/rule-bearing attributes, and inter-entity relationships are thoroughly modeled.',
      '',
      serializedContext,
    ].join('\n');

    ctx.reportProgress(
      `Invoking ${config.model} (${config.provider}) with ${serializedContext.length} chars of context...`,
    );

    const startedMs = Date.now();
    const rawOutput = await callLlmCompletion(
      systemPrompt,
      userPrompt,
      {
        provider: config.provider,
        baseUrl: config.baseUrl,
        model: config.model,
        apiKey: config.apiKey,
        temperature: config.temperature,
        timeoutSeconds: config.timeoutSeconds,
      },
      ctx.fetchImpl ?? globalThis.fetch,
      ctx.signal,
      { responseJson: true },
    );
    const elapsedSec = ((Date.now() - startedMs) / 1000).toFixed(1);

    const parsedJson = parseJsonFromModelOutput(rawOutput);
    const localIr = normalizeModelPayloadToLocalIr(
      parsedJson,
      inputs.datasetName,
    );
    const ontologyText = compileLocalIrToTurtle(localIr);
    const subclassCount = localIr.classes.filter((c) =>
      Boolean(c.parentId),
    ).length;

    const modelingSummary = [
      `[LLM Prompt-Only | ${config.model} | ${elapsedSec}s]`,
      `Modeled ${localIr.classes.length} classes (${subclassCount} subclass links), ${localIr.relations.length} object relations, and ${localIr.attributes.length} datatype attributes.`,
      localIr.domainSummary,
    ]
      .filter(Boolean)
      .join(' ');

    ctx.reportProgress(modelingSummary);

    return {
      ontologyFileName: `${localIr.ontologyName}.ttl`,
      ontologyText,
      modelingSummary,
    };
  },
});
