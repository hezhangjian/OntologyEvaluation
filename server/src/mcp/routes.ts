import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { resolveServerOrigin } from '../shared/http-utils.js';
import {
  handleMcpJsonRpcPayload,
  initializeMcpContext,
  MCP_TOOLS,
  type McpContext,
} from './mcp-core.js';

function resolveAllowedOrigin(originHeader: string | undefined): string | null {
  if (!originHeader) return '*';
  const configured = process.env.OE_ALLOWED_ORIGINS?.trim();
  if (!configured) {
    try {
      const parsed = new URL(originHeader);
      if (
        parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1' ||
        parsed.hostname === '::1'
      ) {
        return originHeader;
      }
    } catch {
      return null;
    }
    return '*';
  }
  const allowed = configured
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowed.includes('*') || allowed.includes(originHeader)) {
    return originHeader;
  }
  return null;
}

function applyMcpCors(reply: FastifyReply, originHeader?: string): void {
  const allowed = resolveAllowedOrigin(originHeader) ?? '*';
  reply
    .header('Access-Control-Allow-Origin', allowed)
    .header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS')
    .header(
      'Access-Control-Allow-Headers',
      'Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID',
    )
    .header('Access-Control-Expose-Headers', 'Mcp-Session-Id');
}

function parseRawBody(
  raw: unknown,
): { ok: true; value: unknown } | { ok: false } {
  if (raw === undefined || raw === null) {
    return { ok: false };
  }
  if (Buffer.isBuffer(raw)) {
    try {
      return { ok: true, value: JSON.parse(raw.toString('utf8')) };
    } catch {
      return { ok: false };
    }
  }
  if (typeof raw === 'string') {
    try {
      return { ok: true, value: JSON.parse(raw) };
    } catch {
      return { ok: false };
    }
  }
  return { ok: true, value: raw };
}

