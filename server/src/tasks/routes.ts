import type {
  CreateTaskReq,
  TaskTriggerType,
  UpdateTaskReq,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance, FastifyReply } from 'fastify';
import type { DataSourceInspector } from '../data-sources/data-source-inspector.js';
import { ensureDatasetTables } from '../datasets/schema.js';
import { ensurePlatformTable } from '../platforms/platform-store.js';
import { ensureReportTable } from '../reports/schema.js';
import {
  TaskConflictError,
  TaskNotFoundError,
  TaskValidationError,
} from './errors.js';
import {
  abortAllDatabaseTasks,
  cancelTaskExecution,
  deleteTaskAndAbort,
  startTaskExecution,
  type ConnectorLifecycleOverrides,
} from './executor.js';
import { ensureTaskTables } from './schema.js';
import {
  createTaskRecord,
  getTask,
  listTasks,
  recoverStaleTasks,
  updateTaskRecord,
} from './task-store.js';

export interface TaskRouteOptions {
  connectorLifecycles?: ConnectorLifecycleOverrides;
  dataSourceInspector?: DataSourceInspector;
}

const listTasksQuerystringSchema = {
  type: 'object',
  properties: {
    limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
    offset: { type: 'integer', minimum: 0, default: 0 },
    scheduleId: { type: 'string', minLength: 1, maxLength: 32 },
    triggerType: { type: 'string', enum: ['manual', 'schedule'] },
  },
} as const;

const taskIdParamsSchema = {
  type: 'object',
  required: ['taskId'],
  properties: {
    taskId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

const createTaskBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'datasetId', 'platformId'],
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
    description: { type: 'string', maxLength: 1024 },
    datasetId: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
    platformId: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
    autoStart: { type: 'boolean' },
  },
} as const;

const updateTaskBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
    description: { type: 'string', maxLength: 1024 },
    datasetId: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
    platformId: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
  },
} as const;

function handleTaskError(error: unknown, reply: FastifyReply) {
  if (error instanceof TaskValidationError) {
    return reply.code(400).send({ message: error.message });
  }
  if (error instanceof TaskNotFoundError) {
    return reply.code(404).send({ message: error.message });
  }
  if (error instanceof TaskConflictError) {
    return reply.code(409).send({ message: error.message });
  }
  throw error;
}

export async function registerTaskRoutes(
  app: FastifyInstance,
  options: TaskRouteOptions = {},
): Promise<void> {
  ensureDatasetTables(app.db);
  ensurePlatformTable(app.db);
  ensureReportTable(app.db);
  ensureTaskTables(app.db);
  recoverStaleTasks(app.db);

  app.addHook('onClose', async () => {
    abortAllDatabaseTasks(app.db);
  });

  app.get<{
    Querystring: {
      limit: number;
      offset: number;
      scheduleId?: string;
      triggerType?: TaskTriggerType;
    };
  }>(
    '/api/v1/tasks',
    { schema: { querystring: listTasksQuerystringSchema } },
    async (request) =>
      listTasks(app.db, request.query.limit, request.query.offset, {
        scheduleId: request.query.scheduleId,
        triggerType: request.query.triggerType,
      }),
  );

  app.post<{ Body: CreateTaskReq }>(
    '/api/v1/tasks',
    { schema: { body: createTaskBodySchema } },
    async (request, reply) => {
      try {
        const created = createTaskRecord(app.db, request.body);
        if (request.body.autoStart && created.id && created.connectorId) {
          const started = startTaskExecution(
            app.db,
            created.id,
            options.connectorLifecycles,
            {
              storageDir: app.storageDir,
              dataSourceInspector: options.dataSourceInspector,
            },
          );
          return reply.code(201).send(started);
        }
        return reply.code(201).send(created);
      } catch (error) {
        return handleTaskError(error, reply);
      }
    },
  );

  app.get<{ Params: { taskId: string } }>(
    '/api/v1/tasks/:taskId',
    { schema: { params: taskIdParamsSchema } },
    async (request, reply) => {
      const found = getTask(app.db, request.params.taskId);
      if (!found) {
        return reply.code(404).send({ message: 'Task not found.' });
      }
      return found;
    },
  );

  app.patch<{ Params: { taskId: string }; Body: UpdateTaskReq }>(
    '/api/v1/tasks/:taskId',
    { schema: { params: taskIdParamsSchema, body: updateTaskBodySchema } },
    async (request, reply) => {
      try {
        return updateTaskRecord(app.db, request.params.taskId, request.body);
      } catch (error) {
        return handleTaskError(error, reply);
      }
    },
  );

  app.delete<{ Params: { taskId: string } }>(
    '/api/v1/tasks/:taskId',
    { schema: { params: taskIdParamsSchema } },
    async (request, reply) => {
      if (!deleteTaskAndAbort(app.db, request.params.taskId)) {
        return reply.code(404).send({ message: 'Task not found.' });
      }
      return reply.code(204).send();
    },
  );

  app.post<{ Params: { taskId: string } }>(
    '/api/v1/tasks/:taskId/start',
    { schema: { params: taskIdParamsSchema } },
    async (request, reply) => {
      try {
        return startTaskExecution(
          app.db,
          request.params.taskId,
          options.connectorLifecycles,
          {
            storageDir: app.storageDir,
            dataSourceInspector: options.dataSourceInspector,
          },
        );
      } catch (error) {
        return handleTaskError(error, reply);
      }
    },
  );

  app.post<{ Params: { taskId: string } }>(
    '/api/v1/tasks/:taskId/cancel',
    { schema: { params: taskIdParamsSchema } },
    async (request, reply) => {
      try {
        return cancelTaskExecution(app.db, request.params.taskId);
      } catch (error) {
        return handleTaskError(error, reply);
      }
    },
  );
}
