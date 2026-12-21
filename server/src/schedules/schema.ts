import type {
  ConnectorId,
  ScheduleMisfirePolicy,
  ScheduleOverlapPolicy,
  ScheduleTriggerOutcome,
  ScheduleTriggerSource,
  ScheduleType,
} from '@ontology-evaluation/api/types';
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';
import type { AppDatabase } from '../db/index.js';

export const schedule = sqliteTable(
  'schedule',
  {
    id: text('id').primaryKey(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    datasetId: text('dataset_id').notNull(),
    datasetName: text('dataset_name').notNull(),
    platformId: text('platform_id').notNull(),
    platformName: text('platform_name').notNull(),
    connectorId: text('connector_id').$type<ConnectorId>(),
    scheduleType: text('schedule_type').$type<ScheduleType>().notNull(),
    scheduledAt: text('scheduled_at'),
    intervalSeconds: integer('interval_seconds'),
    cronExpr: text('cron_expr'),
    timezone: text('timezone').notNull().default('UTC'),
    overlapPolicy: text('overlap_policy')
      .$type<ScheduleOverlapPolicy>()
      .notNull()
      .default('skip'),
    misfirePolicy: text('misfire_policy')
      .$type<ScheduleMisfirePolicy>()
      .notNull()
      .default('skip'),
    enabled: integer('enabled').notNull().default(1),
    runCount: integer('run_count').notNull().default(0),
    nextRunAt: text('next_run_at'),
    lastTriggeredAt: text('last_triggered_at'),
    lastTaskId: text('last_task_id'),
    lastTriggerOutcome: text(
      'last_trigger_outcome',
    ).$type<ScheduleTriggerOutcome>(),
    lastError: text('last_error'),
    expiresAt: text('expires_at'),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [
    index('idx_schedule_updated_at_id').on(table.updatedAt, table.id),
    index('idx_schedule_enabled_next_run_at').on(table.enabled, table.nextRunAt),
    index('idx_schedule_dataset_id').on(table.datasetId),
    index('idx_schedule_platform_id').on(table.platformId),
  ],
);

export const scheduleTrigger = sqliteTable(
  'schedule_trigger',
  {
    id: text('id').primaryKey(),
    scheduleId: text('schedule_id')
      .notNull()
      .references(() => schedule.id, { onDelete: 'cascade' }),
    taskId: text('task_id'),
    triggerSource: text('trigger_source')
      .$type<ScheduleTriggerSource>()
      .notNull(),
    outcome: text('outcome').$type<ScheduleTriggerOutcome>().notNull(),
    message: text('message').notNull().default(''),
    scheduledAt: text('scheduled_at'),
    triggeredAt: text('triggered_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [
    uniqueIndex('uni_schedule_trigger_schedule_id_scheduled_at').on(
      table.scheduleId,
      table.scheduledAt,
    ),
    index('idx_schedule_trigger_schedule_id_created_at_id').on(
      table.scheduleId,
      table.createdAt,
      table.id,
    ),
    index('idx_schedule_trigger_task_id').on(table.taskId),
  ],
);

export function ensureScheduleTables(db: AppDatabase): void {
  db.$client.exec(`
    CREATE TABLE IF NOT EXISTS schedule (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      dataset_id TEXT NOT NULL,
      dataset_name TEXT NOT NULL,
      platform_id TEXT NOT NULL,
      platform_name TEXT NOT NULL,
      connector_id TEXT,
      schedule_type TEXT NOT NULL,
      scheduled_at TEXT,
      interval_seconds INTEGER,
      cron_expr TEXT,
      timezone TEXT NOT NULL DEFAULT 'UTC',
      overlap_policy TEXT NOT NULL DEFAULT 'skip',
      misfire_policy TEXT NOT NULL DEFAULT 'skip',
      enabled INTEGER NOT NULL DEFAULT 1,
      run_count INTEGER NOT NULL DEFAULT 0,
      next_run_at TEXT,
      last_triggered_at TEXT,
      last_task_id TEXT,
      last_trigger_outcome TEXT,
      last_error TEXT,
      expires_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_schedule_updated_at_id
      ON schedule (updated_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_schedule_enabled_next_run_at
      ON schedule (enabled, next_run_at ASC);
    CREATE INDEX IF NOT EXISTS idx_schedule_dataset_id
      ON schedule (dataset_id);
    CREATE INDEX IF NOT EXISTS idx_schedule_platform_id
      ON schedule (platform_id);

    CREATE TABLE IF NOT EXISTS schedule_trigger (
      id TEXT PRIMARY KEY,
      schedule_id TEXT NOT NULL REFERENCES schedule(id) ON DELETE CASCADE,
      task_id TEXT,
      trigger_source TEXT NOT NULL,
      outcome TEXT NOT NULL,
      message TEXT NOT NULL DEFAULT '',
      scheduled_at TEXT,
      triggered_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS uni_schedule_trigger_schedule_id_scheduled_at
      ON schedule_trigger (schedule_id, scheduled_at);
    CREATE INDEX IF NOT EXISTS idx_schedule_trigger_schedule_id_created_at_id
      ON schedule_trigger (schedule_id, created_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_schedule_trigger_task_id
      ON schedule_trigger (task_id);
  `);
}
