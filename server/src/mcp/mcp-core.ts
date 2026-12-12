import type {
  AnswerMatchStatus,
  IntegrationMode,
  SubmittedAnswerItem,
} from "@ontology-evaluation/api/types";
import { parsePagination } from "../lib/errors.js";
import {
  createDataset,
  createDatasetQuestion,
  getDataset,
  listDatasetFilesWithContent,
  listDatasets,
  uploadDatasetFile,
} from "../services/datasets-service.js";
import {
  createDirectReport,
  getReport,
  listReports,
} from "../services/reports-service.js";

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
]);
const DEFAULT_PROTOCOL_VERSION = "2025-03-26";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: "write_report",
    description:
      "Writes or updates a Before-Modeling vs. After-Modeling comparison report in OntologyEvaluation. " +
      "Supports standalone one-shot reports (pass question, expectedAnswer, beforeAnswer, afterAnswer in each item) " +
      "or reports bound to an existing datasetId / evaluationId. Automatically grades answers (using LLM-as-Judge semantic grading when enabled on the platform, or text matching otherwise) unless explicit beforeStatus/afterStatus overrides are provided.",
    inputSchema: {
      type: "object",
      required: ["name", "items"],
      properties: {
        name: {
          type: "string",
          description: "Report title (e.g. 'Sales Order Ontology V2 Eval').",
        },
        platformName: {
          type: "string",
          description: "Name of the evaluated ontology platform (e.g. 'DataArts Ontology').",
        },
        platformId: {
          type: "string",
          description: "Optional registered platform ID.",
        },
        datasetId: {
          type: "string",
          description: "Optional existing dataset ID to match questions and source files against.",
        },
        datasetName: {
          type: "string",
          description: "Optional dataset display name when writing a standalone report without datasetId.",
        },
        evaluationId: {
          type: "string",
          description: "Optional existing evaluation ID to update.",
        },
        modelingSummary: {
          type: "string",
          description:
            "Optional summary of what ontology was constructed (e.g. entity classes, attributes, relations).",
        },
        sourceFileNames: {
          type: "array",
          description: "Optional list of source file names used for modeling in standalone mode.",
          items: { type: "string" },
        },
        items: {
          type: "array",
          minItems: 1,
          description: "Question-by-question before-modeling and after-modeling answers.",
          items: {
            type: "object",
            properties: {
              questionId: {
                type: "string",
                description: "Dataset question ID (when bound to datasetId/evaluationId).",
              },
              question: {
                type: "string",
                description: "Test question text (required for standalone reports).",
              },
              expectedAnswer: {
                type: "string",
                description: "Reference ground-truth answer (auto-loaded if bound to a dataset).",
              },
              beforeAnswer: {
                type: "string",
                description: "Answer produced BEFORE ontology modeling (baseline).",
              },
              afterAnswer: {
                type: "string",
                description: "Answer produced AFTER ontology modeling.",
              },
              beforeStatus: {
                type: "string",
                enum: ["correct", "partial", "wrong"],
                description: "Optional explicit judgment override for beforeAnswer.",
              },
              afterStatus: {
                type: "string",
                enum: ["correct", "partial", "wrong"],
                description: "Optional explicit judgment override for afterAnswer.",
              },
              beforeScore: {
                type: "number",
                minimum: 0,
                maximum: 1,
                description: "Optional numeric score override (0..1) for beforeAnswer.",
              },
              afterScore: {
                type: "number",
                minimum: 0,
                maximum: 1,
                description: "Optional numeric score override (0..1) for afterAnswer.",
              },
            },
          },
        },
      },
    },
  },
  {
    name: "list_datasets",
    description:
      "Lists available evaluation datasets in OntologyEvaluation with file counts and question counts.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
        offset: { type: "integer", minimum: 0, default: 0 },
      },
    },
  },
  {
    name: "get_dataset_context",
    description:
      "Gets a dataset's uploaded source files (including inline text content) and evaluation questions so an agent can execute before-modeling and after-modeling tests.",
    inputSchema: {
      type: "object",
      required: ["datasetId"],
      properties: {
        datasetId: {
          type: "string",
          description: "Dataset identifier (e.g. 'ds_xxxx').",
        },
        includeExpectedAnswers: {
          type: "boolean",
          default: false,
          description:
            "Set false during blind QA generation; set true only when inspecting ground truth for grading.",
        },
      },
    },
  },
  {
    name: "create_dataset",
    description:
      "Creates a new dataset via MCP with optional text source files and test questions.",
    inputSchema: {
      type: "object",
      required: ["name"],
      properties: {
        name: { type: "string", description: "Dataset name." },
        description: { type: "string", description: "Optional dataset description." },
        files: {
          type: "array",
          description: "Optional inline text source files to upload.",
          items: {
            type: "object",
            required: ["filename", "content"],
            properties: {
              filename: { type: "string" },
              content: { type: "string" },
            },
          },
        },
        questions: {
          type: "array",
          description: "Optional evaluation questions with expected answers.",
          items: {
            type: "object",
            required: ["question", "expectedAnswer"],
            properties: {
              question: { type: "string" },
              expectedAnswer: { type: "string" },
            },
          },
        },
      },
    },
  },
  {
    name: "list_reports",
    description:
      "Lists Before-Modeling vs. After-Modeling comparison reports with summary accuracy metrics.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", minimum: 1, maximum: 200, default: 50 },
        offset: { type: "integer", minimum: 0, default: 0 },
      },
    },
  },
  {
    name: "get_report",
    description:
      "Gets full details of a Before-Modeling vs. After-Modeling report including summary scorecard and per-question comparison items.",
    inputSchema: {
      type: "object",
      required: ["reportId"],
      properties: {
        reportId: { type: "string", description: "Report identifier (e.g. 'rpt_xxxx')." },
      },
    },
  },
];

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function getPortalOrigin(): string {
  return (process.env.OE_PORTAL_URL?.trim() || "http://localhost:15051").replace(
    /\/+$/,
    "",
  );
}

