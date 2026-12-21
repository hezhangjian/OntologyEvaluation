import { randomBytes } from 'node:crypto';
import type {
  CreateTaskReq,
  Task,
  TaskPage,
  TaskStage,
  TaskStageKey,
  TaskStageStatus,
  TaskStatus,
  TaskTriggerType,
  UpdateTaskReq,
} from '@ontology-evaluation/api/types';
import { and, asc, count, desc, eq, inArray } from 'drizzle-orm';
import { getDataset } from '../datasets/dataset-store.js';
import type { AppDatabase } from '../db/index.js';
import { getStoredPlatform } from '../platforms/platform-store.js';
import {
  TaskConflictError,
  TaskNotFoundError,
  TaskValidationError,
} from './errors.js';
import { TASK_STAGE_SEQUENCE, task, taskStage } from './schema.js';

export type TaskRow = typeof task.$inferSelect;
type TaskStageRow = typeof taskStage.$inferSelect;

function toPublicStage(row: TaskStageRow): TaskStage {
  const stage: TaskStage = {
    key: row.stageKey,
    status: row.status,
    detail: row.detail,
  };
  if (row.startedAt !== null) {
    stage.startedAt = row.startedAt;
  }
  if (row.finishedAt !== null) {
    stage.finishedAt = row.finishedAt;
  }
  if (row.durationMs !== null) {
    stage.durationMs = row.durationMs;
  }
  return stage;
}

