import type {
  CalibrateJudgeReq,
  CalibrateJudgeResult,
  JudgeSettings,
  JudgeTestResult,
  UpdateJudgeSettingsReq,
} from '@ontology-evaluation/api/types';
import { eq } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.js';
import { ValidationError } from '../shared/errors.js';
import {
  type GradedQaComparison,
  type GradedSummaryMetrics,
  gradeQaComparisons,
  type ScorableQaCase,
  type SubmittedQaAnswer,
} from '../shared/scorer.js';
import {
  judgeQaPairsWithLlm,
  judgeSingleAnswerWithLlm,
} from './llm-judge.js';
import {
  ensureSystemSettingTable,
  readStoredLlmSettings,
  systemSetting,
  type StoredLlmSettings,
} from './llm-store.js';

const JUDGE_SETTING_KEY = 'judge';

export function isLlmConfiguredForJudge(llm: StoredLlmSettings): boolean {
  return llm.baseUrl.trim().length > 0 && llm.model.trim().length > 0;
}

export function readJudgeSettings(db: AppDatabase): JudgeSettings {
  ensureSystemSettingTable(db);
  const row = db
    .select({ value: systemSetting.value })
    .from(systemSetting)
    .where(eq(systemSetting.key, JUDGE_SETTING_KEY))
    .get();

  if (!row || !row.value || typeof row.value !== 'object') {
    return { enabled: false };
  }
  const record = row.value as Record<string, unknown>;
  return { enabled: Boolean(record.enabled) };
}

export function saveJudgeSettings(
  db: AppDatabase,
  req: UpdateJudgeSettingsReq,
): JudgeSettings {
  ensureSystemSettingTable(db);
  if (req.enabled) {
    const llm = readStoredLlmSettings(db);
    if (!isLlmConfiguredForJudge(llm)) {
      throw new ValidationError(
        'Configure LLM settings (Base URL and Model) before enabling LLM-as-Judge.',
      );
    }
  }

  const next: JudgeSettings = { enabled: Boolean(req.enabled) };
  const updatedAt = new Date().toISOString();

  db.insert(systemSetting)
    .values({ key: JUDGE_SETTING_KEY, value: next, updatedAt })
    .onConflictDoUpdate({
      target: systemSetting.key,
      set: { value: next, updatedAt },
    })
    .run();

  return next;
}