function getServerOrigin(): string {
  return (process.env.OE_SERVER_URL?.trim() || "http://127.0.0.1:15052").replace(
    /\/+$/,
    "",
  );
}

async function executeMcpTool(
  toolName: string,
  rawArgs: Record<string, unknown>,
): Promise<unknown> {
  switch (toolName) {
    case "write_report": {
      const rawName = String(rawArgs.name ?? "").trim();
      if (!rawName) {
        throw new Error("Argument 'name' is required.");
      }
      // Gracefully cap at 32 chars so long LLM-generated titles succeed without validation friction
      const safeName = rawName.slice(0, 32);
      const rawItems = Array.isArray(rawArgs.items) ? rawArgs.items : [];
      if (rawItems.length === 0) {
        throw new Error("Argument 'items' must be a non-empty array.");
      }

      const items: SubmittedAnswerItem[] = rawItems.map(entry => {
        const obj = isRecord(entry) ? entry : {};
        return {
          ...(typeof obj.questionId === "string" ? { questionId: obj.questionId } : {}),
          ...(typeof obj.question === "string" ? { question: obj.question } : {}),
          ...(typeof obj.expectedAnswer === "string"
            ? { expectedAnswer: obj.expectedAnswer }
            : {}),
          beforeAnswer:
            obj.beforeAnswer !== undefined && obj.beforeAnswer !== null
              ? String(obj.beforeAnswer)
              : "",
          afterAnswer:
            obj.afterAnswer !== undefined && obj.afterAnswer !== null
              ? String(obj.afterAnswer)
              : "",
          ...(typeof obj.beforeStatus === "string"
            ? { beforeStatus: obj.beforeStatus as AnswerMatchStatus }
            : {}),
          ...(typeof obj.afterStatus === "string"
            ? { afterStatus: obj.afterStatus as AnswerMatchStatus }
            : {}),
          ...(typeof obj.beforeScore === "number"
            ? { beforeScore: obj.beforeScore }
            : {}),
          ...(typeof obj.afterScore === "number"
            ? { afterScore: obj.afterScore }
            : {}),
        };
      });

      const report = await createDirectReport({
        name: safeName,
        ...(typeof rawArgs.evaluationId === "string"
          ? { evaluationId: rawArgs.evaluationId }
          : {}),
        ...(typeof rawArgs.datasetId === "string"
          ? { datasetId: rawArgs.datasetId }
          : {}),
        ...(typeof rawArgs.datasetName === "string"
          ? { datasetName: rawArgs.datasetName.slice(0, 64) }
          : {}),
        ...(typeof rawArgs.platformId === "string"
          ? { platformId: rawArgs.platformId }
          : {}),
        ...(typeof rawArgs.platformName === "string"
          ? { platformName: rawArgs.platformName.slice(0, 64) }
          : {}),
        integrationMode:
          (typeof rawArgs.integrationMode === "string"
            ? (rawArgs.integrationMode as IntegrationMode)
            : undefined) ?? "mcp",
        ...(typeof rawArgs.modelingSummary === "string"
          ? { modelingSummary: rawArgs.modelingSummary }
          : {}),
        ...(Array.isArray(rawArgs.sourceFileNames)
          ? { sourceFileNames: rawArgs.sourceFileNames.map(String) }
          : {}),
        items,
      });

      return {
        reportId: report.id,
        evaluationId: report.evaluationId,
        reportUrl: `${getPortalOrigin()}/reports/${report.id}`,
        name: report.name,
        platformName: report.platformName,
        datasetName: report.datasetName,
        summary: report.summary,
      };
    }

    case "list_datasets": {
      const { limit, offset } = parsePagination(rawArgs);
      return listDatasets(limit, offset);
    }

    case "get_dataset_context": {
      const datasetId = String(rawArgs.datasetId ?? "").trim();
      if (!datasetId) {
        throw new Error("Argument 'datasetId' is required.");
      }
      const includeExpected = rawArgs.includeExpectedAnswers === true;
      const ds = getDataset(datasetId);
      const files = listDatasetFilesWithContent(datasetId);
      const serverOrigin = getServerOrigin();

      return {
        datasetId: ds.id,
        name: ds.name,
        description: ds.description,
        files: files.map(({ meta, inlineText }) => ({
          id: meta.id,
          filename: meta.filename,
          mimeType: meta.mimeType,
          sizeBytes: meta.sizeBytes,
          content: inlineText,
          downloadUrl: `${serverOrigin}/api/v1/datasets/${datasetId}/files/${meta.id}`,
        })),
        questions: (ds.questions ?? []).map(q => ({
          id: q.id,
          question: q.question,
          ...(includeExpected ? { expectedAnswer: q.expectedAnswer } : {}),
        })),
      };
    }

    case "create_dataset": {
      const rawName = String(rawArgs.name ?? "").trim();
      if (!rawName) {
        throw new Error("Argument 'name' is required.");
      }
      const ds = createDataset({
        name: rawName.slice(0, 32),
        description:
          typeof rawArgs.description === "string"
            ? rawArgs.description.slice(0, 1024)
            : undefined,
      });
      const dsId = ds.id!;

      if (Array.isArray(rawArgs.files)) {
        for (const f of rawArgs.files) {
          if (isRecord(f) && typeof f.filename === "string") {
            const text = typeof f.content === "string" ? f.content : "";
            uploadDatasetFile(dsId, {
              filename: f.filename,
              mimeType: "text/plain",
              content: Buffer.from(text, "utf8"),
            });
          }
        }
      }

      if (Array.isArray(rawArgs.questions)) {
        for (const q of rawArgs.questions) {
          if (
            isRecord(q) &&
            typeof q.question === "string" &&
            typeof q.expectedAnswer === "string"
          ) {
            createDatasetQuestion(dsId, {
              question: q.question,
              expectedAnswer: q.expectedAnswer,
            });
          }
        }
      }

      return getDataset(dsId);
    }

    case "list_reports": {
      const { limit, offset } = parsePagination(rawArgs);
      const page = listReports(limit, offset);
      const portalOrigin = getPortalOrigin();
      return {
        ...page,
        items: (page.items ?? []).map(r => ({
          ...r,
          reportUrl: `${portalOrigin}/reports/${r.id}`,
        })),
      };
    }

    case "get_report": {
      const reportId = String(rawArgs.reportId ?? "").trim();
      if (!reportId) {
        throw new Error("Argument 'reportId' is required.");
      }
      const rpt = getReport(reportId);
      return {
        ...rpt,
        reportUrl: `${getPortalOrigin()}/reports/${rpt.id}`,
      };
    }

    default:
      throw new Error(`Unknown MCP tool '${toolName}'.`);
  }
}

