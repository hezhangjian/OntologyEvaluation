import type {
  AnswerChangeKind,
  AnswerMatchStatus,
  DatasetQuestion,
  JudgeMode,
  ReportQuestionComparison,
  ReportSummary,
  SubmittedAnswerItem,
} from "@ontology-evaluation/api/types";
import type {
  JudgeSingleResult,
  QuestionJudgeResult,
} from "./llm-judge.js";

export interface GradeSubmissionOptions {
  judgeMode?: JudgeMode;
  judgeModel?: string;
  judgeResults?: ReadonlyMap<string, QuestionJudgeResult>;
}

const VALID_MATCH_STATUSES = new Set<AnswerMatchStatus>([
  "correct",
  "partial",
  "wrong",
]);

function defaultScoreForStatus(status: AnswerMatchStatus): number {
  if (status === "correct") return 1;
  if (status === "partial") return 0.5;
  return 0;
}

function clampScore(raw: unknown, fallback: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return Number(Math.max(0, Math.min(1, raw)).toFixed(4));
  }
  return fallback;
}

function normalizeAnswerText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    // Normalize thousand separators inside numbers (e.g. 128,500 -> 128500)
    .replace(/(\d),(?=\d{3}(?:\D|$))/g, "$1")
    .replace(/\s+/g, " ")
    .replace(/[，。；：！？、“”‘’（）【】《》、,.!?;:'"()[\]{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Extracts mixed alphanumeric words/numbers and CJK characters/bigrams for bilingual F1 scoring.
 */
function extractUnits(normalized: string): string[] {
  if (!normalized) {
    return [];
  }
  const units: string[] = [];
  const latinOrNumberMatches =
    normalized.match(/[a-z0-9]+(?:\.[0-9]+)?/g) ?? [];
  units.push(...latinOrNumberMatches);

  const cjkRuns = normalized.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      units.push(run);
    } else {
      for (let i = 0; i < run.length; i += 1) {
        units.push(run[i]);
      }
      for (let i = 0; i < run.length - 1; i += 1) {
        units.push(run.slice(i, i + 2));
      }
    }
  }
  return units;
}

function extractNumbers(normalized: string): string[] {
  return normalized.match(/\d+(?:\.\d+)?/g) ?? [];
}

export function gradeSingleAnswer(
  expectedRaw: string,
  candidateRaw: string,
): { status: AnswerMatchStatus; score: number } {
  const expected = normalizeAnswerText(expectedRaw);
  const candidate = normalizeAnswerText(candidateRaw);

  if (!candidate) {
    return { status: "wrong", score: 0 };
  }
  if (!expected) {
    return { status: "partial", score: 0.5 };
  }
  if (candidate === expected) {
    return { status: "correct", score: 1 };
  }

  // Check if all expected numbers (when present) appear in the candidate answer
  const expectedNums = extractNumbers(expected);
  const candidateNums = new Set(extractNumbers(candidate));
  const allNumbersMatch =
    expectedNums.length === 0 || expectedNums.every(n => candidateNums.has(n));

  // Direct substring match when candidate includes the full expected answer without missing numbers
  const compactExpected = expected.replace(/\s+/g, "");
  const compactCandidate = candidate.replace(/\s+/g, "");
  if (
    compactExpected.length >= 2 &&
    compactCandidate.includes(compactExpected) &&
    allNumbersMatch
  ) {
    return { status: "correct", score: 1 };
  }

  const expUnits = extractUnits(expected);
  const candUnits = extractUnits(candidate);
  if (expUnits.length === 0 || candUnits.length === 0) {
    return { status: "wrong", score: 0 };
  }

  const candCounts = new Map<string, number>();
  for (const u of candUnits) {
    candCounts.set(u, (candCounts.get(u) ?? 0) + 1);
  }

  let overlap = 0;
  for (const u of expUnits) {
    const remaining = candCounts.get(u) ?? 0;
    if (remaining > 0) {
      overlap += 1;
      candCounts.set(u, remaining - 1);
    }
  }

  if (overlap === 0) {
    return { status: "wrong", score: 0 };
  }

  const precision = overlap / candUnits.length;
  const recall = overlap / expUnits.length;
  const f1 = Number(((2 * precision * recall) / (precision + recall)).toFixed(4));

  if ((f1 >= 0.82 || (recall >= 0.9 && precision >= 0.45)) && allNumbersMatch) {
    return { status: "correct", score: Math.max(f1, 0.9) };
  }
  if (f1 >= 0.4 || (recall >= 0.65 && allNumbersMatch)) {
    return { status: "partial", score: f1 };
  }
  return { status: "wrong", score: f1 };
}