function toPublicTask(row: TaskRow, stages: readonly TaskStage[]): Task {
  const result: Task = {
    id: row.id,
    name: row.name,
    description: row.description,
    datasetId: row.datasetId,
    datasetName: row.datasetName,
    documentCount: row.documentCount,
    tableCount: row.tableCount,
    platformId: row.platformId,
    platformName: row.platformName,
    triggerType: row.triggerType,
    status: row.status,
    currentStage: row.currentStage,
    stages: [...stages],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (row.connectorId !== null) {
    result.connectorId = row.connectorId;
  }
  if (row.scheduleId !== null) {
    result.scheduleId = row.scheduleId;
  }
  if (row.scheduleName !== null) {
    result.scheduleName = row.scheduleName;
  }
  if (row.reportId !== null) {
    result.reportId = row.reportId;
  }
  if (row.errorMessage !== null) {
    result.errorMessage = row.errorMessage;
  }
  if (row.startedAt !== null) {
    result.startedAt = row.startedAt;
  }
  if (row.finishedAt !== null) {
    result.finishedAt = row.finishedAt;
  }
  if (row.durationMs !== null) {
    result.durationMs = row.durationMs;
  }
  return result;
}

function loadStagesByTaskIds(
  db: AppDatabase,
  taskIds: readonly string[],
): Map<string, TaskStage[]> {
  const map = new Map<string, TaskStage[]>();
  if (taskIds.length === 0) {
    return map;
  }
  for (const id of taskIds) {
    map.set(id, []);
  }

  const rows = db
    .select()
    .from(taskStage)
    .where(inArray(taskStage.taskId, [...taskIds]))
    .orderBy(asc(taskStage.stageOrder))
    .all();

  for (const row of rows) {
    const list = map.get(row.taskId);
    if (list) {
      list.push(toPublicStage(row));
    }
  }
  return map;
}

export function recoverStaleTasks(db: AppDatabase): void {
  const staleRows = db
    .select({ id: task.id })
    .from(task)
    .where(eq(task.status, 'running'))
    .all();

  if (staleRows.length === 0) {
    return;
  }

  const now = new Date().toISOString();
  const staleIds = staleRows.map((row) => row.id);
  const message = 'Task was interrupted when the server restarted.';

  db.transaction((tx) => {
    tx.update(task)
      .set({
        status: 'failed',
        errorMessage: message,
        finishedAt: now,
        updatedAt: now,
      })
      .where(inArray(task.id, staleIds))
      .run();

    tx.update(taskStage)
      .set({
        status: 'failed',
        detail: message,
        finishedAt: now,
      })
      .where(
        and(
          inArray(taskStage.taskId, staleIds),
          eq(taskStage.status, 'running'),
        ),
      )
      .run();
  });
}

export function getTaskRow(db: AppDatabase, id: string): TaskRow | null {
  return db.select().from(task).where(eq(task.id, id)).get() ?? null;
}

export interface ListTasksFilter {
  scheduleId?: string;
  triggerType?: TaskTriggerType;
}

export function listTasks(
  db: AppDatabase,
  limit: number,
  offset: number,
  filter: ListTasksFilter = {},
): TaskPage {
  const conditions = [];
  if (filter.scheduleId) {
    conditions.push(eq(task.scheduleId, filter.scheduleId));
  }
  if (filter.triggerType) {
    conditions.push(eq(task.triggerType, filter.triggerType));
  }
  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const totalRow = whereClause
    ? db.select({ total: count() }).from(task).where(whereClause).get()
    : db.select({ total: count() }).from(task).get();
  const rows = whereClause
    ? db
        .select()
        .from(task)
        .where(whereClause)
        .orderBy(desc(task.updatedAt), desc(task.id))
        .limit(limit)
        .offset(offset)
        .all()
    : db
        .select()
        .from(task)
        .orderBy(desc(task.updatedAt), desc(task.id))
        .limit(limit)
        .offset(offset)
        .all();

  const stagesMap = loadStagesByTaskIds(
    db,
    rows.map((row) => row.id),
  );

  return {
    items: rows.map((row) => toPublicTask(row, stagesMap.get(row.id) ?? [])),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function listRunningTaskIdsForSchedule(
  db: AppDatabase,
  scheduleId: string,
): string[] {
  return db
    .select({ id: task.id })
    .from(task)
    .where(and(eq(task.scheduleId, scheduleId), eq(task.status, 'running')))
    .all()
    .map((row) => row.id);
}

export function countRunningScheduledTasks(db: AppDatabase): number {
  const row = db
    .select({ total: count() })
    .from(task)
    .where(and(eq(task.triggerType, 'schedule'), eq(task.status, 'running')))
    .get();
  return row?.total ?? 0;
}

export function getTask(db: AppDatabase, id: string): Task | null {
  const row = getTaskRow(db, id);
  if (!row) {
    return null;
  }
  const stagesMap = loadStagesByTaskIds(db, [row.id]);
  return toPublicTask(row, stagesMap.get(row.id) ?? []);
}

export interface CreateTaskOrigin {
  triggerType?: TaskTriggerType;
  scheduleId?: string | null;
  scheduleName?: string | null;
}

export function createTaskRecord(
  db: AppDatabase,
  req: CreateTaskReq,
  origin: CreateTaskOrigin = {},
): Task {
  const name = req.name.trim();
  if (!name || name.length > 32) {
    throw new TaskValidationError(
      "Field 'name' must be between 1 and 32 characters.",
    );
  }
  const description = (req.description ?? '').trim().slice(0, 1024);

  const ds = getDataset(db, req.datasetId.trim());
  if (!ds || !ds.id) {
    throw new TaskNotFoundError(`Dataset '${req.datasetId}' was not found.`);
  }

  const plat = getStoredPlatform(db, req.platformId.trim());
  if (!plat) {
    throw new TaskNotFoundError(`Platform '${req.platformId}' was not found.`);
  }

  const id = `tsk_${randomBytes(6).toString('hex')}`;
  const now = new Date().toISOString();

  db.transaction((tx) => {
    tx.insert(task)
      .values({
        id,
        name,
        description,
        datasetId: ds.id!,
        datasetName: ds.name ?? ds.id!,
        documentCount: ds.documentCount ?? 0,
        tableCount: ds.tableCount ?? 0,
        platformId: plat.id,
        platformName: plat.name,
        connectorId: plat.connectorId ?? null,
        triggerType: origin.triggerType ?? 'manual',
        scheduleId: origin.scheduleId ?? null,
        scheduleName: origin.scheduleName ?? null,
        status: 'pending',
        currentStage: 'prepare',
        reportId: null,
        errorMessage: null,
        durationMs: null,
        startedAt: null,
        finishedAt: null,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    for (const stage of TASK_STAGE_SEQUENCE) {
      tx.insert(taskStage)
        .values({
          id: `stg_${randomBytes(6).toString('hex')}`,
          taskId: id,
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
  });

  return getTask(db, id)!;
}

export function updateTaskRecord(
  db: AppDatabase,
  id: string,
  req: UpdateTaskReq,
): Task {
  const existing = getTaskRow(db, id);
  if (!existing) {
    throw new TaskNotFoundError(`Task '${id}' was not found.`);
  }

  const name = req.name !== undefined ? req.name.trim() : existing.name;
  if (!name || name.length > 32) {
    throw new TaskValidationError(
      "Field 'name' must be between 1 and 32 characters.",
    );
  }
  const description =
    req.description !== undefined
      ? req.description.trim().slice(0, 1024)
      : existing.description;

  let datasetId = existing.datasetId;
  let datasetName = existing.datasetName;
  let documentCount = existing.documentCount;
  let tableCount = existing.tableCount;
  let platformId = existing.platformId;
  let platformName = existing.platformName;
  let connectorId = existing.connectorId;

  const changingTarget =
    (req.datasetId !== undefined && req.datasetId.trim() !== existing.datasetId) ||
    (req.platformId !== undefined &&
      req.platformId.trim() !== existing.platformId);

  if (changingTarget) {
    if (existing.status !== 'pending') {
      throw new TaskConflictError(
        'Dataset and platform can only be changed before a task has started.',
      );
    }

    if (req.datasetId !== undefined) {
      const ds = getDataset(db, req.datasetId.trim());
      if (!ds || !ds.id) {
        throw new TaskNotFoundError(`Dataset '${req.datasetId}' was not found.`);
      }
      datasetId = ds.id;
      datasetName = ds.name ?? ds.id;
      documentCount = ds.documentCount ?? 0;
      tableCount = ds.tableCount ?? 0;
    }

    if (req.platformId !== undefined) {
      const plat = getStoredPlatform(db, req.platformId.trim());
      if (!plat) {
        throw new TaskNotFoundError(
          `Platform '${req.platformId}' was not found.`,
        );
      }
      platformId = plat.id;
      platformName = plat.name;
      connectorId = plat.connectorId ?? null;
    }
  }

  db.update(task)
    .set({
      name,
      description,
      datasetId,
      datasetName,
      documentCount,
      tableCount,
      platformId,
      platformName,
      connectorId,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(task.id, id))
    .run();

  return getTask(db, id)!;
}

export function deleteTaskRecord(db: AppDatabase, id: string): boolean {
  const result = db.delete(task).where(eq(task.id, id)).run();
  return result.changes > 0;
}

export function resetTaskForExecution(
  db: AppDatabase,
  params: {
    taskId: string;
    datasetName: string;
    documentCount: number;
    tableCount: number;
    platformName: string;
    connectorId: TaskRow['connectorId'];
  },
): { startedAt: string } {
  const now = new Date().toISOString();

  db.transaction((tx) => {
    tx.update(task)
      .set({
        datasetName: params.datasetName,
        documentCount: params.documentCount,
        tableCount: params.tableCount,
        platformName: params.platformName,
        connectorId: params.connectorId,
        status: 'running',
        currentStage: 'prepare',
        reportId: null,
        errorMessage: null,
        durationMs: null,
        startedAt: now,
        finishedAt: null,
        updatedAt: now,
      })
      .where(eq(task.id, params.taskId))
      .run();

    for (const stage of TASK_STAGE_SEQUENCE) {
      const isFirst = stage.key === 'prepare';
      tx.update(taskStage)
        .set({
          status: isFirst ? 'running' : 'pending',
          detail: '',
          durationMs: null,
          startedAt: isFirst ? now : null,
          finishedAt: null,
        })
        .where(
          and(
            eq(taskStage.taskId, params.taskId),
            eq(taskStage.stageKey, stage.key),
          ),
        )
        .run();
    }
  });

  return { startedAt: now };
}

export function updateTaskStageRecord(
  db: AppDatabase,
  params: {
    taskId: string;
    stageKey: TaskStageKey;
    status: TaskStageStatus;
    detail?: string;
    startedAt?: string | null;
    finishedAt?: string | null;
    durationMs?: number | null;
    nextCurrentStage?: TaskStageKey;
  },
): void {
  const now = new Date().toISOString();

  db.transaction((tx) => {
    const stageUpdates: Partial<typeof taskStage.$inferInsert> = {
      status: params.status,
    };
    if (params.detail !== undefined) {
      stageUpdates.detail = params.detail;
    }
    if (params.startedAt !== undefined) {
      stageUpdates.startedAt = params.startedAt;
    }
    if (params.finishedAt !== undefined) {
      stageUpdates.finishedAt = params.finishedAt;
    }
    if (params.durationMs !== undefined) {
      stageUpdates.durationMs = params.durationMs;
    }

    tx.update(taskStage)
      .set(stageUpdates)
      .where(
        and(
          eq(taskStage.taskId, params.taskId),
          eq(taskStage.stageKey, params.stageKey),
        ),
      )
      .run();

    tx.update(task)
      .set({
        ...(params.nextCurrentStage
          ? { currentStage: params.nextCurrentStage }
          : {}),
        updatedAt: now,
      })
      .where(eq(task.id, params.taskId))
      .run();
  });
}

export function completeTaskRecord(
  db: AppDatabase,
  params: {
    taskId: string;
    reportId: string;
    startedAtMs: number;
    evaluateStageStartedAtMs: number;
    evaluateDetail: string;
  },
): void {
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const totalDurationMs = Math.max(0, nowMs - params.startedAtMs);
  const evaluateDurationMs = Math.max(
    0,
    nowMs - params.evaluateStageStartedAtMs,
  );

  db.transaction((tx) => {
    tx.update(taskStage)
      .set({
        status: 'completed',
        detail: params.evaluateDetail,
        finishedAt: now,
        durationMs: evaluateDurationMs,
      })
      .where(
        and(
          eq(taskStage.taskId, params.taskId),
          eq(taskStage.stageKey, 'evaluate'),
        ),
      )
      .run();

    tx.update(task)
      .set({
        status: 'completed',
        currentStage: 'evaluate',
        reportId: params.reportId,
        errorMessage: null,
        finishedAt: now,
        durationMs: totalDurationMs,
        updatedAt: now,
      })
      .where(eq(task.id, params.taskId))
      .run();
  });
}

export function failTaskRecord(
  db: AppDatabase,
  params: {
    taskId: string;
    stageKey: TaskStageKey;
    stageStartedAtMs: number;
    startedAtMs: number;
    errorMessage: string;
  },
): void {
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const totalDurationMs = Math.max(0, nowMs - params.startedAtMs);
  const stageDurationMs = Math.max(0, nowMs - params.stageStartedAtMs);

  db.transaction((tx) => {
    tx.update(taskStage)
      .set({
        status: 'failed',
        detail: params.errorMessage,
        finishedAt: now,
        durationMs: stageDurationMs,
      })
      .where(
        and(
          eq(taskStage.taskId, params.taskId),
          eq(taskStage.stageKey, params.stageKey),
        ),
      )
      .run();

    tx.update(task)
      .set({
        status: 'failed',
        currentStage: params.stageKey,
        errorMessage: params.errorMessage,
        finishedAt: now,
        durationMs: totalDurationMs,
        updatedAt: now,
      })
      .where(eq(task.id, params.taskId))
      .run();
  });
}

export function resetCancelledTaskRecord(db: AppDatabase, taskId: string): Task {
  const existing = getTaskRow(db, taskId);
  if (!existing) {
    throw new TaskNotFoundError(`Task '${taskId}' was not found.`);
  }
  if (existing.status !== 'running') {
    return getTask(db, taskId)!;
  }

  const now = new Date().toISOString();
  db.transaction((tx) => {
    tx.update(task)
      .set({
        status: 'pending' as TaskStatus,
        currentStage: 'prepare',
        errorMessage: null,
        durationMs: null,
        startedAt: null,
        finishedAt: null,
        updatedAt: now,
      })
      .where(eq(task.id, taskId))
      .run();

    tx.update(taskStage)
      .set({
        status: 'pending',
        detail: '',
        durationMs: null,
        startedAt: null,
        finishedAt: null,
      })
      .where(eq(taskStage.taskId, taskId))
      .run();
  });

  return getTask(db, taskId)!;
}
