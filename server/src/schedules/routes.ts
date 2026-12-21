import type {
  CreateScheduleReq,
  PreviewScheduleReq,
  UpdateScheduleReq,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { ensureDatasetTables } from '../datasets/schema.js';
import { ensurePlatformTable } from '../platforms/platform-store.js';
import { ensureReportTable } from '../reports/schema.js';
import { ensureTaskTables } from '../tasks/schema.js';
import {
  ScheduleConflictError,
  ScheduleNotFoundError,
  ScheduleValidationError,
} from './errors.js';
import {
  MAX_INTERVAL_SECONDS,
  MIN_INTERVAL_SECONDS,
  previewNextRuns,
  validateAndNormalizeScheduleSpec,
} from './schedule-expr.js';
import {
  createScheduleRecord,
  deleteScheduleRecord,
  getSchedule,
  listSchedules,
  listScheduleTriggers,
  updateScheduleRecord,
} from './schedule-store.js';
import { TaskScheduler } from './scheduler.js';
import { ensureScheduleTables } from './schema.js';

declare module 'fastify' {
  interface FastifyInstance {
    scheduler: TaskScheduler;
  }
}

export interface ScheduleRouteOptions {
  scheduler: TaskScheduler;
  clock?: () => Date;
}

const listSchedulesQuerystringSchema = {
  type: 'object',
  properties: {
    limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
    offset: { type: 'integer', minimum: 0, default: 0 },
    enabled: { type: 'boolean' },
    datasetId: { type: 'string', minLength: 1, maxLength: 32 },
    platformId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

const paginationQuerystringSchema = {
  type: 'object',
  properties: {
    limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
    offset: { type: 'integer', minimum: 0, default: 0 },
  },
} as const;

const scheduleIdParamsSchema = {
  type: 'object',
  required: ['scheduleId'],
  properties: {
    scheduleId: { type: 'string', minLength: 1, maxLength: 32 },
  },
} as const;

const createScheduleBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'datasetId', 'platformId', 'scheduleType'],
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
    description: { type: 'string', maxLength: 1024 },
    datasetId: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
    platformId: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
    scheduleType: { type: 'string', enum: ['once', 'interval', 'cron'] },
    scheduledAt: { type: 'string', maxLength: 64 },
    intervalSeconds: {
      type: 'integer',
      minimum: MIN_INTERVAL_SECONDS,
      maximum: MAX_INTERVAL_SECONDS,
    },
    cronExpr: { type: 'string', maxLength: 64 },
    timezone: { type: 'string', maxLength: 64 },
    overlapPolicy: {
      type: 'string',
      enum: ['skip', 'allow', 'cancel_previous'],
    },
    misfirePolicy: { type: 'string', enum: ['skip', 'run_once'] },
    enabled: { type: 'boolean' },
    expiresAt: { type: 'string', maxLength: 64 },
  },
} as const;

const updateScheduleBodySchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
    description: { type: 'string', maxLength: 1024 },
    datasetId: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
    platformId: { type: 'string', minLength: 1, maxLength: 32, pattern: '\\S' },
    scheduleType: { type: 'string', enum: ['once', 'interval', 'cron'] },
    scheduledAt: { type: 'string', maxLength: 64 },
    intervalSeconds: {
      type: 'integer',
      minimum: MIN_INTERVAL_SECONDS,
      maximum: MAX_INTERVAL_SECONDS,
    },
    cronExpr: { type: 'string', maxLength: 64 },
    timezone: { type: 'string', maxLength: 64 },
    overlapPolicy: {
      type: 'string',
      enum: ['skip', 'allow', 'cancel_previous'],
    },
    misfirePolicy: { type: 'string', enum: ['skip', 'run_once'] },
    enabled: { type: 'boolean' },
    expiresAt: { type: 'string', maxLength: 64 },
    clearExpiresAt: { type: 'boolean' },
  },
} as const;

const previewScheduleBodySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['scheduleType'],
  properties: {
    scheduleType: { type: 'string', enum: ['once', 'interval', 'cron'] },
    scheduledAt: { type: 'string', maxLength: 64 },
    intervalSeconds: {
      type: 'integer',
      minimum: MIN_INTERVAL_SECONDS,
      maximum: MAX_INTERVAL_SECONDS,
    },
    cronExpr: { type: 'string', maxLength: 64 },
    timezone: { type: 'string', maxLength: 64 },
    expiresAt: { type: 'string', maxLength: 64 },
    count: { type: 'integer', minimum: 1, maximum: 20, default: 5 },
  },
} as const;