function resolveStageGrade(
  expectedAnswer: string,
  candidateAnswer: string,
  overrideStatus?: AnswerMatchStatus,
  overrideScore?: number,
  llmResult?: JudgeSingleResult,
): { status: AnswerMatchStatus; score: number; reason?: string; usedLlm?: boolean } {
  if (overrideStatus && VALID_MATCH_STATUSES.has(overrideStatus)) {
    return {
      status: overrideStatus,
      score: clampScore(overrideScore, defaultScoreForStatus(overrideStatus)),
    };
  }
  if (llmResult) {
    return {
      status: llmResult.status,
      score:
        overrideScore !== undefined
          ? clampScore(overrideScore, llmResult.score)
          : llmResult.score,
      reason: llmResult.reason || undefined,
      usedLlm: true,
    };
  }
  const auto = gradeSingleAnswer(expectedAnswer, candidateAnswer);
  if (overrideScore !== undefined) {
    return { status: auto.status, score: clampScore(overrideScore, auto.score) };
  }
  return auto;
}

function statusRank(status: AnswerMatchStatus): number {
  if (status === "correct") return 2;
  if (status === "partial") return 1;
  return 0;
}

function classifyChange(
  beforeStatus: AnswerMatchStatus,
  beforeScore: number,
  afterStatus: AnswerMatchStatus,
  afterScore: number,
): AnswerChangeKind {
  const bRank = statusRank(beforeStatus);
  const aRank = statusRank(afterStatus);
  if (aRank > bRank) return "improved";
  if (aRank < bRank) return "regressed";
  if (afterScore - beforeScore >= 0.15) return "improved";
  if (beforeScore - afterScore >= 0.15) return "regressed";
  return "unchanged";
}

