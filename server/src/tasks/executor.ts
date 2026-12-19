import type {
  ConnectorId,
  Task,
  TaskStageKey,
} from '@ontology-evaluation/api/types';
import { getConnectorDefinition } from '../connectors/registry.js';
import {
  ConnectorNotImplementedError,
  type ConnectorTaskDocument,
  type ConnectorTaskExecutor,
  type ConnectorTaskTable,
} from '../connectors/sdk.js';
import { getDataset } from '../datasets/dataset-store.js';
import { listDatasetDocuments } from '../datasets/document-store.js';
import { resolveDocumentFilePath } from '../datasets/storage.js';
import { listDatasetTables } from '../datasets/table-store.js';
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

export type ConnectorTaskExecutorOverrides = Partial<
  Record<ConnectorId, ConnectorTaskExecutor>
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

function collectDatasetAssets(
  db: AppDatabase,
  storageDir: string,
  datasetId: string,
): { documents: ConnectorTaskDocument[]; tables: ConnectorTaskTable[] } {
  const documents: ConnectorTaskDocument[] = [];
  let docOffset = 0;
  while (true) {
    const page = listDatasetDocuments(db, datasetId, 200, docOffset);
    if (!page || !page.items || page.items.length === 0) {
      break;
    }
    for (const doc of page.items) {
      if (!doc.id || !doc.fileName) {
        continue;
      }
      documents.push({
        id: doc.id,
        fileName: doc.fileName,
        mimeType: doc.mimeType ?? 'application/octet-stream',
        sizeBytes: doc.sizeBytes ?? 0,
        filePath: resolveDocumentFilePath(storageDir, datasetId, doc.id),
      });
    }
    docOffset += page.items.length;
    if (docOffset >= (page.total ?? documents.length)) {
      break;
    }
  }

  const tables: ConnectorTaskTable[] = [];
  let tblOffset = 0;
  while (true) {
    const page = listDatasetTables(db, datasetId, 200, tblOffset);
    if (!page || !page.items || page.items.length === 0) {
      break;
    }
    for (const tbl of page.items) {
      if (!tbl.id || !tbl.dataSourceId || !tbl.tableName) {
        continue;
      }
      tables.push({
        id: tbl.id,
        dataSourceId: tbl.dataSourceId,
        schemaName: tbl.schemaName ?? '',
        tableName: tbl.tableName,
      });
    }
    tblOffset += page.items.length;
    if (tblOffset >= (page.total ?? tables.length)) {
      break;
    }
  }

  return { documents, tables };
}

export function startTaskExecution(
  db: AppDatabase,
  storageDir: string,
  taskId: string,
  connectorTaskExecutors?: ConnectorTaskExecutorOverrides,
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
  const executor =
    connectorTaskExecutors?.[connectorId] ?? connectorDef?.executeTask;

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

  const executePipeline = async () => {
    let activeStage: TaskStageKey = 'prepare';
    let activeStageStartedAtMs = startedAtMs;

    try {
      const assets = collectDatasetAssets(db, storageDir, ds.id!);
      if (!isTaskStillRunning(db, taskId, controller.signal)) {
        return;
      }

      const prepareFinishedMs = Date.now();
      const prepareFinishedAt = new Date(prepareFinishedMs).toISOString();
      updateTaskStageRecord(db, {
        taskId,
        stageKey: 'prepare',
        status: 'completed',
        detail: `${assets.documents.length} documents, ${assets.tables.length} tables`,
        finishedAt: prepareFinishedAt,
        durationMs: Math.max(0, prepareFinishedMs - activeStageStartedAtMs),
        nextCurrentStage: 'modeling',
      });

      activeStage = 'modeling';
      activeStageStartedAtMs = Date.now();
      const modelingStartedAt = new Date(activeStageStartedAtMs).toISOString();
      updateTaskStageRecord(db, {
        taskId,
        stageKey: 'modeling',
        status: 'running',
        startedAt: modelingStartedAt,
        nextCurrentStage: 'modeling',
      });

      if (!executor) {
        throw new ConnectorNotImplementedError(connectorId, 'executeTask');
      }

      const modelingResult = await executor({
        taskId,
        datasetId: ds.id!,
        datasetName: ds.name ?? ds.id!,
        documents: assets.documents,
        tables: assets.tables,
        platformConfig: plat.config,
        abortSignal: controller.signal,
        onProgress: (detail) => {
          if (!isTaskStillRunning(db, taskId, controller.signal)) {
            return;
          }
          updateTaskStageRecord(db, {
            taskId,
            stageKey: 'modeling',
            status: 'running',
            detail,
          });
        },
      });

      if (!isTaskStillRunning(db, taskId, controller.signal)) {
        return;
      }

      const modelingFinishedMs = Date.now();
      const modelingFinishedAt = new Date(modelingFinishedMs).toISOString();
      updateTaskStageRecord(db, {
        taskId,
        stageKey: 'modeling',
        status: 'completed',
        detail: modelingResult.summary?.trim() ?? '',
        finishedAt: modelingFinishedAt,
        durationMs: Math.max(0, modelingFinishedMs - activeStageStartedAtMs),
        nextCurrentStage: 'report',
      });

      activeStage = 'report';
      activeStageStartedAtMs = Date.now();
      const reportStartedAt = new Date(activeStageStartedAtMs).toISOString();
      updateTaskStageRecord(db, {
        taskId,
        stageKey: 'report',
        status: 'running',
        startedAt: reportStartedAt,
        nextCurrentStage: 'report',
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
        reportStageStartedAtMs: activeStageStartedAtMs,
        reportDetail: createdReport.name ?? createdReport.id!,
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
