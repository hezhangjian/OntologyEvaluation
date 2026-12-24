import {
  computeLatencyPercentiles,
  exactMcNemarPValue,
  wilsonInterval95,
} from './stats.js';

export type AnswerMatchStatus = 'correct' | 'partial' | 'wrong';
export type AnswerChangeKind = 'improved' | 'unchanged' | 'regressed';
export type JudgeMode = 'text' | 'llm';

export interface ScorableQaCase {
  id?: string;
  question: string;
  answer: string;
  category?: string;
  difficulty?: string;
  tags?: readonly string[];
  gradingRubric?: string;
}

export interface SubmittedQaAnswer {
  qaPairId?: string;
  questionId?: string;
  question?: string;
  answer?: string;
  expectedAnswer?: string;
  beforeAnswer?: string;
  afterAnswer?: string;
  beforeStatus?: AnswerMatchStatus;
  beforeScore?: number;
  afterStatus?: AnswerMatchStatus;
  afterScore?: number;
  beforeLatencyMs?: number;
  afterLatencyMs?: number;
}

export interface LlmStageJudgment {
  status: AnswerMatchStatus;
  score: number;
  reason?: string;
}

export interface LlmPairJudgment {
  before: LlmStageJudgment;
  after: LlmStageJudgment;
  judgeModel?: string;
  judgeLatencyMs?: number;
  fallback?: boolean;
  judgeError?: string;
}

export interface DimensionBreakdownMetric {
  label: string;
  total: number;
  beforeAccuracy: number;
  afterAccuracy: number;
  accuracyDelta: number;
}

export interface GradedQaComparison {
  index: number;
  qaPairId: string;
  question: string;
  answer: string;
  category?: string;
  difficulty?: string;
  tags?: string[];
  beforeAnswer: string;
  beforeStatus: AnswerMatchStatus;
  beforeScore: number;
  beforeReason?: string;
  afterAnswer: string;
  afterStatus: AnswerMatchStatus;
  afterScore: number;
  afterReason?: string;
  change: AnswerChangeKind;
  judgeModel?: string;
  judgeFallback?: boolean;
  judgeError?: string;
  judgeLatencyMs?: number;
  beforeLatencyMs?: number;
  afterLatencyMs?: number;
  humanReviewed?: boolean;
  reviewNote?: string;
  reviewedAt?: string;
}

export interface GradedSummaryMetrics {
  totalQuestions: number;
  beforeCorrectCount: number;
  beforePartialCount: number;
  beforeWrongCount: number;
  beforeAccuracy: number;
  beforeAvgScore: number;
  afterCorrectCount: number;
  afterPartialCount: number;
  afterWrongCount: number;
  afterAccuracy: number;
  afterAvgScore: number;
  accuracyDelta: number;
  scoreDelta: number;
  improvedCount: number;
  unchangedCount: number;
  regressedCount: number;
  judgeMode: JudgeMode;
  fallbackCount: number;
  humanReviewedCount: number;
  categoryBreakdown?: DimensionBreakdownMetric[];
  difficultyBreakdown?: DimensionBreakdownMetric[];
  avgBeforeLatencyMs: number | null;
  avgAfterLatencyMs: number | null;
  p95AfterLatencyMs: number | null;
  beforeCiLow: number;
  beforeCiHigh: number;
  afterCiLow: number;
  afterCiHigh: number;
  mcnemarPValue: number | null;
  isStatisticallySignificant: boolean;
}

const VALID_MATCH_STATUSES = new Set<AnswerMatchStatus>([
  'correct',
  'partial',
  'wrong',
]);

export function defaultScoreForStatus(status: AnswerMatchStatus): number {
  if (status === 'correct') {
    return 1;
  }
  if (status === 'partial') {
    return 0.5;
  }
  return 0;
}

export function clampScore(raw: unknown, fallback: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return Number(Math.max(0, Math.min(1, raw)).toFixed(4));
  }
  return fallback;
}

function normalizeAnswerText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/[，。；：！？、“”‘’（）【】《》、,.!?;:'"()[\]{}]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractUnits(normalized: string): string[] {
  if (!normalized) {
    return [];
  }
  const units: string[] = [];
  const latinOrNumbers = normalized.match(/[a-z0-9]+(?:\.[0-9]+)?/g) ?? [];
  units.push(...latinOrNumbers);

  const cjkRuns = normalized.match(/[\u4e00-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      units.push(run);
    } else {
      for (let i = 0; i < run.length; i += 1) {
        units.push(run[i]!);
      }
      for (let i = 0; i < run.length - 1; i += 1) {
        units.push(run.slice(i, i + 2));
      }
    }
  }
  return units;
}

