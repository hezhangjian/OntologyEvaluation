import {
  LlmProvider,
  type LlmModel,
} from '@ontology-evaluation/api/types';
import { isSameHttpOrigin, safeOutboundFetch } from '../shared/url-guard.js';

export { isSameHttpOrigin };

const FETCH_MODELS_TIMEOUT_MS = 15_000;
const ANTHROPIC_API_VERSION = '2023-06-01';
const ANTHROPIC_MODELS_PAGE_LIMIT = '100';
const GEMINI_MODELS_PAGE_SIZE = '200';

export class UpstreamLlmModelsError extends Error {
  readonly upstreamStatus?: number;

  constructor(message: string, upstreamStatus?: number) {
    super(message);
    this.name = 'UpstreamLlmModelsError';
    this.upstreamStatus = upstreamStatus;
  }
}

function stripTrailingSlashes(pathname: string): string {
  return pathname.replace(/\/+$/, '');
}

function withPathname(baseUrl: string, nextPathname: string): URL {
  const parsed = new URL(baseUrl);
  parsed.pathname = nextPathname;
  return parsed;
}

function buildOpenAiModelUrls(baseUrl: string): string[] {
  const parsed = new URL(baseUrl);
  const basePath = stripTrailingSlashes(parsed.pathname);
  if (basePath.endsWith('/models')) {
    return [withPathname(baseUrl, basePath).toString()];
  }

  const primary = withPathname(baseUrl, `${basePath}/models`).toString();
  const pathSegments = basePath.split('/').filter(Boolean);
  const hasVersionSegment = pathSegments.some((segment) =>
    /^v\d+/i.test(segment),
  );
  if (hasVersionSegment) {
    return [primary];
  }

  const fallback = withPathname(baseUrl, `${basePath}/v1/models`).toString();
  return [primary, fallback];
}

function buildAnthropicModelsUrl(baseUrl: string): string {
  const parsed = new URL(baseUrl);
  const basePath = stripTrailingSlashes(parsed.pathname);
  const targetPath = basePath.endsWith('/models')
    ? basePath
    : basePath.endsWith('/v1')
      ? `${basePath}/models`
      : `${basePath}/v1/models`;

  const target = withPathname(baseUrl, targetPath);
  if (!target.searchParams.has('limit')) {
    target.searchParams.set('limit', ANTHROPIC_MODELS_PAGE_LIMIT);
  }
  return target.toString();
}

function buildGeminiModelsUrl(baseUrl: string): string {
  const parsed = new URL(baseUrl);
  const basePath = stripTrailingSlashes(parsed.pathname);
  const targetPath = basePath.endsWith('/models')
    ? basePath
    : basePath.endsWith('/v1') || basePath.endsWith('/v1beta')
      ? `${basePath}/models`
      : `${basePath}/v1beta/models`;

  const target = withPathname(baseUrl, targetPath);
  if (!target.searchParams.has('pageSize')) {
    target.searchParams.set('pageSize', GEMINI_MODELS_PAGE_SIZE);
  }
  return target.toString();
}

function parseOpenAiCompatibleModels(payload: unknown): LlmModel[] {
  if (!payload || typeof payload !== 'object') {
    throw new UpstreamLlmModelsError(
      'Upstream returned an unexpected response format.',
    );
  }

  const record = payload as Record<string, unknown>;
  const rawList = Array.isArray(record.data)
    ? record.data
    : Array.isArray(record.models)
      ? record.models
      : null;

  if (!rawList) {
    throw new UpstreamLlmModelsError(
      'Upstream response does not contain a model list.',
    );
  }

  const models: LlmModel[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const entry = item as Record<string, unknown>;
    const rawId =
      typeof entry.id === 'string'
        ? entry.id.trim()
        : typeof entry.name === 'string'
          ? entry.name.trim()
          : '';
    if (!rawId) {
      continue;
    }

    const displayName =
      typeof entry.display_name === 'string' && entry.display_name.trim()
        ? entry.display_name.trim()
        : typeof entry.name === 'string' &&
            entry.name.trim() &&
            entry.name.trim() !== rawId
          ? entry.name.trim()
          : undefined;

    models.push(displayName ? { id: rawId, displayName } : { id: rawId });
  }

  return models;
}

