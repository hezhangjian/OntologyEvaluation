import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  LlmProvider,
  type DatasetQuestion,
  type SubmittedAnswerItem,
} from "@ontology-evaluation/api/types";
import { openDatabase } from "./db/index.js";
import {
  judgeAnswer,
  judgeSubmissionWithLlm,
  parseJsonFromModelOutput,
  type LlmJudgeConfig,
} from "./lib/llm-judge.js";
import {
  gradeBeforeAfterSubmission,
  gradeSingleAnswer,
} from "./lib/scorer.js";
import {
  readJudgeSettings,
  saveJudgeSettings,
  validateUpdateJudgeSettingsReq,
} from "./settings/judge-store.js";
import { maskApiKey, saveLlmSettings } from "./settings/llm-store.js";

const MOCK_CONFIG: LlmJudgeConfig = {
  provider: LlmProvider["openai-compatible"],
  baseUrl: "http://mock-llm.local/v1",
  apiKey: "sk-secret-judge-key-987654",
  model: "mock-judge-v1",
  temperature: 0,
  timeoutSeconds: 5,
};

function makeChatCompletionResponse(content: string): Response {
  return new Response(
    JSON.stringify({
      choices: [{ message: { content } }],
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
}

describe("LLM-as-Judge unit tests", () => {
  const attributeExpected =
    "aaa(string)、a123132(string)、id(string)、aa2(string)、aaa3(string)";
  const attributeBefore = "原始文档草稿中只提到了 aaa、aa2。";
  const attributeAfter =
    "本体中该对象类型列出的属性有：aaa、a123132、id、aa2、aaa3。原始文档草稿中实际列出的属性为：aaa、aa2、aaa3。";

  it("parses JSON wrapped in markdown code fences", () => {
    const parsed = parseJsonFromModelOutput(
      '```json\n{"status":"correct","score":1,"reason":"语义完全一致"}\n```',
    ) as { status: string; score: number; reason: string };
    assert.equal(parsed.status, "correct");
    assert.equal(parsed.score, 1);
    assert.equal(parsed.reason, "语义完全一致");
  });

  it("grades semantically equivalent attribute-list case as correct with LLM while text matching grades wrong", async () => {
    const textAfter = gradeSingleAnswer(attributeExpected, attributeAfter);
    assert.equal(textAfter.status, "wrong");

    const questions: DatasetQuestion[] = [
      {
        id: "q_attr",
        question: "该对象类型包含哪些属性？",
        expectedAnswer: attributeExpected,
      },
    ];
    const submitted: SubmittedAnswerItem[] = [
      {
        questionId: "q_attr",
        beforeAnswer: attributeBefore,
        afterAnswer: attributeAfter,
      },
    ];

    const textReport = gradeBeforeAfterSubmission(questions, submitted);
    assert.equal(textReport.summary.judgeMode, "text");
    assert.equal(textReport.items[0]?.afterStatus, "wrong");
    assert.equal(textReport.items[0]?.change, "unchanged");

    const mockFetch: typeof globalThis.fetch = async () =>
      makeChatCompletionResponse(
        '```json\n{"before":{"status":"wrong","score":0.2,"reason":"仅命中2个属性，缺失关键属性。"},"after":{"status":"correct","score":1,"reason":"五个属性全部命中，语义完全一致。"}}\n```',
      );

    const judgeResults = await judgeSubmissionWithLlm(
      questions,
      submitted,
      MOCK_CONFIG,
      mockFetch,
    );
    const llmReport = gradeBeforeAfterSubmission(questions, submitted, {
      judgeMode: "llm",
      judgeModel: MOCK_CONFIG.model,
      judgeResults,
    });

    assert.equal(llmReport.summary.judgeMode, "llm");
    assert.equal(llmReport.items[0]?.beforeStatus, "wrong");
    assert.equal(llmReport.items[0]?.afterStatus, "correct");
    assert.equal(llmReport.items[0]?.change, "improved");
    assert.equal(llmReport.items[0]?.judgeModel, "mock-judge-v1");
    assert.ok(llmReport.items[0]?.afterReason?.includes("五个属性全部命中"));
  });

  it("supports Anthropic and Gemini LLM providers configured in llm-store", async () => {
    let anthropicUrl = "";
    let anthropicHeader = "";
    const anthropicFetch: typeof globalThis.fetch = async (input, init) => {
      anthropicUrl = String(input);
      anthropicHeader = String(
        (init?.headers as Record<string, string>)?.["x-api-key"] ?? "",
      );
      return new Response(
        JSON.stringify({
          content: [
            {
              type: "text",
              text: '{"status":"correct","score":1,"reason":"Anthropic语义一致"}',
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const anthropicRes = await judgeAnswer(
      "Q",
      "A",
      "A",
      {
        ...MOCK_CONFIG,
        provider: LlmProvider.anthropic,
        baseUrl: "https://api.anthropic.com",
        model: "claude-sonnet-4-5",
      },
      anthropicFetch,
    );
    assert.equal(anthropicUrl, "https://api.anthropic.com/v1/messages");
    assert.equal(anthropicHeader, MOCK_CONFIG.apiKey);
    assert.equal(anthropicRes.status, "correct");

    let geminiUrl = "";
    let geminiHeader = "";
    const geminiFetch: typeof globalThis.fetch = async (input, init) => {
      geminiUrl = String(input);
      geminiHeader = String(
        (init?.headers as Record<string, string>)?.["x-goog-api-key"] ?? "",
      );
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '{"status":"partial","score":0.5,"reason":"Gemini部分一致"}',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };

    const geminiRes = await judgeAnswer(
      "Q",
      "A",
      "half A",
      {
        ...MOCK_CONFIG,
        provider: LlmProvider.gemini,
        baseUrl: "https://generativelanguage.googleapis.com",
        model: "gemini-2.5-pro",
      },
      geminiFetch,
    );
    assert.equal(
      geminiUrl,
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent",
    );
    assert.equal(geminiHeader, MOCK_CONFIG.apiKey);
    assert.equal(geminiRes.status, "partial");
  });

  it("requires LLM settings to be configured before enabling judge in system_settings", () => {
    const db = openDatabase(":memory:");
    try {
      assert.deepEqual(readJudgeSettings(db), { enabled: false });

      const beforeLlm = validateUpdateJudgeSettingsReq(db, { enabled: true });
      assert.equal(beforeLlm.ok, false);

      saveLlmSettings(db, {
        provider: LlmProvider["openai-compatible"],
        baseUrl: "http://mock-llm.local/v1",
        model: "mock-judge-v1",
        apiKey: "sk-test-12345678",
      });

      const afterLlm = validateUpdateJudgeSettingsReq(db, { enabled: true });
      assert.equal(afterLlm.ok, true);
      if (afterLlm.ok) {
        assert.deepEqual(saveJudgeSettings(db, afterLlm.value), {
          enabled: true,
        });
      }
      assert.deepEqual(readJudgeSettings(db), { enabled: true });
    } finally {
      db.$client.close();
    }
  });

  it("keeps explicit beforeStatus/afterStatus overrides above LLM judgment", async () => {
    let fetchCalls = 0;
    const mockFetch: typeof globalThis.fetch = async () => {
      fetchCalls += 1;
      return makeChatCompletionResponse(
        JSON.stringify({
          before: { status: "wrong", score: 0, reason: "wrong" },
          after: { status: "wrong", score: 0, reason: "wrong" },
        }),
      );
    };

    const questions: DatasetQuestion[] = [
      { id: "q1", question: "Q1", expectedAnswer: "A" },
    ];
    const submitted: SubmittedAnswerItem[] = [
      {
        questionId: "q1",
        beforeAnswer: "X",
        afterAnswer: "Y",
        beforeStatus: "partial",
        beforeScore: 0.6,
        afterStatus: "correct",
        afterScore: 1,
      },
    ];

    const judgeResults = await judgeSubmissionWithLlm(
      questions,
      submitted,
      MOCK_CONFIG,
      mockFetch,
    );
    assert.equal(fetchCalls, 0);

    const graded = gradeBeforeAfterSubmission(questions, submitted, {
      judgeMode: "llm",
      judgeModel: MOCK_CONFIG.model,
      judgeResults,
    });
    assert.equal(graded.items[0]?.beforeStatus, "partial");
    assert.equal(graded.items[0]?.beforeScore, 0.6);
    assert.equal(graded.items[0]?.afterStatus, "correct");
    assert.equal(graded.items[0]?.afterScore, 1);
    assert.equal(graded.items[0]?.change, "improved");
  });

  it("falls back to text matching with judgeFallback=true on invalid JSON or timeout", async () => {
    let attempts = 0;
    const badJsonFetch: typeof globalThis.fetch = async () => {
      attempts += 1;
      return makeChatCompletionResponse("not-valid-json-at-all");
    };

    const questions: DatasetQuestion[] = [
      { id: "q1", question: "订单大区？", expectedAnswer: "华东大区" },
    ];
    const submitted: SubmittedAnswerItem[] = [
      { questionId: "q1", beforeAnswer: "未知", afterAnswer: "华东大区" },
    ];

    const judgeResults = await judgeSubmissionWithLlm(
      questions,
      submitted,
      MOCK_CONFIG,
      badJsonFetch,
    );
    assert.equal(attempts, 2);
    assert.equal(judgeResults.get("q1")?.fallback, true);

    const graded = gradeBeforeAfterSubmission(questions, submitted, {
      judgeMode: "llm",
      judgeModel: MOCK_CONFIG.model,
      judgeResults,
    });
    assert.equal(graded.summary.judgeMode, "llm");
    assert.equal(graded.items[0]?.judgeFallback, true);
    assert.equal(graded.items[0]?.beforeStatus, "wrong");
    assert.equal(graded.items[0]?.afterStatus, "correct");
    assert.equal(graded.items[0]?.change, "improved");
  });

  it("preserves exact text-matching behavior when judge is disabled", () => {
    const questions: DatasetQuestion[] = [
      { id: "q1", question: "订单客户？", expectedAnswer: "星海电子" },
      { id: "q2", question: "订单金额？", expectedAnswer: "215000" },
    ];
    const submitted: SubmittedAnswerItem[] = [
      { questionId: "q1", beforeAnswer: "未知", afterAnswer: "星海电子" },
      { questionId: "q2", beforeAnswer: "215,000", afterAnswer: "215000" },
    ];

    const graded = gradeBeforeAfterSubmission(questions, submitted);
    assert.equal(graded.summary.judgeMode, "text");
    assert.equal(graded.summary.beforeAccuracy, 0.5);
    assert.equal(graded.summary.afterAccuracy, 1);
    assert.equal(graded.summary.accuracyDelta, 0.5);
    assert.equal(graded.items[0]?.beforeReason, undefined);
    assert.equal(graded.items[0]?.afterReason, undefined);
    assert.equal(graded.items[0]?.judgeModel, undefined);
    assert.equal(graded.items[0]?.judgeFallback, undefined);
  });

  it("masks API keys without exposing plaintext", () => {
    assert.equal(maskApiKey(""), "");
    assert.equal(maskApiKey("short"), "*****");
    assert.equal(maskApiKey("sk-secret-judge-key-987654"), "sk-s****7654");
    assert.equal(
      maskApiKey("sk-secret-judge-key-987654").includes("secret"),
      false,
    );
  });
});