function extractNumbers(normalized: string): string[] {
  return normalized.match(/-?\d+(?:\.\d+)?/g) ?? [];
}

function hasImmediateNegationBefore(
  compactCandidate: string,
  compactReference: string,
): boolean {
  const idx = compactCandidate.indexOf(compactReference);
  if (idx <= 0) {
    return false;
  }
  const prefix = compactCandidate.slice(Math.max(0, idx - 6), idx);
  return /(?:不是|并非|不是的|而非|非|not|no|never|isn't|isnt|wasn't|wasnt)$/i.test(
    prefix,
  );
}

export function gradeSingleAnswer(
  referenceRaw: string,
  candidateRaw: string,
): { status: AnswerMatchStatus; score: number } {
  const reference = normalizeAnswerText(referenceRaw);
  const candidate = normalizeAnswerText(candidateRaw);

  if (!candidate) {
    return { status: 'wrong', score: 0 };
  }
  if (!reference) {
    return { status: 'partial', score: 0.5 };
  }
  if (candidate === reference) {
    return { status: 'correct', score: 1 };
  }

  const refNums = extractNumbers(reference);
  const candNums = new Set(extractNumbers(candidate));
  const allNumbersMatch =
    refNums.length === 0 || refNums.every((num) => candNums.has(num));

  const compactRef = reference.replace(/\s+/g, '');
  const compactCand = candidate.replace(/\s+/g, '');
  if (
    compactRef.length >= 2 &&
    compactCand.includes(compactRef) &&
    hasImmediateNegationBefore(compactCand, compactRef)
  ) {
    return { status: 'wrong', score: 0 };
  }
  if (
    compactRef.length >= 2 &&
    compactCand.includes(compactRef) &&
    allNumbersMatch
  ) {
    return { status: 'correct', score: 1 };
  }

  const refUnits = extractUnits(reference);
  const candUnits = extractUnits(candidate);
  if (refUnits.length === 0 || candUnits.length === 0) {
    return { status: 'wrong', score: 0 };
  }

  const candCounts = new Map<string, number>();
  for (const unit of candUnits) {
    candCounts.set(unit, (candCounts.get(unit) ?? 0) + 1);
  }

  let overlap = 0;
  for (const unit of refUnits) {
    const remaining = candCounts.get(unit) ?? 0;
    if (remaining > 0) {
      overlap += 1;
      candCounts.set(unit, remaining - 1);
    }
  }

  if (overlap === 0) {
    return { status: 'wrong', score: 0 };
  }

  const precision = overlap / candUnits.length;
  const recall = overlap / refUnits.length;
  const f1 = Number(
    ((2 * precision * recall) / (precision + recall)).toFixed(4),
  );

  if ((f1 >= 0.82 || (recall >= 0.9 && precision >= 0.45)) && allNumbersMatch) {
    return { status: 'correct', score: Math.max(f1, 0.9) };
  }
  if (f1 >= 0.4 || (recall >= 0.65 && allNumbersMatch)) {
    return { status: 'partial', score: f1 };
  }
  return { status: 'wrong', score: f1 };
}

function statusRank(status: AnswerMatchStatus): number {
  if (status === 'correct') {
    return 2;
  }
  if (status === 'partial') {
    return 1;
  }
  return 0;
}

export function classifyAnswerChange(
  beforeStatus: AnswerMatchStatus,
  beforeScore: number,
  afterStatus: AnswerMatchStatus,
  afterScore: number,
): AnswerChangeKind {
  const bRank = statusRank(beforeStatus);
  const aRank = statusRank(afterStatus);
  if (aRank > bRank) {
    return 'improved';
  }
  if (aRank < bRank) {
    return 'regressed';
  }
  if (afterScore - beforeScore >= 0.15) {
    return 'improved';
  }
  if (beforeScore - afterScore >= 0.15) {
    return 'regressed';
  }
  return 'unchanged';
}

