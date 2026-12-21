import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  ConnectorId,
  type Dataset,
  type Platform,
  type Schedule,
  type SchedulePage,
  type SchedulePreview,
  type ScheduleTrigger,
  type ScheduleTriggerPage,
  type Task,
  type TaskPage,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';

async function waitForTaskStatus(
  app: FastifyInstance,
  taskId: string,
  predicate: (task: Task) => boolean,
  timeoutMs = 2000,
): Promise<Task> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await app.inject({
      method: 'GET',
      url: `/api/v1/tasks/${taskId}`,
    });
    const current = res.json<Task>();
    if (predicate(current)) {
      return current;
    }
    await new Promise((resolve) => setTimeout(resolve, 15));
  }
  const finalRes = await app.inject({
    method: 'GET',
    url: `/api/v1/tasks/${taskId}`,
  });
  return finalRes.json<Task>();
}

async function seedDatasetAndPlatform(
  app: FastifyInstance,
  options?: { withConnector?: boolean },
): Promise<{ dataset: Dataset; platform: Platform }> {
  const dsRes = await app.inject({
    method: 'POST',
    url: '/api/v1/datasets',
    payload: { name: 'Orders Core', description: 'Benchmark dataset' },
  });
  assert.equal(dsRes.statusCode, 201);
  const dataset = dsRes.json<Dataset>();

  const platRes = await app.inject({
    method: 'POST',
    url: '/api/v1/platforms',
    payload:
      options?.withConnector === false
        ? { name: 'Unbound Platform' }
        : {
            name: 'DataArts Prod',
            connectorId: ConnectorId.dataarts,
            dataArtsConfig: {
              endpoint: 'https://dataarts.example.com',
              projectId: 'proj-1',
              workspaceId: 'ws-1',
            },
          },
  });
  assert.equal(platRes.statusCode, 201);
  const platform = platRes.json<Platform>();

  return { dataset, platform };
}

