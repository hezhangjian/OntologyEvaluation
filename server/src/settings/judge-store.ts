import type {
  DatasetQuestion,
  JudgeSettings,
  JudgeTestResult,
  ReportQuestionComparison,
  ReportSummary,
  SubmittedAnswerItem,
  UpdateJudgeSettingsReq,
} from "@ontology-evaluation/api/types";
import { eq } from "drizzle-orm";
import type { AppDatabase } from "../db/index.js";
import { judgeAnswer, judgeSubmissionWithLlm } from "../lib/llm-judge.js";
import { gradeBeforeAfterSubmission } from "../lib/scorer.js";
import {
  ensureSystemSettingsTable,
  readStoredLlmSettings,
  systemSettings,
  type StoredLlmSettings,
} from "./llm-store.js";

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; message: string };

const JUDGE_SETTING_KEY = "judge";

export function isLlmConfiguredForJudge(llm: StoredLlmSettings): boolean {
  return llm.baseUrl.trim().length > 0 && llm.model.trim().length > 0;
}

export function readJudgeSettings(db: AppDatabase): JudgeSettings {
  ensureSystemSettingsTable(db);
  const row = db
    .select({ value: systemSettings.value })
    .from(systemSettings)
    .where(eq(systemSettings.key, JUDGE_SETTING_KEY))
    .get();

  if (!row || !row.value || typeof row.value !== "object") {
    return { enabled: false };
  }

  const parsed = row.value as Record<string, unknown>;
  return { enabled: Boolean(parsed.enabled) };
}

export function validateUpdateJudgeSettingsReq(
  db: AppDatabase,
  body: unknown,
): ValidationResult<UpdateJudgeSettingsReq> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, message: "Request body must be a JSON object." };
  }

  const input = body as Record<string, unknown>;
  if (typeof input.enabled !== "boolean") {
    return { ok: false, message: "enabled must be a boolean." };
  }

  if (input.enabled) {
    const llm = readStoredLlmSettings(db);
    if (!isLlmConfiguredForJudge(llm)) {
      return {
        ok: false,
        message:
          "Configure LLM settings (Base URL and Model) before enabling LLM-as-Judge.",
      };
    }
  }

  return {
    ok: true,
    value: { enabled: input.enabled },
  };
}

export function saveJudgeSettings(
  db: AppDatabase,
  req: UpdateJudgeSettingsReq,
): JudgeSettings {
  ensureSystemSettingsTable(db);
  const next: JudgeSettings = { enabled: Boolean(req.enabled) };

  db.insert(systemSettings)
    .values({ key: JUDGE_SETTING_KEY, value: next })
    .onConflictDoUpdate({
      target: systemSettings.key,
      set: { value: next },
    })
    .run();

  return next;
}

export async function testJudgeSettings(
  db: AppDatabase,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<ValidationResult<JudgeTestResult>> {
  ensureSystemSettingsTable(db);
  const llm = readStoredLlmSettings(db);
  if (!isLlmConfiguredForJudge(llm)) {
    return {
      ok: false,
      message:
        "Configure LLM settings (Base URL and Model) before testing LLM-as-Judge.",
    };
  }

  const startedAt = Date.now();
  try {
    const sample = await judgeAnswer(
      "该对象类型包含哪些属性？",
      "aaa(string)、a123132(string)、id(string)、aa2(string)、aaa3(string)",
      "本体中该对象类型列出的属性有：aaa、a123132、id、aa2、aaa3。",
      llm,
      fetchImpl,
    );
    return {
      ok: true,
      value: {
        ok: true,
        message:
          "Connected to configured LLM and completed sample semantic grading.",
        latencyMs: Date.now() - startedAt,
        provider: llm.provider,
        model: llm.model,
        sampleStatus: sample.status,
        sampleScore: sample.score,
        sampleReason: sample.reason,
      },
    };
  } catch (err) {
    return {
      ok: true,
      value: {
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : "Failed to connect to configured LLM.",
        latencyMs: Date.now() - startedAt,
        provider: llm.provider,
        model: llm.model,
      },
    };
  }
}

export async function gradeBeforeAfterWithActiveJudge(
  db: AppDatabase,
  questions: readonly DatasetQuestion[],
  submitted: readonly SubmittedAnswerItem[],
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<{
  summary: ReportSummary;
  items: ReportQuestionComparison[];
}> {
  const judgeSettings = readJudgeSettings(db);
  if (!judgeSettings.enabled) {
    return gradeBeforeAfterSubmission(questions, submitted);
  }

  const llm = readStoredLlmSettings(db);
  if (!isLlmConfiguredForJudge(llm)) {
    return gradeBeforeAfterSubmission(questions, submitted);
  }

  const judgeResults = await judgeSubmissionWithLlm(
    questions,
    submitted,
    llm,
    fetchImpl,
  );
  return gradeBeforeAfterSubmission(questions, submitted, {
    judgeMode: "llm",
    judgeModel: llm.model,
    judgeResults,
  });
}
