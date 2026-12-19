import { statSync } from 'node:fs';
import type { LivenessHealth, SystemHealth } from '@ontology-evaluation/api/types';
import { ensureDatasetTables } from '../datasets/schema.js';
import type { AppDatabase } from '../db/index.js';
import { ensurePlatformTable } from '../platforms/platform-store.js';
import { ensureReportTable } from '../reports/schema.js';
import {
  isLlmConfiguredForJudge,
  readJudgeSettings,
} from '../settings/judge-store.js';
import { readStoredLlmSettings } from '../settings/llm-store.js';
import { nowIso } from '../shared/errors.js';
import { ensureTaskTables } from '../tasks/schema.js';
import { ensureSystemTables } from './schema.js';

function safeStatBytes(filePath: string): number {
  try {
    return statSync(filePath).size;
  } catch {
    return 0;
  }
}

function measureSqliteDatabaseBytes(dbPath: string): number {
  if (!dbPath || dbPath === ':memory:') {
    return 0;
  }
  return safeStatBytes(dbPath) + safeStatBytes(`${dbPath}-wal`);
}

function countTableRows(
  db: AppDatabase,
  tableName:
    | 'dataset'
    | 'dataset_document'
    | 'dataset_qa_pair'
    | 'platform'
    | 'task'
    | 'report'
    | 'audit_event',
): number {
  const row = db.$client
    .prepare(`SELECT COUNT(*) AS c FROM ${tableName}`)
    .get() as { c?: number | bigint } | undefined;
  return Number(row?.c ?? 0);
}

export function getLivenessHealth(): LivenessHealth {
  return {
    status: 'ok',
    timestamp: nowIso(),
  };
}

export function getSystemHealth(
  db: AppDatabase,
  dbPath: string,
): SystemHealth {
  ensureDatasetTables(db);
  ensurePlatformTable(db);
  ensureTaskTables(db);
  ensureReportTable(db);
  ensureSystemTables(db);

  const runningRow = db.$client
    .prepare("SELECT COUNT(*) AS c FROM task WHERE status = 'running'")
    .get() as { c?: number | bigint } | undefined;
  const activeRunningTasks = Number(runningRow?.c ?? 0);

  const storedLlm = readStoredLlmSettings(db);
  const llmConfigured = isLlmConfiguredForJudge(storedLlm);
  const judgeSettings = readJudgeSettings(db);
  const mockPlatformsEnabled =
    process.env.OE_ENABLE_MOCK_PLATFORMS !== 'false' &&
    process.env.OE_ENABLE_MOCK_PLATFORMS !== '0';

  return {
    status: 'ok',
    nodeVersion: process.version,
    uptimeSeconds: Math.floor(process.uptime()),
    dbSizeBytes: measureSqliteDatabaseBytes(dbPath),
    counts: {
      datasets: countTableRows(db, 'dataset'),
      datasetDocuments: countTableRows(db, 'dataset_document'),
      datasetQaPairs: countTableRows(db, 'dataset_qa_pair'),
      platforms: countTableRows(db, 'platform'),
      tasks: countTableRows(db, 'task'),
      reports: countTableRows(db, 'report'),
      auditEvents: countTableRows(db, 'audit_event'),
    },
    activeRunningTasks,
    llmConfigured,
    judgeEnabled: Boolean(judgeSettings.enabled && llmConfigured),
    mockPlatformsEnabled,
    timestamp: nowIso(),
  };
}