function handleScheduleError(error: unknown, reply: FastifyReply) {
  if (error instanceof ScheduleValidationError) {
    return reply.code(400).send({ message: error.message });
  }
  if (error instanceof ScheduleNotFoundError) {
    return reply.code(404).send({ message: error.message });
  }
  if (error instanceof ScheduleConflictError) {
    return reply.code(409).send({ message: error.message });
  }
  throw error;
}

export async function registerScheduleRoutes(
  app: FastifyInstance,
  options: ScheduleRouteOptions,
): Promise<void> {
  ensureDatasetTables(app.db);
  ensurePlatformTable(app.db);
  ensureReportTable(app.db);
  ensureTaskTables(app.db);
  ensureScheduleTables(app.db);

  const clock = options.clock ?? (() => new Date());
  const { scheduler } = options;

  app.get<{
    Querystring: {
      limit: number;
      offset: number;
      enabled?: boolean;
      datasetId?: string;
      platformId?: string;
    };
  }>(
    '/api/v1/schedules',
    { schema: { querystring: listSchedulesQuerystringSchema } },
    async (request) =>
      listSchedules(app.db, request.query.limit, request.query.offset, {
        enabled: request.query.enabled,
        datasetId: request.query.datasetId,
        platformId: request.query.platformId,
      }),
  );

  app.post<{ Body: CreateScheduleReq }>(
    '/api/v1/schedules',
    { schema: { body: createScheduleBodySchema } },
    async (request, reply) => {
      try {
        const created = createScheduleRecord(app.db, request.body, clock());
        return reply.code(201).send(created);
      } catch (error) {
        return handleScheduleError(error, reply);
      }
    },
  );

  app.post<{ Body: PreviewScheduleReq }>(
    '/api/v1/schedules/preview',
    { schema: { body: previewScheduleBodySchema } },
    async (request, reply) => {
      try {
        const now = clock();
        const spec = validateAndNormalizeScheduleSpec(request.body, {
          now,
          requireFutureOnce: false,
        });
        const nextRunTimes = previewNextRuns(
          spec,
          now,
          request.body.count ?? 5,
        );
        return {
          nextRunTimes,
          timezone: spec.timezone,
        };
      } catch (error) {
        return handleScheduleError(error, reply);
      }
    },
  );

  app.get<{ Params: { scheduleId: string } }>(
    '/api/v1/schedules/:scheduleId',
    { schema: { params: scheduleIdParamsSchema } },
    async (request, reply) => {
      const found = getSchedule(app.db, request.params.scheduleId);
      if (!found) {
        return reply.code(404).send({ message: 'Schedule not found.' });
      }
      return found;
    },
  );

  app.patch<{ Params: { scheduleId: string }; Body: UpdateScheduleReq }>(
    '/api/v1/schedules/:scheduleId',
    {
      schema: {
        params: scheduleIdParamsSchema,
        body: updateScheduleBodySchema,
      },
    },
    async (request, reply) => {
      try {
        return updateScheduleRecord(
          app.db,
          request.params.scheduleId,
          request.body,
          clock(),
        );
      } catch (error) {
        return handleScheduleError(error, reply);
      }
    },
  );

  app.delete<{ Params: { scheduleId: string } }>(
    '/api/v1/schedules/:scheduleId',
    { schema: { params: scheduleIdParamsSchema } },
    async (request, reply) => {
      if (!deleteScheduleRecord(app.db, request.params.scheduleId)) {
        return reply.code(404).send({ message: 'Schedule not found.' });
      }
      return reply.code(204).send();
    },
  );

  app.post<{ Params: { scheduleId: string } }>(
    '/api/v1/schedules/:scheduleId/trigger',
    { schema: { params: scheduleIdParamsSchema } },
    async (request, reply) => {
      try {
        const trigger = scheduler.triggerScheduleNow(request.params.scheduleId);
        return reply.code(201).send(trigger);
      } catch (error) {
        return handleScheduleError(error, reply);
      }
    },
  );

  app.get<{
    Params: { scheduleId: string };
    Querystring: { limit: number; offset: number };
  }>(
    '/api/v1/schedules/:scheduleId/triggers',
    {
      schema: {
        params: scheduleIdParamsSchema,
        querystring: paginationQuerystringSchema,
      },
    },
    async (request, reply) => {
      try {
        return listScheduleTriggers(
          app.db,
          request.params.scheduleId,
          request.query.limit,
          request.query.offset,
        );
      } catch (error) {
        return handleScheduleError(error, reply);
      }
    },
  );
}
