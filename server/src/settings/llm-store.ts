import {
  LlmProvider,
  type LlmSettings,
  type UpdateLlmSettingsReq,
} from '@ontology-evaluation/api/types';
import { eq } from 'drizzle-orm';
import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { AppDatabase } from '../db/index.js';

export interface StoredLlmSettings {
  provider: LlmProvider;
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: number;
  timeoutSeconds: number;
}

export const systemSetting = sqliteTable('system_setting', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
  updatedAt: text('updated_at').notNull(),
});

const LLM_SETTING_KEY = 'llm';

const DEFAULT_LLM_SETTINGS: StoredLlmSettings = {
  provider: LlmProvider['openai-compatible'],
  baseUrl: '',
  model: '',
  apiKey: '',
  temperature: 0.2,
  timeoutSeconds: 120,
};

export function ensureSystemSettingTable(db: AppDatabase): void {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS system_setting (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

export function isValidHttpUrl(value: string): boolean {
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
    timeoutSeconds: stored.timeoutSeconds,
  };
}

export function readStoredLlmSettings(db: AppDatabase): StoredLlmSettings {
  const row = db
    .select({ value: systemSetting.value })
    .from(systemSetting)
    .where(eq(systemSetting.key, LLM_SETTING_KEY))
    .get();

  return row && row.value && typeof row.value === 'object'
    ? (row.value as StoredLlmSettings)
    : { ...DEFAULT_LLM_SETTINGS };
}

export function readLlmSettings(db: AppDatabase): LlmSettings {
  return toPublicLlmSettings(readStoredLlmSettings(db));
}

export function saveLlmSettings(
  db: AppDatabase,
  req: UpdateLlmSettingsReq,
): LlmSettings {
  const current = readStoredLlmSettings(db);
  const trimmedApiKey = req.apiKey?.trim();

  let nextApiKey = current.apiKey;
  if (req.clearApiKey) {
    nextApiKey = '';
  } else if (trimmedApiKey !== undefined && trimmedApiKey.length > 0) {
    nextApiKey = trimmedApiKey;
  }

  const next: StoredLlmSettings = {
    provider: req.provider,
    baseUrl: req.baseUrl.trim(),
    model: req.model.trim(),
    apiKey: nextApiKey,
    temperature: req.temperature ?? current.temperature,
    timeoutSeconds: req.timeoutSeconds ?? current.timeoutSeconds,
  };
  const updatedAt = new Date().toISOString();

  db.insert(systemSetting)
    .values({ key: LLM_SETTING_KEY, value: next, updatedAt })
    .onConflictDoUpdate({
      target: systemSetting.key,
      set: { value: next, updatedAt },
    })
    .run();

  return toPublicLlmSettings(next);
}