function resolveStageGrade(
  referenceAnswer: string,
  candidateAnswer: string,
  overrideStatus?: AnswerMatchStatus,
  overrideScore?: number,
  llmResult?: LlmStageJudgment,
): {
  status: AnswerMatchStatus;
  score: number;
  reason?: string;
  usedLlm?: boolean;
} {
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
  const auto = gradeSingleAnswer(referenceAnswer, candidateAnswer);
  if (overrideScore !== undefined) {
    return {
      status: auto.status,
      score: clampScore(overrideScore, auto.score),
    };
  }
  return auto;
}

function buildDimensionBreakdown(
  items: readonly GradedQaComparison[],
  extractor: (item: GradedQaComparison) => string | undefined | null,
): DimensionBreakdownMetric[] {
  const buckets = new Map<
    string,
    { total: number; beforeCorrect: number; afterCorrect: number }
  >();
  for (const item of items) {
    const label = (extractor(item) ?? '').trim();
    if (!label) {
      continue;
    }
    const acc = buckets.get(label) ?? {
      total: 0,
      beforeCorrect: 0,
      afterCorrect: 0,
    };
    acc.total += 1;
    if (item.beforeStatus === 'correct') {
      acc.beforeCorrect += 1;
    }
    if (item.afterStatus === 'correct') {
      acc.afterCorrect += 1;
    }
    buckets.set(label, acc);
  }
  return [...buckets.entries()]
    .sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]))
    .map(([label, stats]) => {
      const beforeAccuracy = Number(
        (stats.beforeCorrect / stats.total).toFixed(4),
      );
      const afterAccuracy = Number(
        (stats.afterCorrect / stats.total).toFixed(4),
      );
      return {
        label,
        total: stats.total,
        beforeAccuracy,
        afterAccuracy,
        accuracyDelta: Number((afterAccuracy - beforeAccuracy).toFixed(4)),
      };
    });
}

export function computeSummaryMetrics(
  items: readonly GradedQaComparison[],
  judgeMode: JudgeMode = 'text',
): GradedSummaryMetrics {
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
  let fallbackCount = 0;
  let humanReviewedCount = 0;
  let solvedPairs = 0;
  let brokenPairs = 0;
  const beforeLatencies: number[] = [];
  const afterLatencies: number[] = [];

  for (const item of items) {
    if (item.beforeStatus === 'correct') {
      beforeCorrectCount += 1;
    } else if (item.beforeStatus === 'partial') {
      beforePartialCount += 1;
    } else {
      beforeWrongCount += 1;
    }
    beforeScoreSum += item.beforeScore;

    if (item.afterStatus === 'correct') {
      afterCorrectCount += 1;
    } else if (item.afterStatus === 'partial') {
      afterPartialCount += 1;
    } else {
      afterWrongCount += 1;
    }
    afterScoreSum += item.afterScore;

    if (item.change === 'improved') {
      improvedCount += 1;
    } else if (item.change === 'regressed') {
      regressedCount += 1;
    } else {
      unchangedCount += 1;
    }

    const beforePass = item.beforeStatus === 'correct';
    const afterPass = item.afterStatus === 'correct';
    if (!beforePass && afterPass) {
      solvedPairs += 1;
    } else if (beforePass && !afterPass) {
      brokenPairs += 1;
    }

    if (item.judgeFallback) {
      fallbackCount += 1;
    }
    if (item.humanReviewed) {
      humanReviewedCount += 1;
    }
    if (typeof item.beforeLatencyMs === 'number') {
      beforeLatencies.push(item.beforeLatencyMs);
    }
    if (typeof item.afterLatencyMs === 'number') {
      afterLatencies.push(item.afterLatencyMs);
    }
  }

  const totalQuestions = items.length;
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

  const beforeLatencyStats = computeLatencyPercentiles(beforeLatencies);
  const afterLatencyStats = computeLatencyPercentiles(afterLatencies);
  const categoryBreakdown = buildDimensionBreakdown(items, (i) => i.category);
  const difficultyBreakdown = buildDimensionBreakdown(
    items,
    (i) => i.difficulty,
  );
  const beforeCi = wilsonInterval95(beforeCorrectCount, totalQuestions);
  const afterCi = wilsonInterval95(afterCorrectCount, totalQuestions);
  const mcnemarPValue =
    solvedPairs + brokenPairs > 0
      ? exactMcNemarPValue(solvedPairs, brokenPairs)
      : null;

  return {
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
    fallbackCount,
    humanReviewedCount,
    ...(categoryBreakdown.length > 0 ? { categoryBreakdown } : {}),
    ...(difficultyBreakdown.length > 0 ? { difficultyBreakdown } : {}),
    avgBeforeLatencyMs: beforeLatencyStats.avgMs,
    avgAfterLatencyMs: afterLatencyStats.avgMs,
    p95AfterLatencyMs: afterLatencyStats.p95Ms,
    beforeCiLow: beforeCi.low,
    beforeCiHigh: beforeCi.high,
    afterCiLow: afterCi.low,
    afterCiHigh: afterCi.high,
    mcnemarPValue,
    isStatisticallySignificant: mcnemarPValue !== null && mcnemarPValue < 0.05,
  };
}

