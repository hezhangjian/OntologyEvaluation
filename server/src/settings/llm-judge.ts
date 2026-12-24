import {
  type AnswerMatchStatus,
  clampScore,
  defaultScoreForStatus,
  type LlmPairJudgment,
  type LlmStageJudgment,
  type ScorableQaCase,
  type SubmittedQaAnswer,
} from '../shared/scorer.js';
import {
  callLlmCompletion,
  type LlmClientConfig,
  NonRetryableJudgeError,
  parseJsonFromModelOutput,
} from './llm-client.js';

const VALID_STATUSES = new Set<AnswerMatchStatus>([
  'correct',
  'partial',
  'wrong',
]);
const MAX_CONCURRENCY = 3;

function normalizeSingleResult(raw: unknown): LlmStageJudgment {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('Judge item must be a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  const rawStatus =
    typeof obj.status === 'string' ? obj.status.trim().toLowerCase() : '';
  if (!VALID_STATUSES.has(rawStatus as AnswerMatchStatus)) {
    throw new Error(`Invalid judge status '${String(obj.status)}'.`);
  }
  const status = rawStatus as AnswerMatchStatus;
  const score = clampScore(obj.score, defaultScoreForStatus(status));
  const reason =
    typeof obj.reason === 'string' ? obj.reason.trim().slice(0, 500) : '';

  return { status, score, reason };
}

async function withSingleRetry<T>(
  fn: () => Promise<T>,
  backoffMs = 0,
): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof NonRetryableJudgeError) {
      throw err;
    }
    if (backoffMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
    }
    return fn();
  }
}

const SINGLE_SYSTEM_PROMPT = [
  'You are a strict, impartial ontology evaluation judge.',
  'Evaluate whether the candidate answer matches the reference answer semantically:',
  '1. Differences in list ordering, Markdown formatting, type annotations, or harmless extra context must not be penalized.',
  '2. Downgrade to partial or wrong only when core facts, entities, attributes, or numbers are missing, contradicted, or incorrect.',
  '3. Reply with a single JSON object only:',
  '{"status":"correct|partial|wrong","score":0.0..1.0,"reason":"concise one-sentence explanation"}',
].join('\n');

const BLIND_PAIR_SYSTEM_PROMPT = [
  'You are a strict, impartial ontology evaluation judge.',
  'Independently evaluate two anonymized candidate answers (responseA and responseB, presented in randomized order) against the reference answer:',
  '1. Differences in list ordering, Markdown formatting, type annotations, or harmless extra context must not be penalized.',
  '2. Downgrade to partial or wrong only when core facts, entities, attributes, or numbers are missing, contradicted, or incorrect.',
  '3. Reply with a single JSON object only:',
  '{"responseA":{"status":"correct|partial|wrong","score":0.0..1.0,"reason":"concise explanation"},"responseB":{"status":"correct|partial|wrong","score":0.0..1.0,"reason":"concise explanation"}}',
].join('\n');

export async function judgeSingleAnswerWithLlm(
  question: string,
  referenceAnswer: string,
  candidateAnswer: string,
  config: LlmClientConfig,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  gradingRubric?: string,
  abortSignal?: AbortSignal,
): Promise<LlmStageJudgment> {
  if (!candidateAnswer.trim()) {
    return { status: 'wrong', score: 0, reason: 'Candidate answer is empty.' };
  }

  const backoffMs = fetchImpl === globalThis.fetch ? 250 : 0;
  return withSingleRetry(async () => {
    const promptLines = [
      `Question: ${question}`,
      `Reference Answer: ${referenceAnswer}`,
    ];
    if (gradingRubric?.trim()) {
      promptLines.push(`Grading Rubric: ${gradingRubric.trim()}`);
    }
    promptLines.push(`Candidate Answer: ${candidateAnswer}`);

    const raw = await callLlmCompletion(
      SINGLE_SYSTEM_PROMPT,
      promptLines.join('\n'),
      config,
      fetchImpl,
      abortSignal,
    );
    return normalizeSingleResult(parseJsonFromModelOutput(raw));
  }, backoffMs);
}

export async function judgeBeforeAfterPairWithLlm(
  question: string,
  referenceAnswer: string,
  beforeAnswer: string,
  afterAnswer: string,
  config: LlmClientConfig,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  gradingRubric?: string,
  abortSignal?: AbortSignal,
  randomFn: () => number = Math.random,
): Promise<{ before: LlmStageJudgment; after: LlmStageJudgment }> {
  const beforeEmpty = !beforeAnswer.trim();
  const afterEmpty = !afterAnswer.trim();

  if (beforeEmpty && afterEmpty) {
    return {
      before: { status: 'wrong', score: 0, reason: 'Before answer is empty.' },
      after: { status: 'wrong', score: 0, reason: 'After answer is empty.' },
    };
  }
  if (beforeEmpty) {
    const after = await judgeSingleAnswerWithLlm(
      question,
      referenceAnswer,
      afterAnswer,
      config,
      fetchImpl,
      gradingRubric,
      abortSignal,
    );
    return {
      before: { status: 'wrong', score: 0, reason: 'Before answer is empty.' },
      after,
    };
  }
  if (afterEmpty) {
    const before = await judgeSingleAnswerWithLlm(
      question,
      referenceAnswer,
      beforeAnswer,
      config,
      fetchImpl,
      gradingRubric,
      abortSignal,
    );
    return {
      before,
      after: { status: 'wrong', score: 0, reason: 'After answer is empty.' },
    };
  }

  const backoffMs = fetchImpl === globalThis.fetch ? 250 : 0;
  // Randomly swap candidate slots so the LLM judge is blind to before vs. after position.
  const swapSlots = randomFn() < 0.5;
  const answerA = swapSlots ? afterAnswer : beforeAnswer;
  const answerB = swapSlots ? beforeAnswer : afterAnswer;

  return withSingleRetry(async () => {
    const promptLines = [
      `Question: ${question}`,
      `Reference Answer: ${referenceAnswer}`,
    ];
    if (gradingRubric?.trim()) {
      promptLines.push(`Grading Rubric: ${gradingRubric.trim()}`);
    }
    promptLines.push(
      `Candidate Answer A (responseA): ${answerA}`,
      `Candidate Answer B (responseB): ${answerB}`,
    );

    const raw = await callLlmCompletion(
      BLIND_PAIR_SYSTEM_PROMPT,
      promptLines.join('\n'),
      config,
      fetchImpl,
      abortSignal,
    );

    const parsed = parseJsonFromModelOutput(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Pair judge output must be a JSON object.');
    }
    const obj = parsed as Record<string, unknown>;

    if (obj.responseA !== undefined && obj.responseB !== undefined) {
      const resA = normalizeSingleResult(obj.responseA);
      const resB = normalizeSingleResult(obj.responseB);
      return swapSlots
        ? { before: resB, after: resA }
        : { before: resA, after: resB };
    }

    return {
      before: normalizeSingleResult(obj.before),
      after: normalizeSingleResult(obj.after),
    };
  }, backoffMs);
}

