import type {
  EvaluationPackage,
  SubmittedAnswerItem,
} from "@ontology-evaluation/api/types";
import type { PlatformInternalRow } from "./platforms-service.js";

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === "object" && !Array.isArray(val);
}

function readStr(obj: Record<string, unknown>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
    if (typeof val === "number" && Number.isFinite(val)) {
      return String(val);
    }
  }
  return "";
}

export function extractSubmittedAnswers(payload: unknown): {
  answers: SubmittedAnswerItem[];
  modelingSummary: string;
} {
  let rawList: unknown[] = [];
  let modelingSummary = "";

  if (Array.isArray(payload)) {
    rawList = payload;
  } else if (isRecord(payload)) {
    modelingSummary = readStr(payload, [
      "modelingSummary",
      "modeling_summary",
      "ontologySummary",
      "ontology_summary",
      "summary",
    ]);
    if (Array.isArray(payload.answers)) {
      rawList = payload.answers;
    } else if (Array.isArray(payload.results)) {
      rawList = payload.results;
    } else if (Array.isArray(payload.items)) {
      rawList = payload.items;
    }
  }

  const answers: SubmittedAnswerItem[] = [];
  for (const entry of rawList) {
    if (!isRecord(entry)) continue;
    const questionId = readStr(entry, ["questionId", "question_id", "id"]);
    const question = readStr(entry, ["question", "prompt", "query"]);
    const beforeAnswer = readStr(entry, [
      "beforeAnswer",
      "before_answer",
      "before",
      "baselineAnswer",
      "baseline",
    ]);
    const afterAnswer = readStr(entry, [
      "afterAnswer",
      "after_answer",
      "after",
      "ontologyAnswer",
    ]);
    if (questionId || question) {
      answers.push({
        ...(questionId ? { questionId } : {}),
        ...(question ? { question } : {}),
        beforeAnswer,
        afterAnswer,
      });
    }
  }

  return { answers, modelingSummary };
}

function extractSingleStageMap(
  payload: unknown,
  stage: "before" | "after",
): Map<string, string> {
  const map = new Map<string, string>();
  const stageKeys =
    stage === "before"
      ? ["answer", "beforeAnswer", "before_answer", "before", "output"]
      : ["answer", "afterAnswer", "after_answer", "after", "output"];

  let rawList: unknown[] | null = null;
  if (Array.isArray(payload)) {
    rawList = payload;
  } else if (isRecord(payload)) {
    if (Array.isArray(payload.answers)) {
      rawList = payload.answers;
    } else if (Array.isArray(payload.results)) {
      rawList = payload.results;
    } else if (isRecord(payload.answers)) {
      for (const [k, v] of Object.entries(payload.answers)) {
        if (v !== undefined && v !== null) {
          map.set(k.trim(), String(v).trim());
        }
      }
      return map;
    }
  }

  if (rawList) {
    for (const item of rawList) {
      if (!isRecord(item)) continue;
      const key =
        readStr(item, ["questionId", "question_id", "id"]) ||
        readStr(item, ["question", "prompt"]);
      const val = readStr(item, stageKeys);
      if (key) {
        map.set(key, val);
      }
    }
  }
  return map;
}

