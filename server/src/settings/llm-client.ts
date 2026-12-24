import { LlmProvider } from '@ontology-evaluation/api/types';
import { safeOutboundFetch } from '../shared/url-guard.js';
import type { StoredLlmSettings } from './llm-store.js';

export type LlmClientConfig = StoredLlmSettings;

export class NonRetryableJudgeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableJudgeError';
  }
}

export function resolveOpenAiChatCompletionsUrl(
  baseUrl: string,
  provider: LlmProvider = LlmProvider['openai-compatible'],
): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) {
    return clean;
  }
  if (provider === LlmProvider.openai) {
    try {
      const parsed = new URL(clean);
      if (!parsed.pathname || parsed.pathname === '/') {
        return `${clean}/v1/chat/completions`;
      }
    } catch {
      // Fall back to appending /chat/completions directly.
    }
  }
  return `${clean}/chat/completions`;
}

export function resolveAnthropicMessagesUrl(baseUrl: string): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/v1/messages') || clean.endsWith('/messages')) {
    return clean;
  }
  if (clean.endsWith('/v1')) {
    return `${clean}/messages`;
  }
  return `${clean}/v1/messages`;
}

export function resolveGeminiGenerateContentUrl(
  baseUrl: string,
  model: string,
): string {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.includes(':generateContent')) {
    return clean;
  }
  const cleanModel = model.trim().replace(/^models\//, '');
  const encodedModel = encodeURIComponent(cleanModel);
  if (clean.endsWith('/v1beta') || clean.endsWith('/v1')) {
    return `${clean}/models/${encodedModel}:generateContent`;
  }
  return `${clean}/v1beta/models/${encodedModel}:generateContent`;
}

export function parseJsonFromModelOutput(rawContent: string): unknown {
  const trimmed = rawContent.trim();
  if (!trimmed) {
    throw new Error('Model returned empty content.');
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    // Fall through to markdown fence or balanced brace scanning.
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenceMatch?.[1]) {
    try {
      return JSON.parse(fenceMatch[1].trim());
    } catch {
      // Fall through to balanced brace scanning.
    }
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      if (depth === 0) {
        start = i;
      }
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0 && start !== -1) {
        try {
          return JSON.parse(trimmed.slice(start, i + 1));
        } catch {
          start = -1;
        }
      }
    }
  }

  throw new Error('Model output is not valid JSON.');
}

function throwForHttpStatus(status: number): never {
  const msg = `LLM endpoint returned HTTP ${status}.`;
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    throw new NonRetryableJudgeError(msg);
  }
  throw new Error(msg);
}

export interface CallLlmCompletionOptions {
  maxTokens?: number;
  responseJson?: boolean;
}

export async function callLlmCompletion(
  systemPrompt: string,
  userPrompt: string,
  config: LlmClientConfig,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
  abortSignal?: AbortSignal,
  options?: CallLlmCompletionOptions,
): Promise<string> {
  const timeoutMs = Math.max(
    1000,
    Math.min(600_000, config.timeoutSeconds * 1000),
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  if (abortSignal) {
    if (abortSignal.aborted) {
      clearTimeout(timer);
      throw new NonRetryableJudgeError('Grading cancelled.');
    }
    abortSignal.addEventListener('abort', onParentAbort, { once: true });
  }
  const apiKey = config.apiKey.trim();

  try {
    if (config.provider === LlmProvider.anthropic) {
      const url = resolveAnthropicMessagesUrl(config.baseUrl);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
      };
      if (apiKey) {
        headers['x-api-key'] = apiKey;
      }

      const response = await safeOutboundFetch(
        url,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model: config.model,
            max_tokens: options?.maxTokens ?? 8192,
            temperature: config.temperature,
            system: systemPrompt,
            messages: [{ role: 'user', content: userPrompt }],
          }),
          signal: controller.signal,
        },
        fetchImpl,
      );

      if (!response.ok) {
        throwForHttpStatus(response.status);
      }

      const data = (await response.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = (data.content ?? [])
        .map((part) => (typeof part?.text === 'string' ? part.text : ''))
        .join('\n')
        .trim();
      if (!text) {
        throw new Error('Anthropic response missing text content.');
      }
      return text;
    }

    if (config.provider === LlmProvider.gemini) {
      const url = resolveGeminiGenerateContentUrl(config.baseUrl, config.model);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (apiKey) {
        headers['x-goog-api-key'] = apiKey;
      }

      const response = await safeOutboundFetch(
        url,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            systemInstruction: {
              parts: [{ text: systemPrompt }],
            },
            contents: [
              {
                role: 'user',
                parts: [{ text: userPrompt }],
              },
            ],
            generationConfig: {
              temperature: config.temperature,
              ...(options?.maxTokens
                ? { maxOutputTokens: options.maxTokens }
                : {}),
              ...(options?.responseJson === false
                ? {}
                : { responseMimeType: 'application/json' }),
            },
          }),
          signal: controller.signal,
        },
        fetchImpl,
      );

      if (!response.ok) {
        throwForHttpStatus(response.status);
      }

      const data = (await response.json()) as {
        candidates?: Array<{
          content?: {
            parts?: Array<{ text?: string }>;
          };
        }>;
      };
      const text = (data.candidates?.[0]?.content?.parts ?? [])
        .map((part) => (typeof part?.text === 'string' ? part.text : ''))
        .join('\n')
        .trim();
      if (!text) {
        throw new Error('Gemini response missing candidate text.');
      }
      return text;
    }

    const url = resolveOpenAiChatCompletionsUrl(
      config.baseUrl,
      config.provider,
    );
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const response = await safeOutboundFetch(
      url,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: config.model,
          temperature: config.temperature,
          ...(options?.maxTokens ? { max_tokens: options.maxTokens } : {}),
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: controller.signal,
      },
      fetchImpl,
    );

    if (!response.ok) {
      throwForHttpStatus(response.status);
    }

    const data = (await response.json()) as {
      choices?: Array<{
        finish_reason?: string | null;
        message?: {
          content?: string | Array<{ type?: string; text?: string }> | null;
          reasoning_content?: string | null;
        };
      }>;
    };

    const firstChoice = data?.choices?.[0];
    const rawContent = firstChoice?.message?.content;
    let textContent = '';
    if (typeof rawContent === 'string') {
      textContent = rawContent;
    } else if (Array.isArray(rawContent)) {
      textContent = rawContent
        .map((part) => (typeof part?.text === 'string' ? part.text : ''))
        .join('\n')
        .trim();
    }
    if (!textContent.trim() && firstChoice?.finish_reason === 'length') {
      throw new Error(
        'LLM output truncated (finish_reason=length) before completing final response.',
      );
    }
    if (typeof rawContent === 'string' || Array.isArray(rawContent)) {
      return textContent;
    }
    throw new Error('LLM response missing choices[0].message.content.');
  } catch (err) {
    if (err instanceof NonRetryableJudgeError) {
      throw err;
    }
    if (err instanceof Error && err.name === 'AbortError') {
      if (abortSignal?.aborted) {
        throw new NonRetryableJudgeError('Grading cancelled.');
      }
      throw new Error(`LLM request timed out after ${config.timeoutSeconds}s.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (abortSignal) {
      abortSignal.removeEventListener('abort', onParentAbort);
    }
  }
}
