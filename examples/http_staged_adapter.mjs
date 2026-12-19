#!/usr/bin/env node
/**
 * Minimal zero-dependency Node.js Staged HTTP Connector adapter (/before -> /model -> /after).
 *
 * Demonstrates returning a generated W3C Turtle ontology artifact (`ontologyText` +
 * `ontologyFileName`) during `/model` so OntologyEvaluation attaches it to the
 * Report for interactive Graph Inspection and Structural Diff.
 *
 * Usage:
 *   node examples/http_staged_adapter.mjs --port 18082
 * Then register a Platform bound to Connector 'http' with:
 *   httpConfig: { protocol: 'staged', baseUrl: 'http://127.0.0.1:18082' }
 */

import { randomBytes } from "node:crypto";
import { createServer } from "node:http";

const SESSIONS = new Map();

function parsePort(argv) {
  const idx = argv.indexOf("--port");
  if (idx !== -1 && argv[idx + 1]) {
    const parsed = Number(argv[idx + 1]);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return Number(process.env.PORT || 18082);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(body.length),
  });
  res.end(body);
}

function buildSampleTurtle(documents) {
  const classLines = documents.slice(0, 8).map((doc, idx) => {
    const fileName = String(
      doc.fileName || doc.filename || `Source${idx + 1}`,
    );
    const safeName =
      fileName
        .replace(/\.[^.]+$/, "")
        .replace(/[^A-Za-z0-9_]/g, "_")
        .replace(/^(\d)/, "_$1") || `Source${idx + 1}`;
    return `:${safeName} a owl:Class ; rdfs:subClassOf :DomainArtifact ; rdfs:label "${safeName}" ; rdfs:comment "Modeled from ${fileName}" .`;
  });

  return [
    "@prefix : <http://example.org/adapter#> .",
    "@prefix owl: <http://www.w3.org/2002/07/owl#> .",
    "@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
    "",
    ':DomainArtifact a owl:Class ; rdfs:label "Domain Artifact" ; rdfs:comment "Root modeled concept" .',
    ...classLines,
    "",
  ].join("\n");
}

const port = parsePort(process.argv.slice(2));

const server = createServer(async (req, res) => {
  try {
    const url = (req.url || "/").split("?")[0];

    if (req.method === "GET" && url === "/health") {
      return sendJson(res, 200, { ok: true, adapter: "node-http-staged" });
    }

    if (req.method !== "POST") {
      return sendJson(res, 405, { error: "Method not allowed" });
    }

    const body = await readJsonBody(req);

    if (url === "/before") {
      const questions = Array.isArray(body.qaCases)
        ? body.qaCases
        : Array.isArray(body.questions)
          ? body.questions
          : [];
      return sendJson(res, 200, {
        answers: questions.map((q) => {
          const started = performance.now();
          const answer = "Baseline response before ontology modeling";
          return {
            qaPairId: q.id,
            answer,
            latencyMs: Number((performance.now() - started).toFixed(2)),
          };
        }),
      });
    }

    if (url === "/model") {
      const sessionId = `ont_${randomBytes(4).toString("hex")}`;
      const documents = Array.isArray(body.documents)
        ? body.documents
        : Array.isArray(body.files)
          ? body.files
          : [];
      const ontologyText = buildSampleTurtle(documents);
      SESSIONS.set(sessionId, { documents, ontologyText });
      return sendJson(res, 200, {
        sessionId,
        modelingSummary: `Built ontology session ${sessionId} from ${documents.length} source document(s).`,
        ontologyFileName: `${sessionId}.ttl`,
        ontologyText,
      });
    }

    if (url === "/after") {
      const questions = Array.isArray(body.qaCases)
        ? body.qaCases
        : Array.isArray(body.questions)
          ? body.questions
          : [];
      const session = SESSIONS.get(body.sessionId);
      return sendJson(res, 200, {
        answers: questions.map((q) => {
          const started = performance.now();
          const answer = session
            ? `Ontology-grounded response (session ${body.sessionId})`
            : "Post-modeling response";
          return {
            qaPairId: q.id,
            answer,
            latencyMs: Number((performance.now() - started).toFixed(2)),
          };
        }),
      });
    }

    return sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    return sendJson(res, 500, {
      error: err instanceof Error ? err.message : String(err),
    });
  }
});

server.listen(port, "127.0.0.1", () => {
  console.log(
    `Node Staged HTTP Connector adapter listening on http://127.0.0.1:${port}`,
  );
});
