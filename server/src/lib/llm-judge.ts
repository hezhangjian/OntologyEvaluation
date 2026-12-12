import {
  LlmProvider,
  type AnswerMatchStatus,
  type DatasetQuestion,
  type SubmittedAnswerItem,
} from "@ontology-evaluation/api/types";
import type { StoredLlmSettings } from "../settings/llm-store.js";

export type LlmJudgeConfig = StoredLlmSettings;

export interface JudgeSingleResult {
  status: AnswerMatchStatus;
  score: number;
  reason: string;
}

export interface QuestionJudgeResult {
  before?: JudgeSingleResult;
  after?: JudgeSingleResult;
  judgeModel: string;
  fallback?: boolean;
}

const VALID_STATUSES = new Set<AnswerMatchStatus>([
  "correct",
  "partial",
  "wrong",
]);
const MAX_CONCURRENCY = 3;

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

export function resolveOpenAiChatCompletionsUrl(
  baseUrl: string,
  provider: LlmProvider = LlmProvider["openai-compatible"],
): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) {
    return clean;
  }
  if (provider === LlmProvider.openai) {
    try {
      const parsed = new URL(clean);
      if (!parsed.pathname || parsed.pathname === "/") {
        return `${clean}/v1/chat/completions`;
      }
    } catch {
      // Fall back to appending /chat/completions directly.
    }
  }
  return `${clean}/chat/completions`;
}

export function resolveAnthropicMessagesUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.endsWith("/v1/messages") || clean.endsWith("/messages")) {
    return clean;
  }
  if (clean.endsWith("/v1")) {
    return `${clean}/messages`;
  }
  return `${clean}/v1/messages`;
}

export function resolveGeminiGenerateContentUrl(
  baseUrl: string,
  model: string,
): string {
  const clean = baseUrl.trim().replace(/\/+$/, "");
  if (clean.includes(":generateContent")) {
    return clean;
  }
  const cleanModel = model.trim().replace(/^models\//, "");
  const encodedModel = encodeURIComponent(cleanModel);
  if (clean.endsWith("/v1beta") || clean.endsWith("/v1")) {
    return `${clean}/models/${encodedModel}:generateContent`;
  }
  return `${clean}/v1beta/models/${encodedModel}:generateContent`;
}

export function parseJsonFromModelOutput(rawContent: string): unknown {
  const trimmed = rawContent.trim();
  if (!trimmed) {
    throw new Error("Model returned empty content.");
  }

  // Strip optional markdown code fences such as ```json ... ```
  const fenceMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const unfenced = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    return JSON.parse(unfenced);
  } catch {
    const start = unfenced.indexOf("{");
    const end = unfenced.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(unfenced.slice(start, end + 1));
    }
    throw new Error("Model output is not valid JSON.");
  }
}

function normalizeSingleResult(raw: unknown): JudgeSingleResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Judge item must be a JSON object.");
  }
  const obj = raw as Record<string, unknown>;
  const rawStatus =
    typeof obj.status === "string" ? obj.status.trim().toLowerCase() : "";
  if (!VALID_STATUSES.has(rawStatus as AnswerMatchStatus)) {
    throw new Error(`Invalid judge status '${String(obj.status)}'.`);
  }
  const status = rawStatus as AnswerMatchStatus;
  const score = clampScore(obj.score, defaultScoreForStatus(status));
  const reason =
    typeof obj.reason === "string" ? obj.reason.trim().slice(0, 500) : "";

  return { status, score, reason };
}