export async function judgeQaPairsWithLlm(
  qaCases: readonly ScorableQaCase[],
  submitted: readonly SubmittedQaAnswer[],
  config: LlmClientConfig,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  abortSignal?: AbortSignal,
): Promise<Map<string, LlmPairJudgment>> {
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

  interface PendingTask {
    qaPairId: string;
    question: string;
    referenceAnswer: string;
    gradingRubric?: string;
    beforeAnswer: string;
    afterAnswer: string;
    needBefore: boolean;
    needAfter: boolean;
  }

  const tasks: PendingTask[] = [];
  qaCases.forEach((qa, idx) => {
    const qaPairId = qa.id ?? `qa_${idx + 1}`;
    const matched =
      byId.get(qaPairId) ??
      byQuestionText.get(qa.question.trim().toLowerCase()) ??
      byId.get(String(idx + 1));

    const referenceAnswer =
      qa.answer.trim() ||
      (matched?.answer ?? matched?.expectedAnswer ?? '').trim();
    if (!referenceAnswer) {
      return;
    }
    const beforeAnswer = matched?.beforeAnswer?.trim() ?? '';
    const afterAnswer = matched?.afterAnswer?.trim() ?? '';

    const hasBeforeOverride =
      matched?.beforeStatus !== undefined &&
      VALID_STATUSES.has(matched.beforeStatus);
    const hasAfterOverride =
      matched?.afterStatus !== undefined &&
      VALID_STATUSES.has(matched.afterStatus);

    if (hasBeforeOverride && hasAfterOverride) {
      return;
    }

    tasks.push({
      qaPairId,
      question: qa.question,
      referenceAnswer,
      gradingRubric: qa.gradingRubric?.trim() || undefined,
      beforeAnswer,
      afterAnswer,
      needBefore: !hasBeforeOverride,
      needAfter: !hasAfterOverride,
    });
  });

  const results = new Map<string, LlmPairJudgment>();
  let cursor = 0;

  async function runWorker(): Promise<void> {
    while (cursor < tasks.length) {
      if (abortSignal?.aborted) {
        return;
      }
      const task = tasks[cursor]!;
      cursor += 1;
      const startedAt = Date.now();
      try {
        if (task.needBefore && task.needAfter) {
          const pair = await judgeBeforeAfterPairWithLlm(
            task.question,
            task.referenceAnswer,
            task.beforeAnswer,
            task.afterAnswer,
            config,
            fetchImpl,
            task.gradingRubric,
            abortSignal,
          );
          results.set(task.qaPairId, {
            before: pair.before,
            after: pair.after,
            judgeModel: config.model,
            judgeLatencyMs: Math.max(1, Date.now() - startedAt),
          });
        } else if (task.needBefore) {
          const before = await judgeSingleAnswerWithLlm(
            task.question,
            task.referenceAnswer,
            task.beforeAnswer,
            config,
            fetchImpl,
            task.gradingRubric,
            abortSignal,
          );
          results.set(task.qaPairId, {
            before,
            after: { status: 'wrong', score: 0 },
            judgeModel: config.model,
            judgeLatencyMs: Math.max(1, Date.now() - startedAt),
          });
        } else if (task.needAfter) {
          const after = await judgeSingleAnswerWithLlm(
            task.question,
            task.referenceAnswer,
            task.afterAnswer,
            config,
            fetchImpl,
            task.gradingRubric,
            abortSignal,
          );
          results.set(task.qaPairId, {
            before: { status: 'wrong', score: 0 },
            after,
            judgeModel: config.model,
            judgeLatencyMs: Math.max(1, Date.now() - startedAt),
          });
        }
      } catch (err) {
        if (abortSignal?.aborted) {
          return;
        }
        const errMsg =
          err instanceof Error
            ? err.message.slice(0, 300)
            : String(err).slice(0, 300);
        results.set(task.qaPairId, {
          before: { status: 'wrong', score: 0 },
          after: { status: 'wrong', score: 0 },
          judgeModel: config.model,
          fallback: true,
          judgeError: errMsg,
          judgeLatencyMs: Math.max(1, Date.now() - startedAt),
        });
      }
    }
  }

  const workerCount = Math.min(MAX_CONCURRENCY, tasks.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}