describe('Schedules API and TaskScheduler', () => {
  let app: FastifyInstance | null = null;

  afterEach(async () => {
    if (app) {
      await app.close();
      app = null;
    }
  });

  it('supports schedule CRUD, defaults, validation, and preview', async () => {
    let currentTime = new Date('2026-12-21T00:00:00.000Z');
    app = await buildApp({
      dbPath: ':memory:',
      clock: () => currentTime,
    });

    const { dataset, platform } = await seedDatasetAndPlatform(app);

    const previewRes = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules/preview',
      payload: {
        scheduleType: 'cron',
        cronExpr: '0 2 * * *',
        timezone: 'Asia/Shanghai',
        count: 3,
      },
    });
    assert.equal(previewRes.statusCode, 200);
    const preview = previewRes.json<SchedulePreview>();
    assert.equal(preview.timezone, 'Asia/Shanghai');
    assert.deepEqual(preview.nextRunTimes, [
      '2026-12-21T18:00:00.000Z',
      '2026-12-22T18:00:00.000Z',
      '2026-12-23T18:00:00.000Z',
    ]);

    const invalidCronRes = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules',
      payload: {
        name: 'Bad Cron',
        datasetId: dataset.id,
        platformId: platform.id,
        scheduleType: 'cron',
        cronExpr: '* * *',
      },
    });
    assert.equal(invalidCronRes.statusCode, 400);

    const invalidTzRes = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules',
      payload: {
        name: 'Bad TZ',
        datasetId: dataset.id,
        platformId: platform.id,
        scheduleType: 'cron',
        cronExpr: '0 2 * * *',
        timezone: 'Not/A_Timezone',
      },
    });
    assert.equal(invalidTzRes.statusCode, 400);

    const pastOnceRes = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules',
      payload: {
        name: 'Past Once',
        datasetId: dataset.id,
        platformId: platform.id,
        scheduleType: 'once',
        scheduledAt: '2026-12-20T00:00:00.000Z',
      },
    });
    assert.equal(pastOnceRes.statusCode, 400);

    // Omitting overlapPolicy, misfirePolicy, enabled should apply safe defaults.
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules',
      payload: {
        name: '  Nightly Regression  ',
        description: 'Daily 02:00 CST run',
        datasetId: dataset.id,
        platformId: platform.id,
        scheduleType: 'cron',
        cronExpr: '0 2 * * *',
        timezone: 'Asia/Shanghai',
      },
    });
    assert.equal(createRes.statusCode, 201);
    const created = createRes.json<Schedule>();
    assert.ok(created.id?.startsWith('sch_'));
    assert.equal(created.name, 'Nightly Regression');
    assert.equal(created.enabled, true);
    assert.equal(created.overlapPolicy, 'skip');
    assert.equal(created.misfirePolicy, 'skip');
    assert.equal(created.nextRunAt, '2026-12-21T18:00:00.000Z');
    assert.equal(created.runCount, 0);

    // Pause clears nextRunAt; resume recalculates it from current clock.
    const disableRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/schedules/${created.id}`,
      payload: { enabled: false },
    });
    assert.equal(disableRes.statusCode, 200);
    const disabled = disableRes.json<Schedule>();
    assert.equal(disabled.enabled, false);
    assert.equal(disabled.nextRunAt, undefined);

    currentTime = new Date('2026-12-21T19:00:00.000Z');
    const enableRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/schedules/${created.id}`,
      payload: { enabled: true },
    });
    assert.equal(enableRes.statusCode, 200);
    const reenabled = enableRes.json<Schedule>();
    assert.equal(reenabled.enabled, true);
    assert.equal(reenabled.nextRunAt, '2026-12-22T18:00:00.000Z');

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/schedules?enabled=true',
    });
    assert.equal(listRes.statusCode, 200);
    const page = listRes.json<SchedulePage>();
    assert.equal(page.total, 1);
    assert.equal(page.items?.[0]?.id, created.id);
  });

  it('spawns and executes a task on tick, creates a report, and stays idempotent', async () => {
    let currentTime = new Date('2026-12-21T00:00:00.000Z');
    app = await buildApp({
      dbPath: ':memory:',
      clock: () => currentTime,
      connectorLifecycles: {
        [ConnectorId.dataarts]: {
          prepareData: async () => {},
          buildOntology: async () => ({ entities: 4 }),
        },
      },
    });

    const { dataset, platform } = await seedDatasetAndPlatform(app);
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules',
      payload: {
        name: 'Hourly Check',
        datasetId: dataset.id,
        platformId: platform.id,
        scheduleType: 'interval',
        intervalSeconds: 3600,
      },
    });
    assert.equal(createRes.statusCode, 201);
    const created = createRes.json<Schedule>();
    assert.equal(created.nextRunAt, '2026-12-21T01:00:00.000Z');

    // Before due time: nothing runs.
    currentTime = new Date('2026-12-21T00:59:59.000Z');
    const earlyTick = await app.scheduler.tick();
    assert.equal(earlyTick.dueCount, 0);

    // At due time: spawns task #1 and advances nextRunAt.
    currentTime = new Date('2026-12-21T01:00:05.000Z');
    const dueTick = await app.scheduler.tick();
    assert.equal(dueTick.dueCount, 1);
    assert.equal(dueTick.triggeredCount, 1);

    // Immediate second tick does not re-trigger.
    const duplicateTick = await app.scheduler.tick();
    assert.equal(duplicateTick.dueCount, 0);

    const scheduleRes = await app.inject({
      method: 'GET',
      url: `/api/v1/schedules/${created.id}`,
    });
    const updatedSchedule = scheduleRes.json<Schedule>();
    assert.equal(updatedSchedule.runCount, 1);
    assert.equal(updatedSchedule.lastTriggerOutcome, 'triggered');
    assert.equal(updatedSchedule.nextRunAt, '2026-12-21T02:00:05.000Z');
    assert.ok(updatedSchedule.lastTaskId?.startsWith('tsk_'));

    const finishedTask = await waitForTaskStatus(
      app,
      updatedSchedule.lastTaskId!,
      (t) => t.status === 'completed',
    );
    assert.equal(finishedTask.name, 'Hourly Check #1');
    assert.equal(finishedTask.triggerType, 'schedule');
    assert.equal(finishedTask.scheduleId, created.id);
    assert.equal(finishedTask.scheduleName, 'Hourly Check');
    assert.ok(finishedTask.reportId?.startsWith('rpt_'));

    // Filter tasks by scheduleId and triggerType.
    const filteredTasksRes = await app.inject({
      method: 'GET',
      url: `/api/v1/tasks?scheduleId=${created.id}&triggerType=schedule`,
    });
    assert.equal(filteredTasksRes.statusCode, 200);
    const taskPage = filteredTasksRes.json<TaskPage>();
    assert.equal(taskPage.total, 1);
    assert.equal(taskPage.items?.[0]?.id, finishedTask.id);

    // Trigger log includes joined task status and report ID.
    const triggersRes = await app.inject({
      method: 'GET',
      url: `/api/v1/schedules/${created.id}/triggers`,
    });
    assert.equal(triggersRes.statusCode, 200);
    const triggerPage = triggersRes.json<ScheduleTriggerPage>();
    assert.equal(triggerPage.total, 1);
    assert.equal(triggerPage.items?.[0]?.outcome, 'triggered');
    assert.equal(triggerPage.items?.[0]?.taskStatus, 'completed');
    assert.equal(triggerPage.items?.[0]?.taskReportId, finishedTask.reportId);

    // Deleting schedule keeps spawned tasks intact.
    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/schedules/${created.id}`,
    });
    assert.equal(delRes.statusCode, 204);

    const taskAfterDelRes = await app.inject({
      method: 'GET',
      url: `/api/v1/tasks/${finishedTask.id}`,
    });
    assert.equal(taskAfterDelRes.statusCode, 200);
  });

  it('auto-disables a one-time schedule after triggering once', async () => {
    let currentTime = new Date('2026-12-21T10:00:00.000Z');
    app = await buildApp({
      dbPath: ':memory:',
      clock: () => currentTime,
      connectorLifecycles: {
        [ConnectorId.dataarts]: {
          buildOntology: async () => ({ entities: 1 }),
        },
      },
    });

    const { dataset, platform } = await seedDatasetAndPlatform(app);
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/schedules',
      payload: {
        name: 'Tonight Run',
        datasetId: dataset.id,
        platformId: platform.id,
        scheduleType: 'once',
        scheduledAt: '2026-12-21T15:00:00.000Z',
      },
    });
    assert.equal(createRes.statusCode, 201);
    const created = createRes.json<Schedule>();

    currentTime = new Date('2026-12-21T15:00:10.000Z');
    const summary = await app.scheduler.tick();
    assert.equal(summary.triggeredCount, 1);

    const afterRes = await app.inject({
      method: 'GET',
      url: `/api/v1/schedules/${created.id}`,
    });
    const after = afterRes.json<Schedule>();
    assert.equal(after.enabled, false);
    assert.equal(after.nextRunAt, undefined);
    assert.equal(after.runCount, 1);
  });

  it('enforces overlap policies (skip and cancel_previous) and manual trigger conflict', async () => {
    let currentTime = new Date('2026-12-21T00:00:00.000Z');
    let abortedCount = 0;

    app = await buildApp({
      dbPath: ':memory:',
      clock: () => currentTime,
      connectorLifecycles: {
        [ConnectorId.dataarts]: {
          buildOntology: async (ctx) =>
            new Promise((_resolve, reject) => {
              ctx.signal.addEventListener('abort', () => {
                abortedCount += 1;
                reject(new Error('Aborted'));
              });
            }),
        },
      },
    });

    const { dataset, platform } = await seedDatasetAndPlatform(app);

    // 1. Default overlapPolicy='skip'
    const skipSched = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/schedules',
        payload: {
          name: 'Overlap Skip',
          datasetId: dataset.id,
          platformId: platform.id,
          scheduleType: 'interval',
          intervalSeconds: 300,
        },
      })
    ).json<Schedule>();

    currentTime = new Date('2026-12-21T00:05:05.000Z');
    assert.equal((await app.scheduler.tick()).triggeredCount, 1);

    const firstTaskId = (
      await app.inject({ method: 'GET', url: `/api/v1/schedules/${skipSched.id}` })
    ).json<Schedule>().lastTaskId!;
    await waitForTaskStatus(app, firstTaskId, (t) => t.status === 'running');

    // Manual trigger while running returns 409 Conflict for overlapPolicy='skip'.
    const manualConflict = await app.inject({
      method: 'POST',
      url: `/api/v1/schedules/${skipSched.id}/trigger`,
    });
    assert.equal(manualConflict.statusCode, 409);

    // Next scheduled tick skips due to overlap.
    currentTime = new Date('2026-12-21T00:10:10.000Z');
    const overlapTick = await app.scheduler.tick();
    assert.equal(overlapTick.skippedCount, 1);
    assert.equal(overlapTick.triggeredCount, 0);

    const triggers = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/schedules/${skipSched.id}/triggers`,
      })
    ).json<ScheduleTriggerPage>();
    assert.equal(triggers.items?.[0]?.outcome, 'skipped_overlap');

    // 2. Switch to cancel_previous -> cancels previous task and spawns new one.
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/schedules/${skipSched.id}`,
      payload: { overlapPolicy: 'cancel_previous' },
    });

    const manualTriggerRes = await app.inject({
      method: 'POST',
      url: `/api/v1/schedules/${skipSched.id}/trigger`,
    });
    assert.equal(manualTriggerRes.statusCode, 201);
    const manualTrigger = manualTriggerRes.json<ScheduleTrigger>();
    assert.equal(manualTrigger.triggerSource, 'manual');
    assert.equal(manualTrigger.outcome, 'triggered');
    assert.notEqual(manualTrigger.taskId, firstTaskId);
    assert.equal(abortedCount, 1);
  });

  it('handles misfire policies (skip default vs run_once) and missing targets gracefully', async () => {
    let currentTime = new Date('2026-12-21T00:00:00.000Z');
    app = await buildApp({
      dbPath: ':memory:',
      clock: () => currentTime,
      connectorLifecycles: {
        [ConnectorId.dataarts]: {
          buildOntology: async () => ({ entities: 2 }),
        },
      },
    });

    const { dataset, platform } = await seedDatasetAndPlatform(app);

    const skipMisfire = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/schedules',
        payload: {
          name: 'Misfire Skip',
          datasetId: dataset.id,
          platformId: platform.id,
          scheduleType: 'cron',
          cronExpr: '0 * * * *',
          timezone: 'UTC',
        },
      })
    ).json<Schedule>();

    const runOnceMisfire = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/schedules',
        payload: {
          name: 'Misfire Catchup',
          datasetId: dataset.id,
          platformId: platform.id,
          scheduleType: 'cron',
          cronExpr: '0 * * * *',
          timezone: 'UTC',
          misfirePolicy: 'run_once',
        },
      })
    ).json<Schedule>();

    // Simulate 3 hours of downtime (missed 01:00, 02:00, 03:00).
    currentTime = new Date('2026-12-21T03:30:00.000Z');
    const summary = await app.scheduler.tick();
    assert.equal(summary.dueCount, 2);
    assert.equal(summary.skippedCount, 1);
    assert.equal(summary.triggeredCount, 1);

    const afterSkip = (
      await app.inject({ method: 'GET', url: `/api/v1/schedules/${skipMisfire.id}` })
    ).json<Schedule>();
    assert.equal(afterSkip.lastTriggerOutcome, 'skipped_misfire');
    assert.equal(afterSkip.runCount, 0);
    assert.equal(afterSkip.nextRunAt, '2026-12-21T04:00:00.000Z');

    const afterRunOnce = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/schedules/${runOnceMisfire.id}`,
      })
    ).json<Schedule>();
    assert.equal(afterRunOnce.lastTriggerOutcome, 'triggered');
    assert.equal(afterRunOnce.runCount, 1);
    assert.equal(afterRunOnce.nextRunAt, '2026-12-21T04:00:00.000Z');

    // Wait for catchup task to complete, then delete the dataset and verify next tick records failure cleanly.
    await waitForTaskStatus(
      app,
      afterRunOnce.lastTaskId!,
      (t) => t.status === 'completed',
    );
    await app.inject({
      method: 'DELETE',
      url: `/api/v1/datasets/${dataset.id}`,
    });

    currentTime = new Date('2026-12-21T04:00:05.000Z');
    const failedSummary = await app.scheduler.tick();
    assert.equal(failedSummary.failedCount, 2);

    const failedSched = (
      await app.inject({ method: 'GET', url: `/api/v1/schedules/${skipMisfire.id}` })
    ).json<Schedule>();
    assert.equal(failedSched.lastTriggerOutcome, 'failed');
    assert.match(failedSched.lastError ?? '', /not found/i);
  });
});