export function gradeBeforeAfterSubmission(
  questions: readonly DatasetQuestion[],
  submitted: readonly SubmittedAnswerItem[],
  options?: GradeSubmissionOptions,
): {
  summary: ReportSummary;
  items: ReportQuestionComparison[];
} {
  const judgeMode: JudgeMode = options?.judgeMode ?? "text";
  const judgeResults = options?.judgeResults;
  const byId = new Map<string, SubmittedAnswerItem>();
  const byQuestionText = new Map<string, SubmittedAnswerItem>();

  for (const ans of submitted) {
    if (ans.questionId?.trim()) {
      byId.set(ans.questionId.trim(), ans);
    }
    if (ans.question?.trim()) {
      byQuestionText.set(ans.question.trim().toLowerCase(), ans);
    }
  }

  const items: ReportQuestionComparison[] = [];
  let beforeCorrectCount = 0;
  let beforePartialCount = 0;
  let beforeWrongCount = 0;
  let beforeScoreSum = 0;

  let afterCorrectCount = 0;
  let afterPartialCount = 0;
  let afterWrongCount = 0;
  let afterScoreSum = 0;

  let improvedCount = 0;
  let unchangedCount = 0;
  let regressedCount = 0;

  questions.forEach((q, idx) => {
    const qId = q.id ?? `q_${idx + 1}`;
    const qText = q.question ?? "";

    const matched =
      byId.get(qId) ??
      byQuestionText.get(qText.trim().toLowerCase()) ??
      byId.get(String(idx + 1));

    const expectedAnswer =
      (q.expectedAnswer ?? "").trim() ||
      (matched?.expectedAnswer ?? "").trim();

    const beforeAnswer = matched?.beforeAnswer?.trim() ?? "";
    const afterAnswer = matched?.afterAnswer?.trim() ?? "";

    const judgeResult = judgeMode === "llm" ? judgeResults?.get(qId) : undefined;
    const isFallback = Boolean(judgeResult?.fallback);

    const beforeGrade = resolveStageGrade(
      expectedAnswer,
      beforeAnswer,
      matched?.beforeStatus,
      matched?.beforeScore,
      isFallback ? undefined : judgeResult?.before,
    );
    const afterGrade = resolveStageGrade(
      expectedAnswer,
      afterAnswer,
      matched?.afterStatus,
      matched?.afterScore,
      isFallback ? undefined : judgeResult?.after,
    );

    if (beforeGrade.status === "correct") beforeCorrectCount += 1;
    else if (beforeGrade.status === "partial") beforePartialCount += 1;
    else beforeWrongCount += 1;
    beforeScoreSum += beforeGrade.score;

    if (afterGrade.status === "correct") afterCorrectCount += 1;
    else if (afterGrade.status === "partial") afterPartialCount += 1;
    else afterWrongCount += 1;
    afterScoreSum += afterGrade.score;

    const change = classifyChange(
      beforeGrade.status,
      beforeGrade.score,
      afterGrade.status,
      afterGrade.score,
    );
    if (change === "improved") improvedCount += 1;
    else if (change === "regressed") regressedCount += 1;
    else unchangedCount += 1;

    const usedLlm = Boolean(beforeGrade.usedLlm || afterGrade.usedLlm);
    const judgeModel = usedLlm
      ? (judgeResult?.judgeModel ?? options?.judgeModel)
      : undefined;

    items.push({
      index: idx + 1,
      questionId: qId,
      question: qText,
      expectedAnswer,
      beforeAnswer,
      beforeStatus: beforeGrade.status,
      beforeScore: beforeGrade.score,
      ...(beforeGrade.reason ? { beforeReason: beforeGrade.reason } : {}),
      afterAnswer,
      afterStatus: afterGrade.status,
      afterScore: afterGrade.score,
      ...(afterGrade.reason ? { afterReason: afterGrade.reason } : {}),
      change,
      ...(judgeModel ? { judgeModel } : {}),
      ...(isFallback ? { judgeFallback: true } : {}),
    });
  });

  const totalQuestions = questions.length;
  const beforeAccuracy =
    totalQuestions > 0
      ? Number((beforeCorrectCount / totalQuestions).toFixed(4))
      : 0;
  const afterAccuracy =
    totalQuestions > 0
      ? Number((afterCorrectCount / totalQuestions).toFixed(4))
      : 0;
  const beforeAvgScore =
    totalQuestions > 0
      ? Number((beforeScoreSum / totalQuestions).toFixed(4))
      : 0;
  const afterAvgScore =
    totalQuestions > 0
      ? Number((afterScoreSum / totalQuestions).toFixed(4))
      : 0;

  return {
    summary: {
      totalQuestions,
      beforeCorrectCount,
      beforePartialCount,
      beforeWrongCount,
      beforeAccuracy,
      beforeAvgScore,
      afterCorrectCount,
      afterPartialCount,
      afterWrongCount,
      afterAccuracy,
      afterAvgScore,
      accuracyDelta: Number((afterAccuracy - beforeAccuracy).toFixed(4)),
      scoreDelta: Number((afterAvgScore - beforeAvgScore).toFixed(4)),
      improvedCount,
      unchangedCount,
      regressedCount,
      judgeMode,
    },
    items,
  };
}
