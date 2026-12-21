import { randomBytes } from 'node:crypto';
import type {
  CreateScheduleReq,
  Schedule,
  SchedulePage,
  ScheduleTrigger,
  ScheduleTriggerOutcome,
  ScheduleTriggerPage,
  ScheduleTriggerSource,
  UpdateScheduleReq,
} from '@ontology-evaluation/api/types';
import { and, count, desc, eq, inArray, isNotNull, lte } from 'drizzle-orm';
import { getDataset } from '../datasets/dataset-store.js';
import type { AppDatabase } from '../db/index.js';
import { getStoredPlatform } from '../platforms/platform-store.js';
import { TASK_STAGE_SEQUENCE, task, taskStage } from '../tasks/schema.js';
import { listRunningTaskIdsForSchedule } from '../tasks/task-store.js';
import {
  ScheduleNotFoundError,
  ScheduleValidationError,
} from './errors.js';
import {
  buildScheduledTaskName,
  computeNextRunAt,
  DEFAULT_MISFIRE_POLICY,
  DEFAULT_OVERLAP_POLICY,
  MISFIRE_GRACE_MS,
  type NormalizedScheduleSpec,
  validateAndNormalizeScheduleSpec,
} from './schedule-expr.js';
import { schedule, scheduleTrigger } from './schema.js';

export type ScheduleRow = typeof schedule.$inferSelect;
export type ScheduleTriggerRow = typeof scheduleTrigger.$inferSelect;

export interface ListSchedulesFilter {
  enabled?: boolean;
  datasetId?: string;
  platformId?: string;
}

function rowToSpec(row: ScheduleRow): NormalizedScheduleSpec {
  return {
    scheduleType: row.scheduleType,
    scheduledAt: row.scheduledAt,
    intervalSeconds: row.intervalSeconds,
    cronExpr: row.cronExpr,
    timezone: row.timezone,
    expiresAt: row.expiresAt,
  };
}

