import {
  getMcpPrompt,
  listMcpResources,
  MCP_PROMPTS,
  readMcpResource,
} from './mcp-resources-prompts.js';
import {
  executeMcpTool,
  initializeMcpContext,
  type McpContext,
} from './mcp-tool-handlers.js';
import { MCP_TOOLS, type McpToolDefinition } from './mcp-tools-schema.js';

export {
  initializeMcpContext,
  MCP_PROMPTS,
  MCP_TOOLS,
  type McpContext,
  type McpToolDefinition,
};

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

const SUPPORTED_PROTOCOL_VERSIONS = new Set([
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
]);
const DEFAULT_PROTOCOL_VERSION = '2025-03-26';

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

async function handleSingleJsonRpc(
  ctx: McpContext,
  msg: unknown,
): Promise<JsonRpcResponse | null> {
  if (!isRecord(msg) || msg.jsonrpc !== '2.0') {
    return {
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid JSON-RPC 2.0 message.' },
    };
  }

  const hasId = 'id' in msg && msg.id !== undefined;
  const id = (msg.id as string | number | null | undefined) ?? null;
  const method = typeof msg.method === 'string' ? msg.method : '';
  const params = isRecord(msg.params) ? msg.params : {};

  // JSON-RPC notifications (without an id) must not receive responses
  if (!hasId) {
    return null;
  }

  if (!method) {
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32600, message: 'Missing method in JSON-RPC request.' },
    };
  }

  switch (method) {
    case 'initialize': {
      const requestedVersion =
        typeof params.protocolVersion === 'string'
          ? params.protocolVersion
          : '';
      const negotiatedVersion = SUPPORTED_PROTOCOL_VERSIONS.has(
        requestedVersion,
      )
        ? requestedVersion
        : DEFAULT_PROTOCOL_VERSION;

      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: negotiatedVersion,
          capabilities: {
            tools: {
              listChanged: false,
            },
            resources: {
              subscribe: false,
              listChanged: false,
            },
            prompts: {
              listChanged: false,
            },
          },
          serverInfo: {
            name: 'ontology-evaluation',
            version: '0.1.0',
          },
          instructions:
            'OntologyEvaluation MCP Server. Call write_report to write Before-Modeling vs. After-Modeling comparison reports directly, or use list_datasets and get_dataset_context to read uploaded source documents and evaluation QA pairs.',
        },
      };
    }

    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };

    case 'tools/list':
      return {
        jsonrpc: '2.0',
        id,
        result: {
          tools: MCP_TOOLS,
        },
      };

    case 'resources/list':
      return {
        jsonrpc: '2.0',
        id,
        result: { resources: listMcpResources(ctx) },
      };

    case 'resources/read': {
      const uri = typeof params.uri === 'string' ? params.uri : '';
      if (!uri) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message: "Missing resource 'uri' in resources/read.",
          },
        };
      }
      try {
        return {
          jsonrpc: '2.0',
          id,
          result: { contents: [readMcpResource(ctx, uri)] },
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message:
              err instanceof Error ? err.message : 'Failed to read resource.',
          },
        };
      }
    }

    case 'prompts/list':
      return {
        jsonrpc: '2.0',
        id,
        result: { prompts: MCP_PROMPTS },
      };

    case 'prompts/get': {
      const promptName = typeof params.name === 'string' ? params.name : '';
      const promptArgs = isRecord(params.arguments) ? params.arguments : {};
      if (!promptName) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message: "Missing prompt 'name' in prompts/get.",
          },
        };
      }
      try {
        return {
          jsonrpc: '2.0',
          id,
          result: getMcpPrompt(promptName, promptArgs),
        };
      } catch (err) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message:
              err instanceof Error ? err.message : 'Failed to get prompt.',
          },
        };
      }
    }

    case 'tools/call': {
      const toolName = typeof params.name === 'string' ? params.name : '';
      const args = isRecord(params.arguments) ? params.arguments : {};
      if (!toolName) {
        return {
          jsonrpc: '2.0',
          id,
          error: {
            code: -32602,
            message: "Missing tool 'name' in tools/call.",
          },
        };
      }
      if (!MCP_TOOLS.some((t) => t.name === toolName)) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: `Unknown tool '${toolName}'.` },
        };
      }

      try {
        const output = await executeMcpTool(ctx, toolName, args);
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: JSON.stringify(output, null, 2),
              },
            ],
            structuredContent: output,
          },
        };
      } catch (err) {
        const errMsg =
          err instanceof Error ? err.message : 'Tool execution failed.';
        return {
          jsonrpc: '2.0',
          id,
          result: {
            isError: true,
            content: [
              {
                type: 'text',
                text: `Error: ${errMsg}`,
              },
            ],
          },
        };
      }
    }

    default:
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32601,
          message: `Method '${method}' not found.`,
        },
      };
  }
}

export async function handleMcpJsonRpcPayload(
  ctx: McpContext,
  payload: unknown,
): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (Array.isArray(payload)) {
    if (payload.length === 0) {
      return {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Empty JSON-RPC batch.' },
      };
    }
    const resolved = await Promise.all(
      payload.map((item) => handleSingleJsonRpc(ctx, item)),
    );
    const responses = resolved.filter(
      (r): r is JsonRpcResponse => r !== null,
    );
    return responses.length > 0 ? responses : null;
  }
  return handleSingleJsonRpc(ctx, payload);
}