export async function registerMcpRoutes(app: FastifyInstance): Promise<void> {
  const sseSessions = new Map<string, ServerResponse>();
  const activeHeartbeats = new Set<ReturnType<typeof setInterval>>();

  initializeMcpContext({
    db: app.db,
    dbPath: app.dbPath,
    storageDir: app.storageDir,
  });

  const buildRequestContext = (req: FastifyRequest): McpContext => ({
    db: app.db,
    dbPath: app.dbPath,
    storageDir: app.storageDir,
    serverOrigin: resolveServerOrigin(req),
  });

  // Return JSON-RPC -32700 parse error when malformed JSON is posted to /mcp
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    applyMcpCors(reply, req.headers.origin);
    if (err.statusCode === 400) {
      if (req.url.startsWith('/mcp/messages')) {
        return reply.code(400).send({ error: 'Invalid JSON payload.' });
      }
      return reply.code(400).send({
        jsonrpc: '2.0',
        id: null,
        error: {
          code: -32700,
          message: 'Parse error: invalid JSON payload.',
        },
      });
    }
    return reply.code(500).send({
      jsonrpc: '2.0',
      id: null,
      error: {
        code: -32603,
        message: err.message || 'Internal MCP server error.',
      },
    });
  });

  app.addHook('onClose', async () => {
    for (const timer of activeHeartbeats) {
      clearInterval(timer);
    }
    activeHeartbeats.clear();
    for (const stream of sseSessions.values()) {
      if (!stream.writableEnded) {
        try {
          stream.end();
        } catch {
          // Ignore close errors
        }
      }
    }
    sseSessions.clear();
  });

  // CORS preflight for browser-based MCP Inspector or web agents
  app.options('/mcp', async (req, reply) => {
    applyMcpCors(reply, req.headers.origin);
    return reply.code(204).send();
  });

  app.options('/mcp/sse', async (req, reply) => {
    applyMcpCors(reply, req.headers.origin);
    return reply.code(204).send();
  });

  app.options('/mcp/messages', async (req, reply) => {
    applyMcpCors(reply, req.headers.origin);
    return reply.code(204).send();
  });

  // 1. Streamable HTTP MCP Endpoint (POST / GET / DELETE /mcp)
  app.post('/mcp', async (req, reply) => {
    applyMcpCors(reply, req.headers.origin);
    const parsed = parseRawBody(req.body);
    if (!parsed.ok) {
      return reply.code(400).send({
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error: invalid JSON payload.' },
      });
    }

    const incomingSession = req.headers['mcp-session-id'];
    const sessionId =
      typeof incomingSession === 'string' && incomingSession.trim()
        ? incomingSession.trim()
        : randomUUID();
    reply.header('Mcp-Session-Id', sessionId);

    const responsePayload = await handleMcpJsonRpcPayload(
      buildRequestContext(req),
      parsed.value,
    );
    if (responsePayload === null) {
      return reply.code(202).send();
    }
    return reply.code(200).send(responsePayload);
  });

  app.get('/mcp', async (req, reply) => {
    applyMcpCors(reply, req.headers.origin);
    const accept = req.headers.accept ?? '';
    if (accept.includes('text/event-stream')) {
      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'Access-Control-Allow-Origin':
          resolveAllowedOrigin(req.headers.origin) ?? '*',
      });
      raw.write(': connected\n\n');
      const heartbeat = setInterval(() => {
        if (!raw.writableEnded) {
          try {
            raw.write(': ping\n\n');
          } catch {
            clearInterval(heartbeat);
            activeHeartbeats.delete(heartbeat);
          }
        }
      }, 20_000);
      heartbeat.unref?.();
      activeHeartbeats.add(heartbeat);
      req.raw.on('close', () => {
        clearInterval(heartbeat);
        activeHeartbeats.delete(heartbeat);
      });
      return;
    }

    return reply.send({
      ok: true,
      name: 'ontology-evaluation',
      protocol: 'mcp',
      transports: {
        streamableHttp: '/mcp',
        sse: '/mcp/sse',
        stdio: 'pnpm mcp',
      },
      tools: MCP_TOOLS.map((t) => t.name),
    });
  });

  app.delete('/mcp', async (req, reply) => {
    applyMcpCors(reply, req.headers.origin);
    const incomingSession = req.headers['mcp-session-id'];
    if (
      typeof incomingSession === 'string' &&
      sseSessions.has(incomingSession)
    ) {
      const stream = sseSessions.get(incomingSession);
      sseSessions.delete(incomingSession);
      if (stream && !stream.writableEnded) {
        try {
          stream.end();
        } catch {
          // Ignore stream end errors
        }
      }
    }
    return reply.code(204).send();
  });

  // 2. Legacy HTTP + SSE MCP Transport (/mcp/sse + /mcp/messages)
  app.get('/mcp/sse', async (req, reply) => {
    const sessionId = randomUUID();
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin':
        resolveAllowedOrigin(req.headers.origin) ?? '*',
    });
    sseSessions.set(sessionId, raw);

    raw.write(`event: endpoint\ndata: /mcp/messages?sessionId=${sessionId}\n\n`);
    const heartbeat = setInterval(() => {
      if (!raw.writableEnded) {
        try {
          raw.write(': ping\n\n');
        } catch {
          clearInterval(heartbeat);
          activeHeartbeats.delete(heartbeat);
          sseSessions.delete(sessionId);
        }
      }
    }, 20_000);
    heartbeat.unref?.();
    activeHeartbeats.add(heartbeat);

    req.raw.on('close', () => {
      clearInterval(heartbeat);
      activeHeartbeats.delete(heartbeat);
      sseSessions.delete(sessionId);
    });
  });

  app.post('/mcp/messages', async (req, reply) => {
    applyMcpCors(reply, req.headers.origin);
    const { sessionId } = (req.query as { sessionId?: string }) ?? {};
    const stream = sessionId ? sseSessions.get(sessionId) : undefined;
    if (!stream || stream.writableEnded) {
      return reply
        .code(404)
        .send({ error: 'SSE session not found or closed.' });
    }

    const parsed = parseRawBody(req.body);
    if (!parsed.ok) {
      return reply.code(400).send({ error: 'Invalid JSON payload.' });
    }

    const responsePayload = await handleMcpJsonRpcPayload(
      buildRequestContext(req),
      parsed.value,
    );
    if (responsePayload !== null) {
      const items = Array.isArray(responsePayload)
        ? responsePayload
        : [responsePayload];
      for (const item of items) {
        if (stream.writableEnded) break;
        try {
          stream.write(`event: message\ndata: ${JSON.stringify(item)}\n\n`);
        } catch {
          sseSessions.delete(sessionId!);
          break;
        }
      }
    }

    return reply.code(202).send('Accepted');
  });
}