export async function testJudgeConnection(
  db: AppDatabase,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<JudgeTestResult> {
  ensureSystemSettingTable(db);
  const llm = readStoredLlmSettings(db);
  if (!isLlmConfiguredForJudge(llm)) {
    throw new ValidationError(
      'Configure LLM settings (Base URL and Model) before testing LLM-as-Judge.',
    );
  }

  const startedAt = Date.now();
  try {
    const sample = await judgeSingleAnswerWithLlm(
      'Which attributes belong to the Order entity?',
      'order_id (string), customer_id (string), amount (decimal)',
      'The Order entity defines attributes: order_id, customer_id, and amount.',
      llm,
      fetchImpl,
    );
    return {
      ok: true,
      message:
        'Connected to configured LLM and completed sample semantic grading.',
      latencyMs: Date.now() - startedAt,
      provider: llm.provider,
      model: llm.model,
      sampleStatus: sample.status,
      sampleScore: sample.score,
      sampleReason: sample.reason ?? '',
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? err.message
          : 'Failed to connect to configured LLM.',
      latencyMs: Date.now() - startedAt,
      provider: llm.provider,
      model: llm.model,
    };
  }
}

export async function gradeWithActiveJudge(
  db: AppDatabase,
  qaCases: readonly ScorableQaCase[],
  submitted: readonly SubmittedQaAnswer[],
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  abortSignal?: AbortSignal,
): Promise<{
  summary: GradedSummaryMetrics;
  items: GradedQaComparison[];
}> {
  const judgeSettings = readJudgeSettings(db);
  if (!judgeSettings.enabled) {
    return gradeQaComparisons(qaCases, submitted);
  }

  const llm = readStoredLlmSettings(db);
  if (!isLlmConfiguredForJudge(llm)) {
    return gradeQaComparisons(qaCases, submitted);
  }

  const judgeResults = await judgeQaPairsWithLlm(
    qaCases,
    submitted,
    llm,
    fetchImpl,
    abortSignal,
  );
  return gradeQaComparisons(qaCases, submitted, {
    judgeMode: 'llm',
    judgeModel: llm.model,
    judgeResults,
  });
}

export async function calibrateJudgeCase(
  db: AppDatabase,
  req: CalibrateJudgeReq,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<CalibrateJudgeResult> {
  ensureSystemSettingTable(db);
  const startedAt = Date.now();
  const qaCase: ScorableQaCase = {
    id: 'qa_calibrate',
    question: req.question.trim(),
    answer: req.answer.trim(),
    gradingRubric: req.gradingRubric?.trim() || undefined,
  };
  const submitted: SubmittedQaAnswer = {
    qaPairId: 'qa_calibrate',
    question: qaCase.question,
    beforeAnswer: req.beforeAnswer?.trim() || '',
    afterAnswer: req.afterAnswer.trim(),
  };

  const textGraded = gradeQaComparisons([qaCase], [submitted]);
  const textItem = textGraded.items[0];
  const textBeforeStatus = textItem?.beforeStatus ?? 'wrong';
  const textBeforeScore = textItem?.beforeScore ?? 0;
  const textAfterStatus = textItem?.afterStatus ?? 'wrong';
  const textAfterScore = textItem?.afterScore ?? 0;

  const llm = readStoredLlmSettings(db);
  if (!isLlmConfiguredForJudge(llm)) {
    return {
      textBeforeStatus,
      textBeforeScore,
      textAfterStatus,
      textAfterScore,
      llmConfigured: false,
      llmModel: null,
      llmBeforeStatus: null,
      llmBeforeScore: null,
      llmBeforeReason: null,
      llmAfterStatus: null,
      llmAfterScore: null,
      llmAfterReason: null,
      llmError: null,
      agreementOnAfter: null,
      latencyMs: Date.now() - startedAt,
    };
  }

  try {
    const map = await judgeQaPairsWithLlm([qaCase], [submitted], llm, fetchImpl);
    const llmPair = map.get('qa_calibrate');
    const isFallback = Boolean(llmPair?.fallback);
    const llmBeforeStatus = isFallback ? null : (llmPair?.before.status ?? null);
    const llmAfterStatus = isFallback ? null : (llmPair?.after.status ?? null);
    return {
      textBeforeStatus,
      textBeforeScore,
      textAfterStatus,
      textAfterScore,
      llmConfigured: true,
      llmModel: llm.model,
      llmBeforeStatus,
      llmBeforeScore: isFallback ? null : (llmPair?.before.score ?? null),
      llmBeforeReason: isFallback ? null : (llmPair?.before.reason ?? null),
      llmAfterStatus,
      llmAfterScore: isFallback ? null : (llmPair?.after.score ?? null),
      llmAfterReason: isFallback ? null : (llmPair?.after.reason ?? null),
      llmError: llmPair?.judgeError ?? null,
      agreementOnAfter:
        llmAfterStatus !== null ? llmAfterStatus === textAfterStatus : null,
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    return {
      textBeforeStatus,
      textBeforeScore,
      textAfterStatus,
      textAfterScore,
      llmConfigured: true,
      llmModel: llm.model,
      llmBeforeStatus: null,
      llmBeforeScore: null,
      llmBeforeReason: null,
      llmAfterStatus: null,
      llmAfterScore: null,
      llmAfterReason: null,
      llmError: err instanceof Error ? err.message : String(err),
      agreementOnAfter: null,
      latencyMs: Date.now() - startedAt,
    };
  }
}
