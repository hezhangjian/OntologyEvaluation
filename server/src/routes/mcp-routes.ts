import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { FastifyInstance, FastifyReply } from "fastify";
import {
  handleMcpJsonRpcPayload,
  MCP_TOOLS,
} from "../mcp/mcp-core.js";

const sseSessions = new Map<string, ServerResponse>();

function applyMcpCors(reply: FastifyReply): void {
  reply
    .header("Access-Control-Allow-Origin", "*")
    .header("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS")
    .header(
      "Access-Control-Allow-Headers",
      "Content-Type, Accept, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID",
    )
    .header("Access-Control-Expose-Headers", "Mcp-Session-Id");
}

function parseRawBody(raw: unknown): { ok: true; value: unknown } | { ok: false } {
  if (raw === undefined || raw === null) {
    return { ok: false };
  }
  if (Buffer.isBuffer(raw)) {
    try {
      return { ok: true, value: JSON.parse(raw.toString("utf8")) };
    } catch {
      return { ok: false };
    }
  }
  if (typeof raw === "string") {
    try {
      return { ok: true, value: JSON.parse(raw) };
    } catch {
      return { ok: false };
    }
  }
  return { ok: true, value: raw };
}

export async function registerMcpRoutes(app: FastifyInstance): Promise<void> {
  // CORS preflight for browser-based MCP Inspector or web agents
  app.options("/mcp", async (_req, reply) => {
    applyMcpCors(reply);
    return reply.code(204).send();
  });

  app.options("/mcp/sse", async (_req, reply) => {
    applyMcpCors(reply);
    return reply.code(204).send();
  });

  app.options("/mcp/messages", async (_req, reply) => {
    applyMcpCors(reply);
    return reply.code(204).send();
  });

  // 1. Streamable HTTP MCP Endpoint (POST / GET / DELETE /mcp)
  app.post("/mcp", async (req, reply) => {
    applyMcpCors(reply);
    const parsed = parseRawBody(req.body);
    if (!parsed.ok) {
      return reply.code(400).send({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error: invalid JSON payload." },
      });
    }

    const incomingSession = req.headers["mcp-session-id"];
    const sessionId =
      typeof incomingSession === "string" && incomingSession.trim()
        ? incomingSession.trim()
        : randomUUID();
    reply.header("Mcp-Session-Id", sessionId);

    const responsePayload = await handleMcpJsonRpcPayload(parsed.value);
    if (responsePayload === null) {
      return reply.code(202).send();
    }
    return reply.code(200).send(responsePayload);
  });

  app.get("/mcp", async (req, reply) => {
    applyMcpCors(reply);
    const accept = req.headers.accept ?? "";
    if (accept.includes("text/event-stream")) {
      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
        "Access-Control-Allow-Origin": "*",
      });
      raw.write(": connected\n\n");
      const heartbeat = setInterval(() => {
        if (!raw.writableEnded) {
          raw.write(": ping\n\n");
        }
      }, 20_000);
      req.raw.on("close", () => {
        clearInterval(heartbeat);
      });
      return;
    }

    return reply.send({
      ok: true,
      name: "ontology-evaluation",
      protocol: "mcp",
      transports: {
        streamableHttp: "/mcp",
        sse: "/mcp/sse",
        stdio: "pnpm mcp",
      },
      tools: MCP_TOOLS.map(t => t.name),
    });
  });

  app.delete("/mcp", async (_req, reply) => {
    applyMcpCors(reply);
    return reply.code(204).send();
  });

  // 2. Legacy HTTP + SSE MCP Transport (/mcp/sse + /mcp/messages)
  app.get("/mcp/sse", async (req, reply) => {
    const sessionId = randomUUID();
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });
    sseSessions.set(sessionId, raw);

    raw.write(`event: endpoint\ndata: /mcp/messages?sessionId=${sessionId}\n\n`);
    const heartbeat = setInterval(() => {
      if (!raw.writableEnded) {
        raw.write(": ping\n\n");
      }
    }, 20_000);

    req.raw.on("close", () => {
      clearInterval(heartbeat);
      sseSessions.delete(sessionId);
    });
  });

  app.post("/mcp/messages", async (req, reply) => {
    applyMcpCors(reply);
    const { sessionId } = (req.query as { sessionId?: string }) ?? {};
    const stream = sessionId ? sseSessions.get(sessionId) : undefined;
    if (!stream || stream.writableEnded) {
      return reply.code(404).send({ error: "SSE session not found or closed." });
    }

    const parsed = parseRawBody(req.body);
    if (!parsed.ok) {
      return reply.code(400).send({ error: "Invalid JSON payload." });
    }

    const responsePayload = await handleMcpJsonRpcPayload(parsed.value);
    if (responsePayload !== null) {
      const items = Array.isArray(responsePayload)
        ? responsePayload
        : [responsePayload];
      for (const item of items) {
        stream.write(`event: message\ndata: ${JSON.stringify(item)}\n\n`);
      }
    }

    return reply.code(202).send("Accepted");
  });
}
