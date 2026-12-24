import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  LlmProvider,
  type CalibrateJudgeResult,
  type JudgeSettings,
  type LlmSettings,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { gradeWithActiveJudge, saveJudgeSettings } from './judge-store.js';
import {
  callLlmCompletion,
  parseJsonFromModelOutput,
} from './llm-client.js';
import { judgeBeforeAfterPairWithLlm } from './llm-judge.js';
import { fetchLlmModels } from './llm-models.js';
import { saveLlmSettings } from './llm-store.js';

describe('LLM settings, multi-provider client, and blind LLM-as-Judge', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await buildApp({ dbPath: ':memory:' });
  });

  afterEach(async () => {
    await app.close();
  });

  it('masks API keys, blocks SSRF metadata URLs, and guardsJudge activation until LLM is configured', async () => {
    const blockedRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/settings/llm',
      payload: {
        provider: 'openai-compatible',
        baseUrl: 'http://169.254.169.254/latest',
        model: 'gpt-4.1',
      },
    });
    assert.equal(blockedRes.statusCode, 400);

    const earlyEnable = await app.inject({
      method: 'PUT',
      url: '/api/v1/settings/judge',
      payload: { enabled: true },
    });
    assert.equal(earlyEnable.statusCode, 400);

    const calibrateBeforeLlmRes = await app.inject({
      method: 'POST',
      url: '/api/v1/settings/judge/calibrations',
      payload: {
        question: 'Which line failed?',
        answer: 'SMT-03',
        beforeAnswer: 'unknown',
        afterAnswer: 'Line SMT-03',
      },
    });
    assert.equal(calibrateBeforeLlmRes.statusCode, 200);
    const cal = calibrateBeforeLlmRes.json<CalibrateJudgeResult>();
    assert.equal(cal.llmConfigured, false);
    assert.equal(cal.textBeforeStatus, 'wrong');
    assert.equal(cal.textAfterStatus, 'correct');

    const saveLlmRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/settings/llm',
      payload: {
        provider: 'openai',
        baseUrl: 'http://127.0.0.1:1/v1',
        model: 'gpt-4.1',
        apiKey: 'sk-proj-1234567890abcdef',
      },
    });
    assert.equal(saveLlmRes.statusCode, 200);
    const savedLlm = saveLlmRes.json<LlmSettings>();
    assert.equal(savedLlm.apiKeyConfigured, true);
    assert.equal(savedLlm.apiKeyMasked, 'sk-p****cdef');

    const enableJudgeRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/settings/judge',
      payload: { enabled: true },
    });
    assert.equal(enableJudgeRes.statusCode, 200);
    assert.equal(enableJudgeRes.json<JudgeSettings>().enabled, true);
  });

  it('supports OpenAI, Anthropic, and Gemini model discovery and completions', async () => {
    const openAiModels = await fetchLlmModels(
      {
        provider: LlmProvider.openai,
        baseUrl: 'https://api.example.com',
        apiKey: 'k1',
      },
      async (input) => {
        const url = String(input);
        if (url.endsWith('/models') && !url.endsWith('/v1/models')) {
          return new Response('not found', { status: 404 });
        }
        return new Response(
          JSON.stringify({ data: [{ id: 'gpt-4.1' }, { id: 'gpt-4o-mini' }] }),
          { status: 200 },
        );
      },
    );
    assert.deepEqual(
      openAiModels.map((m) => m.id),
      ['gpt-4.1', 'gpt-4o-mini'],
    );

    const geminiModels = await fetchLlmModels(
      {
        provider: LlmProvider.gemini,
        baseUrl: 'https://generativelanguage.googleapis.com',
        apiKey: 'g-key',
      },
      async () =>
        new Response(
          JSON.stringify({
            models: [
              {
                name: 'models/gemini-2.5-pro',
                displayName: 'Gemini 2.5 Pro',
                supportedGenerationMethods: ['generateContent'],
              },
              {
                name: 'models/text-embedding-004',
                supportedGenerationMethods: ['embedContent'],
              },
            ],
          }),
          { status: 200 },
        ),
    );
    assert.equal(geminiModels.length, 1);
    assert.equal(geminiModels[0]?.id, 'gemini-2.5-pro');

    const anthropicText = await callLlmCompletion(
      'sys',
      'usr',
      {
        provider: LlmProvider.anthropic,
        baseUrl: 'https://api.anthropic.com',
        model: 'claude-sonnet-4-5',
        apiKey: 'ant-key',
        temperature: 0,
        timeoutSeconds: 30,
      },
      async () =>
        new Response(
          JSON.stringify({
            content: [
              {
                type: 'text',
                text: '```json\n{"status":"correct","score":1,"reason":"exact"}\n```',
              },
            ],
          }),
          { status: 200 },
        ),
    );
    assert.deepEqual(parseJsonFromModelOutput(anthropicText), {
      status: 'correct',
      score: 1,
      reason: 'exact',
    });
  });

  it('unswaps blind A/B pair judgments and falls back cleanly on upstream failure', async () => {
    const config = {
      provider: LlmProvider['openai-compatible'],
      baseUrl: 'https://llm.example.com/v1',
      model: 'judge-v1',
      apiKey: 'secret',
      temperature: 0,
      timeoutSeconds: 10,
    };

    // Force swapSlots = true (randomFn() = 0.1 < 0.5): responseA = afterAnswer, responseB = beforeAnswer
    const swapped = await judgeBeforeAfterPairWithLlm(
      'Revenue?',
      '128500',
      'wrong baseline',
      '128,500 USD',
      config,
      async (_input, init) => {
        const body = JSON.parse(String(init?.body)) as {
          messages: Array<{ content: string }>;
        };
        assert.ok(
          body.messages[1]?.content.includes(
            'Candidate Answer A (responseA): 128,500 USD',
          ),
        );
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    responseA: {
                      status: 'correct',
                      score: 1,
                      reason: 'accurate net revenue',
                    },
                    responseB: {
                      status: 'wrong',
                      score: 0,
                      reason: 'wrong number',
                    },
                  }),
                },
              },
            ],
          }),
          { status: 200 },
        );
      },
      undefined,
      undefined,
      () => 0.1,
    );
    assert.equal(swapped.before.status, 'wrong');
    assert.equal(swapped.after.status, 'correct');

    // Verify gradeWithActiveJudge fallback when LLM returns 503
    saveLlmSettings(app.db, {
      provider: LlmProvider.openai,
      baseUrl: 'https://llm.example.com/v1',
      model: 'judge-v1',
      apiKey: 'k',
    });
    saveJudgeSettings(app.db, { enabled: true });

    const fallbackGraded = await gradeWithActiveJudge(
      app.db,
      [{ id: 'qa_1', question: 'Line?', answer: 'SMT-03' }],
      [{ qaPairId: 'qa_1', beforeAnswer: 'none', afterAnswer: 'SMT-03' }],
      async () => new Response('unavailable', { status: 503 }),
    );
    assert.equal(fallbackGraded.summary.fallbackCount, 1);
    assert.equal(fallbackGraded.items[0]?.afterStatus, 'correct');
  });
});