async function callLlmCompletion(
  systemPrompt: string,
  userPrompt: string,
  config: LlmJudgeConfig,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<string> {
  const timeoutMs = Math.max(
    1000,
    Math.min(600_000, config.timeoutSeconds * 1000),
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const apiKey = config.apiKey.trim();

  try {
    if (config.provider === LlmProvider.anthropic) {
      const url = resolveAnthropicMessagesUrl(config.baseUrl);
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "anthropic-version": "2023-06-01",
      };
      if (apiKey) {
        headers["x-api-key"] = apiKey;
      }

      const response = await fetchImpl(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          model: config.model,
          max_tokens: 1024,
          temperature: config.temperature,
          system: systemPrompt,
          messages: [{ role: "user", content: userPrompt }],
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`LLM endpoint returned HTTP ${response.status}.`);
      }

      const data = (await response.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = (data.content ?? [])
        .map((part) => (typeof part?.text === "string" ? part.text : ""))
        .join("\n")
        .trim();
      if (!text) {
        throw new Error("Anthropic response missing text content.");
      }
      return text;
    }

    if (config.provider === LlmProvider.gemini) {
      const url = resolveGeminiGenerateContentUrl(config.baseUrl, config.model);
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (apiKey) {
        headers["x-goog-api-key"] = apiKey;
      }

      const response = await fetchImpl(url, {
        method: "POST",
        headers,
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemPrompt }],
          },
          contents: [
            {
              role: "user",
              parts: [{ text: userPrompt }],
            },
          ],
          generationConfig: {
            temperature: config.temperature,
          },
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`LLM endpoint returned HTTP ${response.status}.`);
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string }>;
          };
        }>;
      };
      const text = (data.candidates?.[0]?.content?.parts ?? [])
        .map((part) => (typeof part?.text === "string" ? part.text : ""))
        .join("\n")
        .trim();
      if (!text) {
        throw new Error("Gemini response missing candidate text.");
      }
      return text;
    }

    const url = resolveOpenAiChatCompletionsUrl(
      config.baseUrl,
      config.provider,
    );
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const response = await fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: config.model,
        temperature: config.temperature,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`LLM endpoint returned HTTP ${response.status}.`);
    }

    const data = (await response.json()) as {
      choices?: Array<{
        message?: {
          content?: string | Array<{ type?: string; text?: string }>;
        };
      }>;
    };

    const rawContent = data?.choices?.[0]?.message?.content;
    if (typeof rawContent === "string") {
      return rawContent;
    }
    if (Array.isArray(rawContent)) {
      return rawContent
        .map((part) => (typeof part?.text === "string" ? part.text : ""))
        .join("\n")
        .trim();
    }
    throw new Error("LLM response missing choices[0].message.content.");
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`LLM request timed out after ${config.timeoutSeconds}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function withSingleRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch {
    return fn();
  }
}

const SINGLE_SYSTEM_PROMPT = [
  "你是一名严谨的本体评测语义判分专家。",
  "请判断「候选答案」与「标准答案」在语义上是否一致：",
  "1. 列举顺序不同、Markdown 格式/加粗、括号类型标注（如 (string)）增减、同义改写、以及不影响核心结论的补充说明均不扣分；",
  "2. 只有当关键事实、核心实体/属性或关键数值缺失、矛盾或错误时才降级为 partial 或 wrong；",
  "3. 严格仅输出一个 JSON 对象，不要输出其他解释文字，格式如下：",
  '{"status":"correct|partial|wrong","score":0.0到1.0之间的数字,"reason":"用中文一句话简明说明判定依据"}',
].join("\n");

const PAIR_SYSTEM_PROMPT = [
  "你是一名严谨的本体评测语义判分专家。",
  "请分别判断「建模前回答 (before)」和「建模后回答 (after)」与「标准答案」在语义上是否一致：",
  "1. 列举顺序不同、Markdown 格式/加粗、括号类型标注（如 (string)）增减、同义改写、以及不影响核心结论的补充说明均不扣分；",
  "2. 只有当关键事实、核心实体/属性或关键数值缺失、矛盾或错误时才降级为 partial 或 wrong；",
  "3. 严格仅输出一个 JSON 对象，不要输出其他解释文字，格式如下：",
  '{"before":{"status":"correct|partial|wrong","score":0.0到1.0,"reason":"中文一句话说明"},"after":{"status":"correct|partial|wrong","score":0.0到1.0,"reason":"中文一句话说明"}}',
].join("\n");

export async function judgeAnswer(
  question: string,
  expectedAnswer: string,
  candidateAnswer: string,
  config: LlmJudgeConfig,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<JudgeSingleResult> {
  if (!candidateAnswer.trim()) {
    return { status: "wrong", score: 0, reason: "候选答案为空。" };
  }

  return withSingleRetry(async () => {
    const userPrompt = [
      `问题：${question}`,
      `标准答案：${expectedAnswer}`,
      `候选答案：${candidateAnswer}`,
    ].join("\n");

    const raw = await callLlmCompletion(
      SINGLE_SYSTEM_PROMPT,
      userPrompt,
      config,
      fetchImpl,
    );
    return normalizeSingleResult(parseJsonFromModelOutput(raw));
  });
}

export async function judgeBeforeAfterPair(
  question: string,
  expectedAnswer: string,
  beforeAnswer: string,
  afterAnswer: string,
  config: LlmJudgeConfig,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<{ before: JudgeSingleResult; after: JudgeSingleResult }> {
  const beforeEmpty = !beforeAnswer.trim();
  const afterEmpty = !afterAnswer.trim();

  if (beforeEmpty && afterEmpty) {
    return {
      before: { status: "wrong", score: 0, reason: "建模前未提供回答。" },
      after: { status: "wrong", score: 0, reason: "建模后未提供回答。" },
    };
  }

  if (beforeEmpty) {
    const after = await judgeAnswer(
      question,
      expectedAnswer,
      afterAnswer,
      config,
      fetchImpl,
    );
    return {
      before: { status: "wrong", score: 0, reason: "建模前未提供回答。" },
      after,
    };
  }

  if (afterEmpty) {
    const before = await judgeAnswer(
      question,
      expectedAnswer,
      beforeAnswer,
      config,
      fetchImpl,
    );
    return {
      before,
      after: { status: "wrong", score: 0, reason: "建模后未提供回答。" },
    };
  }

  return withSingleRetry(async () => {
    const userPrompt = [
      `问题：${question}`,
      `标准答案：${expectedAnswer}`,
      `建模前回答 (before)：${beforeAnswer}`,
      `建模后回答 (after)：${afterAnswer}`,
    ].join("\n");

    const raw = await callLlmCompletion(
      PAIR_SYSTEM_PROMPT,
      userPrompt,
      config,
      fetchImpl,
    );

    const parsed = parseJsonFromModelOutput(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Pair judge output must be a JSON object.");
    }
    const obj = parsed as Record<string, unknown>;
    return {
      before: normalizeSingleResult(obj.before),
      after: normalizeSingleResult(obj.after),
    };
  });
}

export async function judgeSubmissionWithLlm(
  questions: readonly DatasetQuestion[],
  submitted: readonly SubmittedAnswerItem[],
  config: LlmJudgeConfig,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<Map<string, QuestionJudgeResult>> {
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

  const results = new Map<string, QuestionJudgeResult>();

  interface PendingTask {
    questionId: string;
    question: string;
    expectedAnswer: string;
    beforeAnswer: string;
    afterAnswer: string;
    needBefore: boolean;
    needAfter: boolean;
  }

  const tasks: PendingTask[] = [];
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
      questionId: qId,
      question: qText,
      expectedAnswer,
      beforeAnswer,
      afterAnswer,
      needBefore: !hasBeforeOverride,
      needAfter: !hasAfterOverride,
    });
  });

  let cursor = 0;
  const workerCount = Math.min(MAX_CONCURRENCY, tasks.length);

  async function runWorker(): Promise<void> {
    while (cursor < tasks.length) {
      const task = tasks[cursor];
      cursor += 1;
      try {
        if (task.needBefore && task.needAfter) {
          const pair = await judgeBeforeAfterPair(
            task.question,
            task.expectedAnswer,
            task.beforeAnswer,
            task.afterAnswer,
            config,
            fetchImpl,
          );
          results.set(task.questionId, {
            before: pair.before,
            after: pair.after,
            judgeModel: config.model,
          });
        } else if (task.needBefore) {
          const before = await judgeAnswer(
            task.question,
            task.expectedAnswer,
            task.beforeAnswer,
            config,
            fetchImpl,
          );
          results.set(task.questionId, {
            before,
            judgeModel: config.model,
          });
        } else if (task.needAfter) {
          const after = await judgeAnswer(
            task.question,
            task.expectedAnswer,
            task.afterAnswer,
            config,
            fetchImpl,
          );
          results.set(task.questionId, {
            after,
            judgeModel: config.model,
          });
        }
      } catch {
        results.set(task.questionId, {
          judgeModel: config.model,
          fallback: true,
        });
      }
    }
  }

  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}
