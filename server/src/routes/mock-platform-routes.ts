import type { FastifyInstance } from "fastify";
import { makeId } from "../lib/errors.js";
import { parseCsvRows } from "../lib/parsers.js";
import { parseJsonObject } from "./http-helpers.js";

interface MockFileInput {
  id?: string;
  filename?: string;
  mimeType?: string;
  content?: string | null;
}

interface MockQuestionInput {
  id?: string;
  question?: string;
}

interface ModeledEntitySession {
  sessionId: string;
  modelingSummary: string;
  records: Array<Record<string, string>>;
  rawLines: string[];
}

const mockSessions = new Map<string, ModeledEntitySession>();
const mockAsyncTasks = new Map<
  string,
  {
    status: "running" | "completed";
    readyAt: number;
    modelingSummary: string;
    answers: Array<{
      questionId: string;
      beforeAnswer: string;
      afterAnswer: string;
    }>;
  }
>();

/**
 * Builds a lightweight in-memory structured model from uploaded CSV/JSON/text files
 * so R&D teams can test http_sync, http_staged, and http_async end-to-end out of the box.
 */
function buildMockSession(files: readonly MockFileInput[]): ModeledEntitySession {
  const sessionId = makeId("sess");
  const tables: Array<{
    name: string;
    headers: string[];
    rows: Array<Record<string, string>>;
  }> = [];
  const rawLines: string[] = [];

  for (const file of files) {
    const text = (file.content ?? "").trim();
    if (!text) continue;
    const fname = file.filename ?? "source";

    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed) rawLines.push(trimmed);
    }

    if (
      fname.toLowerCase().endsWith(".csv") ||
      (file.mimeType ?? "").toLowerCase().includes("csv")
    ) {
      const rows = parseCsvRows(text);
      if (rows.length >= 2) {
        const headers = rows[0];
        const objRows = rows.slice(1).map(r => {
          const obj: Record<string, string> = {};
          headers.forEach((h, i) => {
            if (h) obj[h] = r[i] ?? "";
          });
          return obj;
        });
        tables.push({ name: fname, headers, rows: objRows });
      }
    } else if (fname.toLowerCase().endsWith(".json")) {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (Array.isArray(parsed)) {
          const objRows: Array<Record<string, string>> = [];
          const headerSet = new Set<string>();
          for (const item of parsed) {
            if (item && typeof item === "object" && !Array.isArray(item)) {
              const rec: Record<string, string> = {};
              for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
                headerSet.add(k);
                rec[k] = v === null || v === undefined ? "" : String(v);
              }
              objRows.push(rec);
            }
          }
          if (objRows.length > 0) {
            tables.push({ name: fname, headers: [...headerSet], rows: objRows });
          }
        }
      } catch {
        // Keep rawLines fallback
      }
    }
  }

  // Perform natural foreign-key join across parsed tables sharing a common ID column
  let joinedRecords: Array<Record<string, string>> = [];
  for (const table of tables) {
    if (joinedRecords.length === 0) {
      joinedRecords = [...table.rows];
      continue;
    }
    const existingKeys = new Set(Object.keys(joinedRecords[0] ?? {}));
    const sharedKey = table.headers.find(
      h => existingKeys.has(h) && /(id|_id|code|编号|编码)$/i.test(h),
    );
    if (sharedKey) {
      const lookup = new Map<string, Record<string, string>>();
      for (const r of table.rows) {
        if (r[sharedKey]) lookup.set(r[sharedKey], r);
      }
      joinedRecords = joinedRecords.map(rec => {
        const match = rec[sharedKey] ? lookup.get(rec[sharedKey]) : undefined;
        return match ? { ...match, ...rec } : rec;
      });
      for (const r of table.rows) {
        if (!joinedRecords.some(jr => jr[sharedKey] === r[sharedKey])) {
          joinedRecords.push(r);
        }
      }
    } else {
      joinedRecords.push(...table.rows);
    }
  }

  // Also parse "Key: Value" / "Key：Value" lines from Markdown/TXT documents into attributes
  for (const line of rawLines) {
    const kv = line.match(/^[-*#\s]*([^:：]{2,30})[:：]\s*(.+)$/);
    if (kv) {
      joinedRecords.push({ [kv[1].trim()]: kv[2].trim() });
    }
  }

  const attrSet = new Set<string>();
  for (const rec of joinedRecords) {
    for (const k of Object.keys(rec)) attrSet.add(k);
  }

  const modelingSummary =
    tables.length > 0
      ? `Built ontology model from ${files.length} source file(s): ${tables.length} entity class(es), ${attrSet.size} attribute(s), ${joinedRecords.length} linked instance(s).`
      : `Built document concept index from ${files.length} source file(s) (${rawLines.length} text segments).`;

  const session: ModeledEntitySession = {
    sessionId,
    modelingSummary,
    records: joinedRecords,
    rawLines,
  };
  mockSessions.set(sessionId, session);
  return session;
}

function answerBeforeModeling(rawLines: readonly string[], question: string): string {
  // Simulates naive pre-modeling retrieval: single-line substring grep without cross-table join
  if (rawLines.length === 0) {
    return "No source data available.";
  }
  const tokens =
    question
      .toLowerCase()
      .match(/[a-z0-9_]{2,}|[\u4e00-\u9fff]{2}/g) ?? [];
  let bestLine = "";
  let bestHits = 0;
  for (const line of rawLines) {
    const lower = line.toLowerCase();
    let hits = 0;
    for (const tok of tokens) {
      if (lower.includes(tok)) hits += 1;
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestLine = line;
    }
  }
  if (bestHits <= 1 || bestLine.includes(",")) {
    return "Unable to resolve cross-field answer from unmodeled raw files.";
  }
  return bestLine.slice(0, 120);
}

function answerAfterModeling(
  session: ModeledEntitySession,
  question: string,
): string {
  const qLower = question.toLowerCase();

  // Match structured records whose attribute values appear in the question
  let bestRecord: Record<string, string> | null = null;
  let bestScore = 0;
  for (const rec of session.records) {
    let score = 0;
    for (const val of Object.values(rec)) {
      const cleanVal = val.trim().toLowerCase();
      if (cleanVal.length >= 2 && qLower.includes(cleanVal)) {
        score += cleanVal.length;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestRecord = rec;
    }
  }

  if (bestRecord) {
    // Check if a specific attribute name is mentioned in the question
    for (const [key, val] of Object.entries(bestRecord)) {
      const cleanKey = key.trim().toLowerCase();
      if (
        cleanKey.length >= 2 &&
        qLower.includes(cleanKey) &&
        val.trim() &&
        !qLower.includes(val.trim().toLowerCase())
      ) {
        return val.trim();
      }
    }
    // Otherwise return non-matching attributes of the matched entity
    const remaining = Object.entries(bestRecord)
      .filter(([, v]) => v.trim() && !qLower.includes(v.trim().toLowerCase()))
      .map(([k, v]) => `${k}: ${v}`);
    if (remaining.length > 0) {
      return remaining.join("; ");
    }
  }

  // Fallback to best raw line
  return answerBeforeModeling(session.rawLines, question);
}

export async function registerMockPlatformRoutes(
  app: FastifyInstance,
): Promise<void> {
  // 1. Reference Sync HTTP Adapter (/mock/http-sync)
  app.get("/mock/http-sync/health", async () => ({
    ok: true,
    mode: "http_sync",
    name: "Reference Sync HTTP Platform",
  }));

  app.post("/mock/http-sync/evaluate", async req => {
    const body = parseJsonObject<{
      evaluationId?: string;
      files?: MockFileInput[];
      questions?: MockQuestionInput[];
    }>(req);
    const session = buildMockSession(body.files ?? []);
    const answers = (body.questions ?? []).map(q => ({
      questionId: q.id ?? "",
      beforeAnswer: answerBeforeModeling(session.rawLines, q.question ?? ""),
      afterAnswer: answerAfterModeling(session, q.question ?? ""),
    }));
    return {
      modelingSummary: session.modelingSummary,
      answers,
    };
  });

  // 2. Reference Staged HTTP Adapter (/mock/http-staged: /before -> /model -> /after)
  app.get("/mock/http-staged/health", async () => ({
    ok: true,
    mode: "http_staged",
    name: "Reference Staged HTTP Platform",
  }));

  app.post("/mock/http-staged/before", async req => {
    const body = parseJsonObject<{
      files?: MockFileInput[];
      questions?: MockQuestionInput[];
    }>(req);
    const session = buildMockSession(body.files ?? []);
    return {
      answers: (body.questions ?? []).map(q => ({
        questionId: q.id ?? "",
        answer: answerBeforeModeling(session.rawLines, q.question ?? ""),
      })),
    };
  });

  app.post("/mock/http-staged/model", async req => {
    const body = parseJsonObject<{ files?: MockFileInput[] }>(req);
    const session = buildMockSession(body.files ?? []);
    return {
      sessionId: session.sessionId,
      modelingSummary: session.modelingSummary,
    };
  });

  app.post("/mock/http-staged/after", async req => {
    const body = parseJsonObject<{
      sessionId?: string;
      files?: MockFileInput[];
      questions?: MockQuestionInput[];
    }>(req);
    const session =
      (body.sessionId ? mockSessions.get(body.sessionId) : undefined) ??
      buildMockSession(body.files ?? []);
    return {
      answers: (body.questions ?? []).map(q => ({
        questionId: q.id ?? "",
        answer: answerAfterModeling(session, q.question ?? ""),
      })),
    };
  });

  // 3. Reference Async HTTP Adapter (/mock/http-async: POST /tasks + GET /tasks/:taskId)
  app.get("/mock/http-async/health", async () => ({
    ok: true,
    mode: "http_async",
    name: "Reference Async HTTP Platform",
  }));

  app.post("/mock/http-async/tasks", async req => {
    const body = parseJsonObject<{
      files?: MockFileInput[];
      questions?: MockQuestionInput[];
    }>(req);
    const taskId = makeId("task");
    const session = buildMockSession(body.files ?? []);
    const answers = (body.questions ?? []).map(q => ({
      questionId: q.id ?? "",
      beforeAnswer: answerBeforeModeling(session.rawLines, q.question ?? ""),
      afterAnswer: answerAfterModeling(session, q.question ?? ""),
    }));
    mockAsyncTasks.set(taskId, {
      status: "running",
      readyAt: Date.now() + 1200,
      modelingSummary: session.modelingSummary,
      answers,
    });
    return { taskId, status: "running" };
  });

  app.get("/mock/http-async/tasks/:taskId", async (req, reply) => {
    const { taskId } = req.params as { taskId: string };
    const task = mockAsyncTasks.get(taskId);
    if (!task) {
      return reply.code(404).send({ error: "Task not found" });
    }
    if (Date.now() < task.readyAt) {
      return { taskId, status: "running" };
    }
    task.status = "completed";
    return {
      taskId,
      status: "completed",
      modelingSummary: task.modelingSummary,
      answers: task.answers,
    };
  });
}