async function handleSingleJsonRpc(
  msg: unknown,
): Promise<JsonRpcResponse | null> {
  if (!isRecord(msg) || msg.jsonrpc !== "2.0") {
    return {
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "Invalid JSON-RPC 2.0 message." },
    };
  }

  const hasId = "id" in msg && msg.id !== undefined;
  const id = (msg.id as string | number | null | undefined) ?? null;
  const method = typeof msg.method === "string" ? msg.method : "";
  const params = isRecord(msg.params) ? msg.params : {};

  // JSON-RPC notifications (no id) must not receive responses
  if (!hasId) {
    return null;
  }

  if (!method) {
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32600, message: "Missing method in JSON-RPC request." },
    };
  }

  switch (method) {
    case "initialize": {
      const requestedVersion =
        typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const negotiatedVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requestedVersion)
        ? requestedVersion
        : DEFAULT_PROTOCOL_VERSION;

      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: negotiatedVersion,
          capabilities: {
            tools: {
              listChanged: false,
            },
          },
          serverInfo: {
            name: "ontology-evaluation",
            version: "0.1.0",
          },
          instructions:
            "OntologyEvaluation MCP Server. Call write_report to write Before-Modeling vs. After-Modeling comparison reports directly, or use list_datasets and get_dataset_context to read uploaded source files and evaluation questions.",
        },
      };
    }

    case "ping":
      return { jsonrpc: "2.0", id, result: {} };

    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: MCP_TOOLS,
        },
      };

    case "resources/list":
      return {
        jsonrpc: "2.0",
        id,
        result: { resources: [] },
      };

    case "prompts/list":
      return {
        jsonrpc: "2.0",
        id,
        result: { prompts: [] },
      };

    case "tools/call": {
      const toolName = typeof params.name === "string" ? params.name : "";
      const args = isRecord(params.arguments) ? params.arguments : {};
      if (!toolName) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: "Missing tool 'name' in tools/call." },
        };
      }
      if (!MCP_TOOLS.some(t => t.name === toolName)) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `Unknown tool '${toolName}'.` },
        };
      }

      try {
        const output = await executeMcpTool(toolName, args);
        return {
          jsonrpc: "2.0",
          id,
          result: {
            content: [
              {
                type: "text",
                text: JSON.stringify(output, null, 2),
              },
            ],
            structuredContent: output,
          },
        };
      } catch (err) {
        const errMsg =
          err instanceof Error ? err.message : "Tool execution failed.";
        return {
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [
              {
                type: "text",
                text: `Error: ${errMsg}`,
              },
            ],
          },
        };
      }
    }

    default:
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32601,
          message: `Method '${method}' not found.`,
        },
      };
  }
}

export async function handleMcpJsonRpcPayload(
  payload: unknown,
): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (Array.isArray(payload)) {
    if (payload.length === 0) {
      return {
        jsonrpc: "2.0",
        id: null,
        error: { code: -32600, message: "Empty JSON-RPC batch." },
      };
    }
    const resolved = await Promise.all(
      payload.map(item => handleSingleJsonRpc(item)),
    );
    const responses = resolved.filter(
      (r): r is JsonRpcResponse => r !== null,
    );
    return responses.length > 0 ? responses : null;
  }
  return handleSingleJsonRpc(payload);
}
