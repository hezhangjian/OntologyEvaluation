import type { ScheduleTrigger } from '@ontology-evaluation/api/types';
import type { FastifyBaseLogger } from 'fastify';
import type { DataSourceInspector } from '../data-sources/data-source-inspector.js';
import { getDataset } from '../datasets/dataset-store.js';
import type { AppDatabase } from '../db/index.js';
import { getStoredPlatform } from '../platforms/platform-store.js';
import {
  cancelTaskExecution,
  startTaskExecution,
  type ConnectorLifecycleOverrides,
} from '../tasks/executor.js';
import {
  countRunningScheduledTasks,
  listRunningTaskIdsForSchedule,
} from '../tasks/task-store.js';
import {
  ScheduleConflictError,
  ScheduleNotFoundError,
  ScheduleValidationError,
} from './errors.js';
import {
  claimDueSchedule,
  getScheduleRow,
  getScheduleTrigger,
  listDueScheduleRows,
  spawnManualScheduleTrigger,
} from './schedule-store.js';

export const DEFAULT_SCHEDULER_TICK_MS = 10_000;
export const DEFAULT_MAX_CONCURRENT_SCHEDULED_TASKS = 3;

export interface TaskSchedulerOptions {
  db: AppDatabase;
  storageDir?: string;
  dataSourceInspector?: DataSourceInspector;
  logger?: FastifyBaseLogger;
  connectorLifecycles?: ConnectorLifecycleOverrides;
  tickIntervalMs?: number;
  maxConcurrentTasks?: number;
  clock?: () => Date;
}

export interface SchedulerTickSummary {
  dueCount: number;
  triggeredCount: number;
  skippedCount: number;
  failedCount: number;
  deferredCount: number;
}

export function resolveMaxConcurrentScheduledTasks(
  configured?: number,
): number {
  if (configured !== undefined) {
    return Math.max(0, Math.floor(configured));
  }
  const raw = process.env.OE_MAX_CONCURRENT_SCHEDULED_TASKS?.trim();
  if (!raw) {
    return DEFAULT_MAX_CONCURRENT_SCHEDULED_TASKS;
  }
  const parsed = Number.parseInt(raw, 10);
  if (Number.isNaN(parsed) || parsed < 0) {
    return DEFAULT_MAX_CONCURRENT_SCHEDULED_TASKS;
  }
  return parsed;
}

export class TaskScheduler {
  private readonly db: AppDatabase;
  private readonly storageDir?: string;
  private readonly dataSourceInspector?: DataSourceInspector;
  private readonly logger?: FastifyBaseLogger;
  private readonly connectorLifecycles?: ConnectorLifecycleOverrides;
  private readonly tickIntervalMs: number;
  private readonly maxConcurrentTasks: number;
  private readonly clock: () => Date;

  private timer: ReturnType<typeof setInterval> | null = null;
  private ticking = false;
  private activeTickPromise: Promise<SchedulerTickSummary> | null = null;
  private stopped = false;

  constructor(options: TaskSchedulerOptions) {
    this.db = options.db;
    this.storageDir = options.storageDir;
    this.dataSourceInspector = options.dataSourceInspector;
    this.logger = options.logger;
    this.connectorLifecycles = options.connectorLifecycles;
    this.tickIntervalMs = Math.max(
      100,
      options.tickIntervalMs ?? DEFAULT_SCHEDULER_TICK_MS,
    );
    this.maxConcurrentTasks = resolveMaxConcurrentScheduledTasks(
      options.maxConcurrentTasks,
    );
    this.clock = options.clock ?? (() => new Date());
  }