function toPublicSchedule(row: ScheduleRow): Schedule {
  const result: Schedule = {
    id: row.id,
    name: row.name,
    description: row.description,
    datasetId: row.datasetId,
    datasetName: row.datasetName,
    platformId: row.platformId,
    platformName: row.platformName,
    scheduleType: row.scheduleType,
    timezone: row.timezone,
    overlapPolicy: row.overlapPolicy,
    misfirePolicy: row.misfirePolicy,
    enabled: row.enabled === 1,
    runCount: row.runCount,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (row.connectorId !== null) {
    result.connectorId = row.connectorId;
  }
  if (row.scheduledAt !== null) {
    result.scheduledAt = row.scheduledAt;
  }
  if (row.intervalSeconds !== null) {
    result.intervalSeconds = row.intervalSeconds;
  }
  if (row.cronExpr !== null) {
    result.cronExpr = row.cronExpr;
  }
  if (row.nextRunAt !== null) {
    result.nextRunAt = row.nextRunAt;
  }
  if (row.lastTriggeredAt !== null) {
    result.lastTriggeredAt = row.lastTriggeredAt;
  }
  if (row.lastTaskId !== null) {
    result.lastTaskId = row.lastTaskId;
  }
  if (row.lastTriggerOutcome !== null) {
    result.lastTriggerOutcome = row.lastTriggerOutcome;
  }
  if (row.lastError !== null) {
    result.lastError = row.lastError;
  }
  if (row.expiresAt !== null) {
    result.expiresAt = row.expiresAt;
  }
  return result;
}

interface TaskSnapshot {
  id: string;
  name: string;
  status: typeof task.$inferSelect.status;
  reportId: string | null;
  durationMs: number | null;
}

function toPublicTrigger(
  row: ScheduleTriggerRow,
  taskSnapshot?: TaskSnapshot,
): ScheduleTrigger {
  const result: ScheduleTrigger = {
    id: row.id,
    scheduleId: row.scheduleId,
    triggerSource: row.triggerSource,
    outcome: row.outcome,
    message: row.message,
    triggeredAt: row.triggeredAt,
    createdAt: row.createdAt,
  };
  if (row.taskId !== null) {
    result.taskId = row.taskId;
  }
  if (row.scheduledAt !== null) {
    result.scheduledAt = row.scheduledAt;
  }
  if (taskSnapshot) {
    result.taskName = taskSnapshot.name;
    result.taskStatus = taskSnapshot.status;
    if (taskSnapshot.reportId !== null) {
      result.taskReportId = taskSnapshot.reportId;
    }
    if (taskSnapshot.durationMs !== null) {
      result.taskDurationMs = taskSnapshot.durationMs;
    }
  }
  return result;
}

function loadTaskSnapshots(
  db: AppDatabase,
  taskIds: readonly string[],
): Map<string, TaskSnapshot> {
  const map = new Map<string, TaskSnapshot>();
  if (taskIds.length === 0) {
    return map;
  }
  const rows = db
    .select({
      id: task.id,
      name: task.name,
      status: task.status,
      reportId: task.reportId,
      durationMs: task.durationMs,
    })
    .from(task)
    .where(inArray(task.id, [...taskIds]))
    .all();

  for (const row of rows) {
    map.set(row.id, row);
  }
  return map;
}

export function getScheduleRow(
  db: AppDatabase,
  id: string,
): ScheduleRow | null {
  return db.select().from(schedule).where(eq(schedule.id, id)).get() ?? null;
}

export function getSchedule(db: AppDatabase, id: string): Schedule | null {
  const row = getScheduleRow(db, id);
  return row ? toPublicSchedule(row) : null;
}

export function listSchedules(
  db: AppDatabase,
  limit: number,
  offset: number,
  filter: ListSchedulesFilter = {},
): SchedulePage {
  const conditions = [];
  if (filter.enabled !== undefined) {
    conditions.push(eq(schedule.enabled, filter.enabled ? 1 : 0));
  }
  if (filter.datasetId) {
    conditions.push(eq(schedule.datasetId, filter.datasetId));
  }
  if (filter.platformId) {
    conditions.push(eq(schedule.platformId, filter.platformId));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const totalRow = whereClause
    ? db.select({ total: count() }).from(schedule).where(whereClause).get()
    : db.select({ total: count() }).from(schedule).get();
  const rows = whereClause
    ? db
        .select()
        .from(schedule)
        .where(whereClause)
        .orderBy(desc(schedule.updatedAt), desc(schedule.id))
        .limit(limit)
        .offset(offset)
        .all()
    : db
        .select()
        .from(schedule)
        .orderBy(desc(schedule.updatedAt), desc(schedule.id))
        .limit(limit)
        .offset(offset)
        .all();

  return {
    items: rows.map(toPublicSchedule),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function createScheduleRecord(
  db: AppDatabase,
  req: CreateScheduleReq,
  now = new Date(),
): Schedule {
  const name = req.name.trim();
  if (!name || name.length > 32) {
    throw new ScheduleValidationError(
      "Field 'name' must be between 1 and 32 characters.",
    );
  }
  const description = (req.description ?? '').trim().slice(0, 1024);

  const ds = getDataset(db, req.datasetId.trim());
  if (!ds || !ds.id) {
    throw new ScheduleNotFoundError(
      `Dataset '${req.datasetId}' was not found.`,
    );
  }

  const plat = getStoredPlatform(db, req.platformId.trim());
  if (!plat) {
    throw new ScheduleNotFoundError(
      `Platform '${req.platformId}' was not found.`,
    );
  }
  if (!plat.connectorId) {
    throw new ScheduleValidationError(
      `Platform '${plat.name}' does not have a connector bound.`,
    );
  }

  const enabled = req.enabled ?? true;
  const spec = validateAndNormalizeScheduleSpec(
    {
      scheduleType: req.scheduleType,
      scheduledAt: req.scheduledAt,
      intervalSeconds: req.intervalSeconds,
      cronExpr: req.cronExpr,
      timezone: req.timezone,
      expiresAt: req.expiresAt,
    },
    { now, requireFutureOnce: enabled },
  );

  const nextRunAt = enabled ? computeNextRunAt(spec, now) : null;
  if (enabled && nextRunAt === null) {
    throw new ScheduleValidationError(
      'Schedule has no upcoming run time before expiration.',
    );
  }

  const id = `sch_${randomBytes(6).toString('hex')}`;
  const nowIso = now.toISOString();

  db.insert(schedule)
    .values({
      id,
      name,
      description,
      datasetId: ds.id,
      datasetName: ds.name ?? ds.id,
      platformId: plat.id,
      platformName: plat.name,
      connectorId: plat.connectorId,
      scheduleType: spec.scheduleType,
      scheduledAt: spec.scheduledAt,
      intervalSeconds: spec.intervalSeconds,
      cronExpr: spec.cronExpr,
      timezone: spec.timezone,
      overlapPolicy: req.overlapPolicy ?? DEFAULT_OVERLAP_POLICY,
      misfirePolicy: req.misfirePolicy ?? DEFAULT_MISFIRE_POLICY,
      enabled: enabled ? 1 : 0,
      runCount: 0,
      nextRunAt,
      lastTriggeredAt: null,
      lastTaskId: null,
      lastTriggerOutcome: null,
      lastError: null,
      expiresAt: spec.expiresAt,
      createdAt: nowIso,
      updatedAt: nowIso,
    })
    .run();

  return getSchedule(db, id)!;
}

export function updateScheduleRecord(
  db: AppDatabase,
  id: string,
  req: UpdateScheduleReq,
  now = new Date(),
): Schedule {
  const existing = getScheduleRow(db, id);
  if (!existing) {
    throw new ScheduleNotFoundError(`Schedule '${id}' was not found.`);
  }

  const name = req.name !== undefined ? req.name.trim() : existing.name;
  if (!name || name.length > 32) {
    throw new ScheduleValidationError(
      "Field 'name' must be between 1 and 32 characters.",
    );
  }
  const description =
    req.description !== undefined
      ? req.description.trim().slice(0, 1024)
      : existing.description;

  let datasetId = existing.datasetId;
  let datasetName = existing.datasetName;
  if (req.datasetId !== undefined && req.datasetId.trim() !== existing.datasetId) {
    const ds = getDataset(db, req.datasetId.trim());
    if (!ds || !ds.id) {
      throw new ScheduleNotFoundError(
        `Dataset '${req.datasetId}' was not found.`,
      );
    }
    datasetId = ds.id;
    datasetName = ds.name ?? ds.id;
  }

  let platformId = existing.platformId;
  let platformName = existing.platformName;
  let connectorId = existing.connectorId;
  if (
    req.platformId !== undefined &&
    req.platformId.trim() !== existing.platformId
  ) {
    const plat = getStoredPlatform(db, req.platformId.trim());
    if (!plat) {
      throw new ScheduleNotFoundError(
        `Platform '${req.platformId}' was not found.`,
      );
    }
    if (!plat.connectorId) {
      throw new ScheduleValidationError(
        `Platform '${plat.name}' does not have a connector bound.`,
      );
    }
    platformId = plat.id;
    platformName = plat.name;
    connectorId = plat.connectorId;
  }

  const nextScheduleType = req.scheduleType ?? existing.scheduleType;
  const nextExpiresAtInput = req.clearExpiresAt
    ? null
    : req.expiresAt !== undefined
      ? req.expiresAt
      : existing.expiresAt;

  const nextEnabled = req.enabled ?? existing.enabled === 1;
  const spec = validateAndNormalizeScheduleSpec(
    {
      scheduleType: nextScheduleType,
      scheduledAt:
        req.scheduledAt !== undefined ? req.scheduledAt : existing.scheduledAt,
      intervalSeconds:
        req.intervalSeconds !== undefined
          ? req.intervalSeconds
          : existing.intervalSeconds,
      cronExpr: req.cronExpr !== undefined ? req.cronExpr : existing.cronExpr,
      timezone: req.timezone !== undefined ? req.timezone : existing.timezone,
      expiresAt: nextExpiresAtInput,
    },
    { now, requireFutureOnce: nextEnabled },
  );

  const scheduleRuleChanged =
    req.scheduleType !== undefined ||
    req.scheduledAt !== undefined ||
    req.intervalSeconds !== undefined ||
    req.cronExpr !== undefined ||
    req.timezone !== undefined ||
    req.expiresAt !== undefined ||
    req.clearExpiresAt === true ||
    req.enabled !== undefined;

  let nextRunAt = existing.nextRunAt;
  if (!nextEnabled) {
    nextRunAt = null;
  } else if (scheduleRuleChanged || existing.nextRunAt === null) {
    nextRunAt = computeNextRunAt(spec, now);
    if (nextRunAt === null) {
      throw new ScheduleValidationError(
        'Schedule has no upcoming run time before expiration.',
      );
    }
  }

  db.update(schedule)
    .set({
      name,
      description,
      datasetId,
      datasetName,
      platformId,
      platformName,
      connectorId,
      scheduleType: spec.scheduleType,
      scheduledAt: spec.scheduledAt,
      intervalSeconds: spec.intervalSeconds,
      cronExpr: spec.cronExpr,
      timezone: spec.timezone,
      overlapPolicy: req.overlapPolicy ?? existing.overlapPolicy,
      misfirePolicy: req.misfirePolicy ?? existing.misfirePolicy,
      enabled: nextEnabled ? 1 : 0,
      nextRunAt,
      expiresAt: spec.expiresAt,
      updatedAt: now.toISOString(),
    })
    .where(eq(schedule.id, id))
    .run();

  return getSchedule(db, id)!;
}

export function deleteScheduleRecord(db: AppDatabase, id: string): boolean {
  const result = db.delete(schedule).where(eq(schedule.id, id)).run();
  return result.changes > 0;
}

export function listDueScheduleRows(
  db: AppDatabase,
  nowIso: string,
  limit = 50,
): ScheduleRow[] {
  return db
    .select()
    .from(schedule)
    .where(
      and(
        eq(schedule.enabled, 1),
        isNotNull(schedule.nextRunAt),
        lte(schedule.nextRunAt, nowIso),
      ),
    )
    .orderBy(schedule.nextRunAt, schedule.id)
    .limit(limit)
    .all();
}

export function getScheduleTrigger(
  db: AppDatabase,
  triggerId: string,
): ScheduleTrigger | null {
  const row =
    db
      .select()
      .from(scheduleTrigger)
      .where(eq(scheduleTrigger.id, triggerId))
      .get() ?? null;
  if (!row) {
    return null;
  }
  const snapshots = row.taskId
    ? loadTaskSnapshots(db, [row.taskId])
    : new Map<string, TaskSnapshot>();
  return toPublicTrigger(
    row,
    row.taskId ? snapshots.get(row.taskId) : undefined,
  );
}

export function listScheduleTriggers(
  db: AppDatabase,
  scheduleId: string,
  limit: number,
  offset: number,
): ScheduleTriggerPage {
  const existing = getScheduleRow(db, scheduleId);
  if (!existing) {
    throw new ScheduleNotFoundError(`Schedule '${scheduleId}' was not found.`);
  }

  const totalRow = db
    .select({ total: count() })
    .from(scheduleTrigger)
    .where(eq(scheduleTrigger.scheduleId, scheduleId))
    .get();

  const rows = db
    .select()
    .from(scheduleTrigger)
    .where(eq(scheduleTrigger.scheduleId, scheduleId))
    .orderBy(desc(scheduleTrigger.createdAt), desc(scheduleTrigger.id))
    .limit(limit)
    .offset(offset)
    .all();

  const taskIds = rows
    .map((row) => row.taskId)
    .filter((id): id is string => id !== null);
  const snapshots = loadTaskSnapshots(db, taskIds);

  return {
    items: rows.map((row) =>
      toPublicTrigger(row, row.taskId ? snapshots.get(row.taskId) : undefined),
    ),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export type ClaimDueScheduleResult =
  | { status: 'already_claimed' }
  | {
      status: 'recorded';
      triggerId: string;
      outcome: Exclude<ScheduleTriggerOutcome, 'triggered'>;
      message: string;
    }
  | {
      status: 'spawned';
      triggerId: string;
      taskId: string;
      cancelledTaskIds: string[];
    };

function insertTaskAndTrigger(
  db: AppDatabase,
  params: {
    row: ScheduleRow;
    source: ScheduleTriggerSource;
    scheduledAt: string | null;
    nowIso: string;
    nextEnabled?: number;
    nextRunAt?: string | null;
    updateNextScheduleFields: boolean;
  },
):
  | {
      ok: true;
      triggerId: string;
      taskId: string;
    }
  | {
      ok: false;
      triggerId: string;
      message: string;
    } {
  const ds = getDataset(db, params.row.datasetId);
  const plat = getStoredPlatform(db, params.row.platformId);
  const triggerId = `trg_${randomBytes(6).toString('hex')}`;

  let preflightError: string | null = null;
  if (!ds || !ds.id) {
    preflightError = `Dataset '${params.row.datasetId}' was not found.`;
  } else if (!plat) {
    preflightError = `Platform '${params.row.platformId}' was not found.`;
  } else if (!plat.connectorId) {
    preflightError = `Platform '${plat.name}' does not have a connector bound.`;
  }

  if (preflightError) {
    db.transaction((tx) => {
      tx.insert(scheduleTrigger)
        .values({
          id: triggerId,
          scheduleId: params.row.id,
          taskId: null,
          triggerSource: params.source,
          outcome: 'failed',
          message: preflightError,
          scheduledAt: params.scheduledAt,
          triggeredAt: params.nowIso,
          createdAt: params.nowIso,
        })
        .run();

      tx.update(schedule)
        .set({
          ...(params.updateNextScheduleFields
            ? {
                enabled: params.nextEnabled,
                nextRunAt: params.nextRunAt,
              }
            : {}),
          lastTriggeredAt: params.nowIso,
          lastTriggerOutcome: 'failed',
          lastError: preflightError,
          updatedAt: params.nowIso,
        })
        .where(eq(schedule.id, params.row.id))
        .run();
    });
    return { ok: false, triggerId, message: preflightError };
  }

  const nextRunCount = params.row.runCount + 1;
  const taskId = `tsk_${randomBytes(6).toString('hex')}`;
  const taskName = buildScheduledTaskName(params.row.name, nextRunCount);

  db.transaction((tx) => {
    tx.insert(task)
      .values({
        id: taskId,
        name: taskName,
        description: params.row.description,
        datasetId: ds!.id!,
        datasetName: ds!.name ?? ds!.id!,
        documentCount: ds!.documentCount ?? 0,
        tableCount: ds!.tableCount ?? 0,
        platformId: plat!.id,
        platformName: plat!.name,
        connectorId: plat!.connectorId ?? null,
        triggerType: 'schedule',
        scheduleId: params.row.id,
        scheduleName: params.row.name,
        status: 'pending',
        currentStage: 'prepare',
        reportId: null,
        errorMessage: null,
        durationMs: null,
        startedAt: null,
        finishedAt: null,
        createdAt: params.nowIso,
        updatedAt: params.nowIso,
      })
      .run();

    for (const stage of TASK_STAGE_SEQUENCE) {
      tx.insert(taskStage)
        .values({
          id: `stg_${randomBytes(6).toString('hex')}`,
          taskId,
          stageKey: stage.key,
          stageOrder: stage.order,
          status: 'pending',
          detail: '',
          durationMs: null,
          startedAt: null,
          finishedAt: null,
        })
        .run();
    }

    tx.insert(scheduleTrigger)
      .values({
        id: triggerId,
        scheduleId: params.row.id,
        taskId,
        triggerSource: params.source,
        outcome: 'triggered',
        message: '',
        scheduledAt: params.scheduledAt,
        triggeredAt: params.nowIso,
        createdAt: params.nowIso,
      })
      .run();

    tx.update(schedule)
      .set({
        datasetName: ds!.name ?? ds!.id!,
        platformName: plat!.name,
        connectorId: plat!.connectorId ?? null,
        ...(params.updateNextScheduleFields
          ? {
              enabled: params.nextEnabled,
              nextRunAt: params.nextRunAt,
            }
          : {}),
        runCount: nextRunCount,
        lastTriggeredAt: params.nowIso,
        lastTaskId: taskId,
        lastTriggerOutcome: 'triggered',
        lastError: null,
        updatedAt: params.nowIso,
      })
      .where(eq(schedule.id, params.row.id))
      .run();
  });

  return { ok: true, triggerId, taskId };
}

export function claimDueSchedule(
  db: AppDatabase,
  scheduleId: string,
  expectedNextRunAt: string,
  now: Date,
  cancelRunningTask: (taskId: string) => void,
): ClaimDueScheduleResult {
  const row = getScheduleRow(db, scheduleId);
  if (!row || row.enabled !== 1 || row.nextRunAt !== expectedNextRunAt) {
    return { status: 'already_claimed' };
  }

  const nowIso = now.toISOString();
  const spec = rowToSpec(row);
  const nextRunAt =
    spec.scheduleType === 'once' ? null : computeNextRunAt(spec, now);
  const nextEnabled = nextRunAt === null ? 0 : 1;

  const expectedMs = Date.parse(expectedNextRunAt);
  const isMisfire = now.getTime() - expectedMs > MISFIRE_GRACE_MS;

  if (isMisfire && row.misfirePolicy === 'skip') {
    const triggerId = `trg_${randomBytes(6).toString('hex')}`;
    const message =
      'Skipped missed scheduled run because the planned time passed while the scheduler was offline.';
    const claimed = db.transaction((tx) => {
      const updated = tx
        .update(schedule)
        .set({
          enabled: nextEnabled,
          nextRunAt,
          lastTriggeredAt: nowIso,
          lastTriggerOutcome: 'skipped_misfire',
          lastError: null,
          updatedAt: nowIso,
        })
        .where(
          and(
            eq(schedule.id, scheduleId),
            eq(schedule.enabled, 1),
            eq(schedule.nextRunAt, expectedNextRunAt),
          ),
        )
        .run();
      if (updated.changes === 0) {
        return false;
      }
      tx.insert(scheduleTrigger)
        .values({
          id: triggerId,
          scheduleId,
          taskId: null,
          triggerSource: 'schedule',
          outcome: 'skipped_misfire',
          message,
          scheduledAt: expectedNextRunAt,
          triggeredAt: nowIso,
          createdAt: nowIso,
        })
        .run();
      return true;
    });

    if (!claimed) {
      return { status: 'already_claimed' };
    }
    return {
      status: 'recorded',
      triggerId,
      outcome: 'skipped_misfire',
      message,
    };
  }

  const runningTaskIds = listRunningTaskIdsForSchedule(db, scheduleId);
  if (runningTaskIds.length > 0 && row.overlapPolicy === 'skip') {
    const triggerId = `trg_${randomBytes(6).toString('hex')}`;
    const message =
      'Skipped because a previous task from this schedule is still running.';
    const claimed = db.transaction((tx) => {
      const updated = tx
        .update(schedule)
        .set({
          enabled: nextEnabled,
          nextRunAt,
          lastTriggeredAt: nowIso,
          lastTriggerOutcome: 'skipped_overlap',
          lastError: null,
          updatedAt: nowIso,
        })
        .where(
          and(
            eq(schedule.id, scheduleId),
            eq(schedule.enabled, 1),
            eq(schedule.nextRunAt, expectedNextRunAt),
          ),
        )
        .run();
      if (updated.changes === 0) {
        return false;
      }
      tx.insert(scheduleTrigger)
        .values({
          id: triggerId,
          scheduleId,
          taskId: null,
          triggerSource: 'schedule',
          outcome: 'skipped_overlap',
          message,
          scheduledAt: expectedNextRunAt,
          triggeredAt: nowIso,
          createdAt: nowIso,
        })
        .run();
      return true;
    });

    if (!claimed) {
      return { status: 'already_claimed' };
    }
    return {
      status: 'recorded',
      triggerId,
      outcome: 'skipped_overlap',
      message,
    };
  }

  const cancelledTaskIds: string[] = [];
  if (runningTaskIds.length > 0 && row.overlapPolicy === 'cancel_previous') {
    for (const runningId of runningTaskIds) {
      cancelRunningTask(runningId);
      cancelledTaskIds.push(runningId);
    }
  }

  // Re-verify optimistic claim right before creating the task and advancing nextRunAt.
  const latest = getScheduleRow(db, scheduleId);
  if (!latest || latest.enabled !== 1 || latest.nextRunAt !== expectedNextRunAt) {
    return { status: 'already_claimed' };
  }

  const inserted = insertTaskAndTrigger(db, {
    row: latest,
    source: 'schedule',
    scheduledAt: expectedNextRunAt,
    nowIso,
    nextEnabled,
    nextRunAt,
    updateNextScheduleFields: true,
  });

  if (!inserted.ok) {
    return {
      status: 'recorded',
      triggerId: inserted.triggerId,
      outcome: 'failed',
      message: inserted.message,
    };
  }

  return {
    status: 'spawned',
    triggerId: inserted.triggerId,
    taskId: inserted.taskId,
    cancelledTaskIds,
  };
}

export function spawnManualScheduleTrigger(
  db: AppDatabase,
  row: ScheduleRow,
  now: Date,
): { ok: true; triggerId: string; taskId: string } | { ok: false; triggerId: string; message: string } {
  return insertTaskAndTrigger(db, {
    row,
    source: 'manual',
    scheduledAt: null,
    nowIso: now.toISOString(),
    updateNextScheduleFields: false,
  });
}
