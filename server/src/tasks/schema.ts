import type {
  ConnectorId,
  TaskStageKey,
  TaskStageStatus,
  TaskStatus,
  TaskTriggerType,
} from '@ontology-evaluation/api/types';
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import type { AppDatabase } from '../db/index.js';

export const TASK_STAGE_SEQUENCE: readonly {
  key: TaskStageKey;
  order: number;
}[] = [
  { key: 'prepare', order: 1 },
  { key: 'modeling', order: 2 },
  { key: 'evaluate', order: 3 },
];

export const task = sqliteTable(
  'task',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    datasetId: text('dataset_id').notNull(),
    datasetName: text('dataset_name').notNull(),
    documentCount: integer('document_count').notNull().default(0),
    tableCount: integer('table_count').notNull().default(0),
    platformId: text('platform_id').notNull(),
    platformName: text('platform_name').notNull(),
    connectorId: text('connector_id').$type<ConnectorId>(),
    triggerType: text('trigger_type')
      .$type<TaskTriggerType>()
      .notNull()
      .default('manual'),
    scheduleId: text('schedule_id'),
    scheduleName: text('schedule_name'),
    status: text('status').$type<TaskStatus>().notNull().default('pending'),
    currentStage: text('current_stage')
      .$type<TaskStageKey>()
      .notNull()
      .default('prepare'),
    reportId: text('report_id'),
    errorMessage: text('error_message'),
    durationMs: integer('duration_ms'),
    startedAt: text('started_at'),
    finishedAt: text('finished_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_task_updated_at_id').on(table.updatedAt, table.id),
    index('idx_task_status').on(table.status),
    index('idx_task_dataset_id').on(table.datasetId),
    index('idx_task_platform_id').on(table.platformId),
    index('idx_task_schedule_id_created_at_id').on(
      table.scheduleId,
      table.createdAt,
      table.id,
    ),
  ],
);

export const taskStage = sqliteTable(
  'task_stage',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    stageKey: text('stage_key').$type<TaskStageKey>().notNull(),
    stageOrder: integer('stage_order').notNull(),
    status: text('status')
      .$type<TaskStageStatus>()
      .notNull()
      .default('pending'),
    detail: text('detail').notNull().default(''),
    durationMs: integer('duration_ms'),
    startedAt: text('started_at'),
    finishedAt: text('finished_at'),
  },
  (table) => [
    uniqueIndex('uni_task_stage_task_id_stage_key').on(
      table.taskId,
      table.stageKey,
    ),
    index('idx_task_stage_task_id_stage_order').on(
      table.taskId,
      table.stageOrder,
    ),
  ],
);

export function ensureTaskTables(db: AppDatabase): void {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS task (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      dataset_id TEXT NOT NULL,
      dataset_name TEXT NOT NULL,
      document_count INTEGER NOT NULL DEFAULT 0,
      table_count INTEGER NOT NULL DEFAULT 0,
      platform_id TEXT NOT NULL,
      platform_name TEXT NOT NULL,
      connector_id TEXT,
      trigger_type TEXT NOT NULL DEFAULT 'manual',
      schedule_id TEXT,
      schedule_name TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      current_stage TEXT NOT NULL DEFAULT 'prepare',
      report_id TEXT,
      error_message TEXT,
      duration_ms INTEGER,
      started_at TEXT,
      finished_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_task_updated_at_id
      ON task (updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_task_status
      ON task (status);
    CREATE INDEX IF NOT EXISTS idx_task_dataset_id
      ON task (dataset_id);
    CREATE INDEX IF NOT EXISTS idx_task_platform_id
      ON task (platform_id);

    CREATE TABLE IF NOT EXISTS task_stage (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL REFERENCES task(id) ON DELETE CASCADE,
      stage_key TEXT NOT NULL,
      stage_order INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      detail TEXT NOT NULL DEFAULT '',
      duration_ms INTEGER,
      started_at TEXT,
      finished_at TEXT
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uni_task_stage_task_id_stage_key
      ON task_stage (task_id, stage_key);
    CREATE INDEX IF NOT EXISTS idx_task_stage_task_id_stage_order
      ON task_stage (task_id, stage_order ASC);
  `);

  const existingColumns = new Set(
    (
      db.$client.prepare('PRAGMA table_info(task)').all() as Array<{
        name: string;
      }>
    ).map((col) => col.name),
  );

  if (!existingColumns.has('trigger_type')) {
    db.$client.exec(
      "ALTER TABLE task ADD COLUMN trigger_type TEXT NOT NULL DEFAULT 'manual';",
    );
  }
  if (!existingColumns.has('schedule_id')) {
    db.$client.exec('ALTER TABLE task ADD COLUMN schedule_id TEXT;');
  }
  if (!existingColumns.has('schedule_name')) {
    db.$client.exec('ALTER TABLE task ADD COLUMN schedule_name TEXT;');
  }

  db.$client.exec(`
    CREATE INDEX IF NOT EXISTS idx_task_schedule_id_created_at_id
      ON task (schedule_id, created_at DESC, id DESC);
  `);
}
