import type {
  ConnectorId,
  Task,
  TaskStageKey,
} from '@ontology-evaluation/api/types';
import { getConnectorDefinition } from '../connectors/registry.js';
import {
  ConnectorNotImplementedError,
  type ConnectorLifecycle,
} from '../connectors/sdk.js';
import { getDataset } from '../datasets/dataset-store.js';
import type { AppDatabase } from '../db/index.js';
import { getStoredPlatform } from '../platforms/platform-store.js';
import { createReport } from '../reports/report-store.js';
import {
  TaskConflictError,
  TaskNotFoundError,
  TaskValidationError,
} from './errors.js';
import {
  completeTaskRecord,
  deleteTaskRecord,
  failTaskRecord,
  getTask,
  getTaskRow,
  resetCancelledTaskRecord,
  resetTaskForExecution,
  updateTaskStageRecord,
} from './task-store.js';

export type ConnectorLifecycleOverrides = Partial<
  Record<ConnectorId, ConnectorLifecycle>
>;

const activeControllers = new WeakMap<
  AppDatabase,
  Map<string, AbortController>
>();

function getControllerMap(db: AppDatabase): Map<string, AbortController> {
  let map = activeControllers.get(db);
  if (!map) {
    map = new Map<string, AbortController>();
    activeControllers.set(db, map);
  }
  return map;
}

function registerAbortController(
  db: AppDatabase,
  taskId: string,
): AbortController {
  const map = getControllerMap(db);
  map.get(taskId)?.abort();
  const controller = new AbortController();
  map.set(taskId, controller);
  return controller;
}

function clearAbortController(
  db: AppDatabase,
  taskId: string,
  controller: AbortController,
): void {
  const map = getControllerMap(db);
  if (map.get(taskId) === controller) {
    map.delete(taskId);
  }
}

export function abortTaskController(db: AppDatabase, taskId: string): void {
  const map = getControllerMap(db);
  const controller = map.get(taskId);
  if (controller) {
    controller.abort();
    map.delete(taskId);
  }
}

export function abortAllDatabaseTasks(db: AppDatabase): void {
  const map = activeControllers.get(db);
  if (!map) {
    return;
  }
  for (const controller of map.values()) {
    controller.abort();
  }
  map.clear();
}

function isTaskStillRunning(
  db: AppDatabase,
  taskId: string,
  signal: AbortSignal,
): boolean {
  if (signal.aborted) {
    return false;
  }
  const row = getTaskRow(db, taskId);
  return row?.status === 'running';
}

