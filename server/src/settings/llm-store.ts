import type { DatabaseSync } from 'node:sqlite';
import {
  LlmProvider,
  type LlmSettings,
  type UpdateLlmSettingsReq,
} from '@ontology-evaluation/api/types';

export interface StoredLlmSettings {
  provider: LlmProvider;
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: number;
  maxTokens: number;
  timeoutSeconds: number;
}

interface SystemSettingRow {
  value: string;
}

const LLM_SETTING_KEY = 'llm';
const VALID_PROVIDERS = new Set<string>(Object.values(LlmProvider));

const DEFAULT_LLM_SETTINGS: StoredLlmSettings = {
  provider: LlmProvider['openai-compatible'],
  baseUrl: '',
  model: '',
  apiKey: '',
  temperature: 0.2,
  maxTokens: 4096,
  timeoutSeconds: 60,
};

export function ensureSystemSettingsTable(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `);
}

function isLlmProvider(value: unknown): value is LlmProvider {
  return typeof value === 'string' && VALID_PROVIDERS.has(value);
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function maskApiKey(apiKey: string): string {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed.length <= 8) {
    return '*'.repeat(trimmed.length);
  }
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
}

export function toPublicLlmSettings(stored: StoredLlmSettings): LlmSettings {
  return {
    provider: stored.provider,
    baseUrl: stored.baseUrl,
    model: stored.model,
    apiKeyConfigured: stored.apiKey.length > 0,
    apiKeyMasked: maskApiKey(stored.apiKey),
    temperature: stored.temperature,
    maxTokens: stored.maxTokens,
    timeoutSeconds: stored.timeoutSeconds,
  };
}

export type ValidationResult<T> =
  | { ok: true; value: T }
  | { ok: false; message: string };

export function validateUpdateLlmSettingsReq(
  body: unknown,
): ValidationResult<UpdateLlmSettingsReq> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, message: 'Request body must be a JSON object.' };
  }

  const input = body as Record<string, unknown>;

  if (!isLlmProvider(input.provider)) {
    return { ok: false, message: 'Invalid LLM provider.' };
  }

  if (typeof input.baseUrl !== 'string') {
    return { ok: false, message: 'baseUrl must be a string.' };
  }
  const baseUrl = input.baseUrl.trim();
  if (baseUrl.length < 1 || baseUrl.length > 512) {
    return {
      ok: false,
      message: 'baseUrl must be between 1 and 512 characters.',
    };
  }
  if (!isValidHttpUrl(baseUrl)) {
    return { ok: false, message: 'baseUrl must be a valid HTTP or HTTPS URL.' };
  }

  if (typeof input.model !== 'string') {
    return { ok: false, message: 'model must be a string.' };
  }
  const model = input.model.trim();
  if (model.length < 1 || model.length > 128) {
    return { ok: false, message: 'model must be between 1 and 128 characters.' };
  }

  let apiKey: string | undefined;
  if (input.apiKey !== undefined) {
    if (typeof input.apiKey !== 'string' || input.apiKey.length > 512) {
      return {
        ok: false,
        message: 'apiKey must be a string up to 512 characters.',
      };
    }
    apiKey = input.apiKey.trim();
  }

  let clearApiKey: boolean | undefined;
  if (input.clearApiKey !== undefined) {
    if (typeof input.clearApiKey !== 'boolean') {
      return { ok: false, message: 'clearApiKey must be a boolean.' };
    }
    clearApiKey = input.clearApiKey;
  }

  let temperature: number | undefined;
  if (input.temperature !== undefined) {
    if (
      typeof input.temperature !== 'number' ||
      !Number.isFinite(input.temperature) ||
      input.temperature < 0 ||
      input.temperature > 2
    ) {
      return {
        ok: false,
        message: 'temperature must be a number between 0 and 2.',
      };
    }
    temperature = input.temperature;
  }

  let maxTokens: number | undefined;
  if (input.maxTokens !== undefined) {
    if (
      typeof input.maxTokens !== 'number' ||
      !Number.isInteger(input.maxTokens) ||
      input.maxTokens < 1 ||
      input.maxTokens > 1000000
    ) {
      return {
        ok: false,
        message: 'maxTokens must be an integer between 1 and 1000000.',
      };
    }
    maxTokens = input.maxTokens;
  }

  let timeoutSeconds: number | undefined;
  if (input.timeoutSeconds !== undefined) {
    if (
      typeof input.timeoutSeconds !== 'number' ||
      !Number.isInteger(input.timeoutSeconds) ||
      input.timeoutSeconds < 1 ||
      input.timeoutSeconds > 600
    ) {
      return {
        ok: false,
        message: 'timeoutSeconds must be an integer between 1 and 600.',
      };
    }
    timeoutSeconds = input.timeoutSeconds;
  }

  return {
    ok: true,
    value: {
      provider: input.provider,
      baseUrl,
      model,
      apiKey,
      clearApiKey,
      temperature,
      maxTokens,
      timeoutSeconds,
    },
  };
}

function parseStoredValue(raw: unknown): StoredLlmSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ...DEFAULT_LLM_SETTINGS };
  }

  const parsed = raw as Record<string, unknown>;
  return {
    provider: isLlmProvider(parsed.provider)
      ? parsed.provider
      : DEFAULT_LLM_SETTINGS.provider,
    baseUrl:
      typeof parsed.baseUrl === 'string'
        ? parsed.baseUrl
        : DEFAULT_LLM_SETTINGS.baseUrl,
    model:
      typeof parsed.model === 'string'
        ? parsed.model
        : DEFAULT_LLM_SETTINGS.model,
    apiKey:
      typeof parsed.apiKey === 'string'
        ? parsed.apiKey
        : DEFAULT_LLM_SETTINGS.apiKey,
    temperature:
      typeof parsed.temperature === 'number' &&
      Number.isFinite(parsed.temperature)
        ? parsed.temperature
        : DEFAULT_LLM_SETTINGS.temperature,
    maxTokens:
      typeof parsed.maxTokens === 'number' && Number.isInteger(parsed.maxTokens)
        ? parsed.maxTokens
        : DEFAULT_LLM_SETTINGS.maxTokens,
    timeoutSeconds:
      typeof parsed.timeoutSeconds === 'number' &&
      Number.isInteger(parsed.timeoutSeconds)
        ? parsed.timeoutSeconds
        : DEFAULT_LLM_SETTINGS.timeoutSeconds,
  };
}

export function readStoredLlmSettings(db: DatabaseSync): StoredLlmSettings {
  const row = db
    .prepare(
      `SELECT value
       FROM system_settings
       WHERE key = ?`,
    )
    .get(LLM_SETTING_KEY) as SystemSettingRow | undefined;

  if (!row) {
    return { ...DEFAULT_LLM_SETTINGS };
  }

  return parseStoredValue(JSON.parse(row.value));
}

export function readLlmSettings(db: DatabaseSync): LlmSettings {
  return toPublicLlmSettings(readStoredLlmSettings(db));
}

export function saveLlmSettings(
  db: DatabaseSync,
  req: UpdateLlmSettingsReq,
): LlmSettings {
  const current = readStoredLlmSettings(db);

  let nextApiKey = current.apiKey;
  if (req.clearApiKey) {
    nextApiKey = '';
  } else if (req.apiKey !== undefined && req.apiKey.length > 0) {
    nextApiKey = req.apiKey;
  }

  const next: StoredLlmSettings = {
    provider: req.provider,
    baseUrl: req.baseUrl,
    model: req.model,
    apiKey: nextApiKey,
    temperature: req.temperature ?? current.temperature,
    maxTokens: req.maxTokens ?? current.maxTokens,
    timeoutSeconds: req.timeoutSeconds ?? current.timeoutSeconds,
  };

  db.prepare(
    `INSERT INTO system_settings (key, value)
     VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value`,
  ).run(LLM_SETTING_KEY, JSON.stringify(next));

  return toPublicLlmSettings(next);
}