export function gradeQaComparisons(
  qaCases: readonly ScorableQaCase[],
  submitted: readonly SubmittedQaAnswer[],
  options?: {
    judgeMode?: JudgeMode;
    judgeModel?: string;
    judgeResults?: ReadonlyMap<string, LlmPairJudgment>;
  },
): {
  summary: GradedSummaryMetrics;
  items: GradedQaComparison[];
} {
  const judgeMode: JudgeMode = options?.judgeMode ?? 'text';
  const judgeResults = options?.judgeResults;
  const byId = new Map<string, SubmittedQaAnswer>();
  const byQuestionText = new Map<string, SubmittedQaAnswer>();

  for (const ans of submitted) {
    const idKey = ans.qaPairId?.trim() || ans.questionId?.trim();
    if (idKey) {
      byId.set(idKey, ans);
    }
    if (ans.question?.trim()) {
      byQuestionText.set(ans.question.trim().toLowerCase(), ans);
    }
  }

  const items: GradedQaComparison[] = qaCases.map((qa, idx) => {
    const qaPairId = qa.id ?? `qa_${idx + 1}`;
    const questionText = qa.question;
    const matched =
      byId.get(qaPairId) ??
      byQuestionText.get(questionText.trim().toLowerCase()) ??
      byId.get(String(idx + 1));

    const referenceAnswer =
      qa.answer.trim() ||
      (matched?.answer ?? matched?.expectedAnswer ?? '').trim();
    const beforeAnswer = matched?.beforeAnswer?.trim() ?? '';
    const afterAnswer = matched?.afterAnswer?.trim() ?? '';

    const judgeResult =
      judgeMode === 'llm' ? judgeResults?.get(qaPairId) : undefined;
    const isFallback = Boolean(judgeResult?.fallback);

    const beforeGrade = resolveStageGrade(
      referenceAnswer,
      beforeAnswer,
      matched?.beforeStatus,
      matched?.beforeScore,
      isFallback ? undefined : judgeResult?.before,
    );
    const afterGrade = resolveStageGrade(
      referenceAnswer,
      afterAnswer,
      matched?.afterStatus,
      matched?.afterScore,
      isFallback ? undefined : judgeResult?.after,
    );

    const change = classifyAnswerChange(
      beforeGrade.status,
      beforeGrade.score,
      afterGrade.status,
      afterGrade.score,
    );
    const usedLlm = Boolean(beforeGrade.usedLlm || afterGrade.usedLlm);
    const judgeModel = usedLlm
      ? (judgeResult?.judgeModel ?? options?.judgeModel)
      : undefined;

    return {
      index: idx + 1,
      qaPairId,
      question: questionText,
      answer: referenceAnswer,
      ...(qa.category ? { category: qa.category } : {}),
      ...(qa.difficulty ? { difficulty: qa.difficulty } : {}),
      ...(qa.tags && qa.tags.length > 0 ? { tags: [...qa.tags] } : {}),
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
      ...(judgeResult?.judgeError
        ? { judgeError: judgeResult.judgeError }
        : {}),
      ...(typeof judgeResult?.judgeLatencyMs === 'number'
        ? { judgeLatencyMs: judgeResult.judgeLatencyMs }
        : {}),
      ...(typeof matched?.beforeLatencyMs === 'number' &&
      Number.isFinite(matched.beforeLatencyMs)
        ? { beforeLatencyMs: Math.max(0, Math.round(matched.beforeLatencyMs)) }
        : {}),
      ...(typeof matched?.afterLatencyMs === 'number' &&
      Number.isFinite(matched.afterLatencyMs)
        ? { afterLatencyMs: Math.max(0, Math.round(matched.afterLatencyMs)) }
        : {}),
    };
  });

  return {
    summary: computeSummaryMetrics(items, judgeMode),
    items,
  };
}