function parseGeminiModels(payload: unknown): LlmModel[] {
  if (!payload || typeof payload !== 'object') {
    throw new UpstreamLlmModelsError(
      'Upstream returned an unexpected response format.',
    );
  }

  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.models)) {
    throw new UpstreamLlmModelsError(
      'Upstream response does not contain a model list.',
    );
  }

  const models: LlmModel[] = [];
  for (const item of record.models) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const entry = item as Record<string, unknown>;
    if (
      Array.isArray(entry.supportedGenerationMethods) &&
      !entry.supportedGenerationMethods.includes('generateContent')
    ) {
      continue;
    }

    const rawName = typeof entry.name === 'string' ? entry.name.trim() : '';
    const id = rawName.replace(/^models\//, '');
    if (!id) {
      continue;
    }

    const displayName =
      typeof entry.displayName === 'string' && entry.displayName.trim()
        ? entry.displayName.trim()
        : undefined;

    models.push(displayName ? { id, displayName } : { id });
  }

  return models;
}

function deduplicateAndSortModels(models: LlmModel[]): LlmModel[] {
  const byId = new Map<string, LlmModel>();
  for (const model of models) {
    if (!model.id) {
      continue;
    }
    if (!byId.has(model.id)) {
      byId.set(model.id, model);
    }
  }
  return Array.from(byId.values()).sort((a, b) =>
    (a.id ?? '').localeCompare(b.id ?? ''),
  );
}

function mapHttpError(status: number): UpstreamLlmModelsError {
  if (status === 401 || status === 403) {
    return new UpstreamLlmModelsError(
      `Authentication failed (HTTP ${status}). Please check your API key.`,
      status,
    );
  }
  if (status === 404) {
    return new UpstreamLlmModelsError(
      'The provider endpoint does not expose a models list (HTTP 404). You can enter the model name manually.',
      status,
    );
  }
  return new UpstreamLlmModelsError(
    `Failed to fetch models from provider (HTTP ${status}).`,
    status,
  );
}

async function fetchJson(
  url: string,
  headers: Record<string, string>,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<{ status: number; ok: boolean; body: unknown }> {
  let response: Response;
  try {
    response = await safeOutboundFetch(
      url,
      {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(FETCH_MODELS_TIMEOUT_MS),
      },
      fetchImpl,
    );
  } catch (error) {
    if (
      error instanceof Error &&
      (error.name === 'TimeoutError' || error.name === 'AbortError')
    ) {
      throw new UpstreamLlmModelsError(
        'Timed out while fetching models from the LLM provider.',
      );
    }
    throw new UpstreamLlmModelsError(
      'Failed to connect to the LLM provider. Please verify the Base URL.',
    );
  }

  if (!response.ok) {
    return { status: response.status, ok: false, body: undefined };
  }

  try {
    const body = await response.json();
    return { status: response.status, ok: true, body };
  } catch {
    throw new UpstreamLlmModelsError(
      'Upstream provider returned an invalid JSON response.',
      response.status,
    );
  }
}

export async function fetchLlmModels(
  params: {
    provider: LlmProvider;
    baseUrl: string;
    apiKey: string;
  },
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<LlmModel[]> {
  const { provider, baseUrl, apiKey } = params;

  if (provider === LlmProvider.anthropic) {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'anthropic-version': ANTHROPIC_API_VERSION,
    };
    if (apiKey) {
      headers['x-api-key'] = apiKey;
    }

    const result = await fetchJson(
      buildAnthropicModelsUrl(baseUrl),
      headers,
      fetchImpl,
    );
    if (!result.ok) {
      throw mapHttpError(result.status);
    }
    return deduplicateAndSortModels(parseOpenAiCompatibleModels(result.body));
  }

  if (provider === LlmProvider.gemini) {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (apiKey) {
      headers['x-goog-api-key'] = apiKey;
    }

    const result = await fetchJson(
      buildGeminiModelsUrl(baseUrl),
      headers,
      fetchImpl,
    );
    if (!result.ok) {
      throw mapHttpError(result.status);
    }
    return deduplicateAndSortModels(parseGeminiModels(result.body));
  }

  // OpenAI and OpenAI-compatible endpoints
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const candidateUrls = buildOpenAiModelUrls(baseUrl);
  let lastStatus = 502;
  for (let index = 0; index < candidateUrls.length; index += 1) {
    const url = candidateUrls[index]!;
    const result = await fetchJson(url, headers, fetchImpl);
    if (result.ok) {
      return deduplicateAndSortModels(parseOpenAiCompatibleModels(result.body));
    }
    lastStatus = result.status;
    // Only retry the fallback /v1/models path when the primary path returned 404.
    if (result.status !== 404) {
      break;
    }
  }

  throw mapHttpError(lastStatus);
}