async function callPlatformJson(
  platform: PlatformInternalRow,
  pathSuffix: string,
  options: { method: "GET" | "POST"; body?: unknown; timeoutMs: number },
): Promise<unknown> {
  const url = `${platform.base_url}${pathSuffix}`;
  const response = await fetch(url, {
    method: options.method,
    signal: AbortSignal.timeout(options.timeoutMs),
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(platform.api_key ? { Authorization: `Bearer ${platform.api_key}` } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });

  const text = await response.text();
  if (!response.ok) {
    const snippet = text.trim().slice(0, 240);
    throw new Error(
      `${options.method} ${url} failed with HTTP ${response.status}${snippet ? `: ${snippet}` : ""}`,
    );
  }
  if (!text.trim()) {
    return {};
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(`${options.method} ${url} did not return valid JSON.`);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export interface ConnectorCallbacks {
  isStillRunning: () => boolean;
  onExternalTaskId: (taskId: string) => void;
  onComplete: (result: {
    answers: SubmittedAnswerItem[];
    modelingSummary: string;
  }) => void;
  onFail: (errorMessage: string) => void;
}

export async function executeHttpConnectorEvaluation(
  platform: PlatformInternalRow,
  pkg: EvaluationPackage,
  callbacks: ConnectorCallbacks,
): Promise<void> {
  const timeoutMs = Math.max(5_000, platform.timeout_seconds * 1000);

  try {
    if (platform.integration_mode === "http_sync") {
      const payload = await callPlatformJson(platform, "/evaluate", {
        method: "POST",
        timeoutMs,
        body: {
          evaluationId: pkg.evaluationId,
          files: pkg.files,
          questions: pkg.questions,
        },
      });
      if (!callbacks.isStillRunning()) return;
      const parsed = extractSubmittedAnswers(payload);
      if (parsed.answers.length === 0) {
        throw new Error(
          "Platform /evaluate response returned zero answers. Expected { answers: [{ questionId, beforeAnswer, afterAnswer }] }.",
        );
      }
      callbacks.onComplete(parsed);
      return;
    }

    if (platform.integration_mode === "http_staged") {
      // Step 1: Query baseline answers before ontology modeling
      const beforePayload = await callPlatformJson(platform, "/before", {
        method: "POST",
        timeoutMs,
        body: {
          evaluationId: pkg.evaluationId,
          files: pkg.files,
          questions: pkg.questions,
        },
      });
      if (!callbacks.isStillRunning()) return;
      const beforeMap = extractSingleStageMap(beforePayload, "before");

      // Step 2: Trigger ontology modeling on source files
      const modelPayload = await callPlatformJson(platform, "/model", {
        method: "POST",
        timeoutMs,
        body: {
          evaluationId: pkg.evaluationId,
          files: pkg.files,
        },
      });
      if (!callbacks.isStillRunning()) return;
      const sessionId = isRecord(modelPayload)
        ? readStr(modelPayload, ["sessionId", "session_id", "ontologyId", "ontology_id", "id"])
        : "";
      const modelingSummary = isRecord(modelPayload)
        ? readStr(modelPayload, [
            "modelingSummary",
            "modeling_summary",
            "ontologySummary",
            "summary",
          ])
        : "";

      // Step 3: Query answers after ontology modeling
      const afterPayload = await callPlatformJson(platform, "/after", {
        method: "POST",
        timeoutMs,
        body: {
          evaluationId: pkg.evaluationId,
          sessionId: sessionId || null,
          files: pkg.files,
          questions: pkg.questions,
        },
      });
      if (!callbacks.isStillRunning()) return;
      const afterMap = extractSingleStageMap(afterPayload, "after");

      const combined: SubmittedAnswerItem[] = (pkg.questions ?? []).map(q => {
        const qId = q.id ?? "";
        const qText = q.question ?? "";
        return {
          questionId: qId,
          question: qText,
          beforeAnswer: beforeMap.get(qId) ?? beforeMap.get(qText) ?? "",
          afterAnswer: afterMap.get(qId) ?? afterMap.get(qText) ?? "",
        };
      });

      callbacks.onComplete({ answers: combined, modelingSummary });
      return;
    }

    if (platform.integration_mode === "http_async") {
      const createPayload = await callPlatformJson(platform, "/tasks", {
        method: "POST",
        timeoutMs: Math.min(timeoutMs, 30_000),
        body: {
          evaluationId: pkg.evaluationId,
          files: pkg.files,
          questions: pkg.questions,
          callbackUrl: pkg.submitUrl,
        },
      });
      if (!callbacks.isStillRunning()) return;

      if (isRecord(createPayload) && createPayload.status === "completed") {
        const parsed = extractSubmittedAnswers(createPayload);
        callbacks.onComplete(parsed);
        return;
      }

      const taskId = isRecord(createPayload)
        ? readStr(createPayload, ["taskId", "task_id", "id"])
        : "";
      if (!taskId) {
        throw new Error(
          "Platform POST /tasks must return { taskId: '...' } for async polling or callback.",
        );
      }
      callbacks.onExternalTaskId(taskId);

      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        await delay(1500);
        if (!callbacks.isStillRunning()) {
          // Evaluation was either completed via webhook callback or deleted
          return;
        }
        const pollPayload = await callPlatformJson(
          platform,
          `/tasks/${encodeURIComponent(taskId)}`,
          {
            method: "GET",
            timeoutMs: 15_000,
          },
        );
        if (!callbacks.isStillRunning()) return;

        if (!isRecord(pollPayload)) continue;
        const status = readStr(pollPayload, ["status", "state"]).toLowerCase();
        if (status === "completed" || status === "succeeded" || status === "done") {
          const parsed = extractSubmittedAnswers(pollPayload);
          callbacks.onComplete(parsed);
          return;
        }
        if (status === "failed" || status === "error") {
          const reason =
            readStr(pollPayload, ["errorMessage", "error", "message"]) ||
            `Async task '${taskId}' reported failure.`;
          throw new Error(reason);
        }
      }

      throw new Error(
        `Async task '${taskId}' timed out after ${platform.timeout_seconds}s without completing.`,
      );
    }
  } catch (err) {
    if (!callbacks.isStillRunning()) return;
    callbacks.onFail(
      err instanceof Error ? err.message : "Platform evaluation execution failed.",
    );
  }
}