  start(): void {
    if (this.timer !== null) {
      return;
    }
    this.stopped = false;
    void this.tick();
    this.timer = setInterval(() => {
      void this.tick();
    }, this.tickIntervalMs);
    this.timer.unref?.();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.activeTickPromise) {
      await this.activeTickPromise;
    }
  }

  async tick(): Promise<SchedulerTickSummary> {
    if (this.ticking || this.stopped) {
      return {
        dueCount: 0,
        triggeredCount: 0,
        skippedCount: 0,
        failedCount: 0,
        deferredCount: 0,
      };
    }

    this.ticking = true;
    const run = (async (): Promise<SchedulerTickSummary> => {
      const summary: SchedulerTickSummary = {
        dueCount: 0,
        triggeredCount: 0,
        skippedCount: 0,
        failedCount: 0,
        deferredCount: 0,
      };

      try {
        const now = this.clock();
        const dueRows = listDueScheduleRows(this.db, now.toISOString(), 50);
        summary.dueCount = dueRows.length;

        let runningScheduled =
          this.maxConcurrentTasks > 0
            ? countRunningScheduledTasks(this.db)
            : 0;

        for (const row of dueRows) {
          if (this.stopped) {
            break;
          }
          if (!row.nextRunAt) {
            continue;
          }
          if (
            this.maxConcurrentTasks > 0 &&
            runningScheduled >= this.maxConcurrentTasks
          ) {
            summary.deferredCount += 1;
            continue;
          }

          try {
            const claimed = claimDueSchedule(
              this.db,
              row.id,
              row.nextRunAt,
              now,
              (runningTaskId) => {
                cancelTaskExecution(this.db, runningTaskId);
              },
            );

            if (claimed.status === 'already_claimed') {
              continue;
            }

            if (claimed.status === 'recorded') {
              if (claimed.outcome === 'failed') {
                summary.failedCount += 1;
                this.logger?.warn(
                  { scheduleId: row.id, message: claimed.message },
                  'Scheduled trigger failed preflight check',
                );
              } else {
                summary.skippedCount += 1;
                this.logger?.info(
                  {
                    scheduleId: row.id,
                    outcome: claimed.outcome,
                    message: claimed.message,
                  },
                  'Scheduled trigger skipped by policy',
                );
              }
              continue;
            }

            try {
              startTaskExecution(
                this.db,
                claimed.taskId,
                this.connectorLifecycles,
                {
                  storageDir: this.storageDir,
                  dataSourceInspector: this.dataSourceInspector,
                },
              );
              summary.triggeredCount += 1;
              runningScheduled += 1;
              this.logger?.info(
                {
                  scheduleId: row.id,
                  taskId: claimed.taskId,
                  triggerId: claimed.triggerId,
                },
                'Scheduled task started',
              );
            } catch (error) {
              summary.failedCount += 1;
              this.logger?.error(
                { err: error, scheduleId: row.id, taskId: claimed.taskId },
                'Failed to start scheduled task',
              );
            }
          } catch (error) {
            summary.failedCount += 1;
            this.logger?.error(
              { err: error, scheduleId: row.id },
              'Unexpected error while processing due schedule',
            );
          }
        }
      } finally {
        this.ticking = false;
        this.activeTickPromise = null;
      }

      return summary;
    })();

    this.activeTickPromise = run;
    return run;
  }

  triggerScheduleNow(scheduleId: string): ScheduleTrigger {
    const row = getScheduleRow(this.db, scheduleId);
    if (!row) {
      throw new ScheduleNotFoundError(
        `Schedule '${scheduleId}' was not found.`,
      );
    }

    const ds = getDataset(this.db, row.datasetId);
    if (!ds || !ds.id) {
      throw new ScheduleNotFoundError(
        `Dataset '${row.datasetId}' was not found.`,
      );
    }

    const plat = getStoredPlatform(this.db, row.platformId);
    if (!plat) {
      throw new ScheduleNotFoundError(
        `Platform '${row.platformId}' was not found.`,
      );
    }
    if (!plat.connectorId) {
      throw new ScheduleValidationError(
        `Platform '${plat.name}' does not have a connector bound.`,
      );
    }

    const runningIds = listRunningTaskIdsForSchedule(this.db, scheduleId);
    if (runningIds.length > 0) {
      if (row.overlapPolicy === 'skip') {
        throw new ScheduleConflictError(
          `Schedule '${row.name}' already has a running task.`,
        );
      }
      if (row.overlapPolicy === 'cancel_previous') {
        for (const runningId of runningIds) {
          cancelTaskExecution(this.db, runningId);
        }
      }
    }

    const spawned = spawnManualScheduleTrigger(this.db, row, this.clock());
    if (!spawned.ok) {
      throw new ScheduleValidationError(spawned.message);
    }

    startTaskExecution(this.db, spawned.taskId, this.connectorLifecycles, {
      storageDir: this.storageDir,
      dataSourceInspector: this.dataSourceInspector,
    });
    return getScheduleTrigger(this.db, spawned.triggerId)!;
  }
}