export function startTaskExecution(
  db: AppDatabase,
  taskId: string,
  connectorLifecycles?: ConnectorLifecycleOverrides,
): Task {
  const existing = getTaskRow(db, taskId);
  if (!existing) {
    throw new TaskNotFoundError(`Task '${taskId}' was not found.`);
  }
  if (existing.status === 'running') {
    throw new TaskConflictError(`Task '${existing.name}' is already running.`);
  }

  const ds = getDataset(db, existing.datasetId);
  if (!ds || !ds.id) {
    throw new TaskNotFoundError(
      `Dataset '${existing.datasetId}' was not found.`,
    );
  }

  const plat = getStoredPlatform(db, existing.platformId);
  if (!plat) {
    throw new TaskNotFoundError(
      `Platform '${existing.platformId}' was not found.`,
    );
  }
  if (!plat.connectorId) {
    throw new TaskValidationError(
      `Platform '${plat.name}' does not have a connector bound.`,
    );
  }

  const connectorId = plat.connectorId;
  const connectorDef = getConnectorDefinition(connectorId);
  const override = connectorLifecycles?.[connectorId];
  const prepareData = override?.prepareData ?? connectorDef?.prepareData;
  const buildOntology = override?.buildOntology ?? connectorDef?.buildOntology;

  const { startedAt } = resetTaskForExecution(db, {
    taskId,
    datasetName: ds.name ?? ds.id,
    documentCount: ds.documentCount ?? 0,
    tableCount: ds.tableCount ?? 0,
    platformName: plat.name,
    connectorId,
  });

  const startedAtMs = Date.parse(startedAt);
  const controller = registerAbortController(db, taskId);

  const makeContext = (stageKey: TaskStageKey) => ({
    taskId,
    datasetId: ds.id!,
    platformId: plat.id,
    config: plat.config,
    signal: controller.signal,
    reportProgress: (detail: string) => {
      if (!isTaskStillRunning(db, taskId, controller.signal)) {
        return;
      }
      updateTaskStageRecord(db, {
        taskId,
        stageKey,
        status: 'running',
        detail,
      });
    },
  });

  const executePipeline = async () => {
    let activeStage: TaskStageKey = 'prepare';
    let activeStageStartedAtMs = startedAtMs;

    try {
      if (!buildOntology) {
        throw new ConnectorNotImplementedError(connectorId, 'buildOntology');
      }

      if (prepareData) {
        await prepareData(makeContext('prepare'));
      }

      if (!isTaskStillRunning(db, taskId, controller.signal)) {
        return;
      }

      const prepareFinishedMs = Date.now();
      updateTaskStageRecord(db, {
        taskId,
        stageKey: 'prepare',
        status: 'completed',
        finishedAt: new Date(prepareFinishedMs).toISOString(),
        durationMs: Math.max(0, prepareFinishedMs - activeStageStartedAtMs),
        nextCurrentStage: 'modeling',
      });

      activeStage = 'modeling';
      activeStageStartedAtMs = Date.now();
      updateTaskStageRecord(db, {
        taskId,
        stageKey: 'modeling',
        status: 'running',
        startedAt: new Date(activeStageStartedAtMs).toISOString(),
        nextCurrentStage: 'modeling',
      });

      await buildOntology(makeContext('modeling'));

      if (!isTaskStillRunning(db, taskId, controller.signal)) {
        return;
      }

      const modelingFinishedMs = Date.now();
      updateTaskStageRecord(db, {
        taskId,
        stageKey: 'modeling',
        status: 'completed',
        finishedAt: new Date(modelingFinishedMs).toISOString(),
        durationMs: Math.max(0, modelingFinishedMs - activeStageStartedAtMs),
        nextCurrentStage: 'evaluate',
      });

      activeStage = 'evaluate';
      activeStageStartedAtMs = Date.now();
      updateTaskStageRecord(db, {
        taskId,
        stageKey: 'evaluate',
        status: 'running',
        startedAt: new Date(activeStageStartedAtMs).toISOString(),
        nextCurrentStage: 'evaluate',
      });

      const freshTask = getTaskRow(db, taskId);
      if (!freshTask || !isTaskStillRunning(db, taskId, controller.signal)) {
        return;
      }

      const createdReport = createReport(db, {
        name: freshTask.name,
        evaluationName: freshTask.name,
        platformId: plat.id,
        platformName: plat.name,
        connectorId,
        datasetId: ds.id!,
        datasetName: ds.name ?? ds.id!,
      });

      if (!isTaskStillRunning(db, taskId, controller.signal)) {
        return;
      }

      completeTaskRecord(db, {
        taskId,
        reportId: createdReport.id!,
        startedAtMs,
        evaluateStageStartedAtMs: activeStageStartedAtMs,
        evaluateDetail: createdReport.name ?? createdReport.id!,
      });
    } catch (error) {
      if (!isTaskStillRunning(db, taskId, controller.signal)) {
        return;
      }
      const message =
        error instanceof Error ? error.message : 'Task execution failed.';
      failTaskRecord(db, {
        taskId,
        stageKey: activeStage,
        stageStartedAtMs: activeStageStartedAtMs,
        startedAtMs,
        errorMessage: message,
      });
    } finally {
      clearAbortController(db, taskId, controller);
    }
  };

  void executePipeline();

  return getTask(db, taskId)!;
}

export function cancelTaskExecution(db: AppDatabase, taskId: string): Task {
  abortTaskController(db, taskId);
  return resetCancelledTaskRecord(db, taskId);
}

export function deleteTaskAndAbort(db: AppDatabase, taskId: string): boolean {
  abortTaskController(db, taskId);
  return deleteTaskRecord(db, taskId);
}
