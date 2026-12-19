import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ConnectorId,
  type Dataset,
  type Platform,
  type Report,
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

describe('Tasks API', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await buildApp({ dbPath: ':memory:' });
  });

  afterEach(async () => {
    await app.close();
  });

  async function seedDatasetAndPlatform(options?: {
    withConnector?: boolean;
    targetApp?: FastifyInstance;
  }): Promise<{ dataset: Dataset; platform: Platform }> {
    const instance = options?.targetApp ?? app;
    const dsRes = await instance.inject({
      method: 'POST',
      url: '/api/v1/datasets',
      payload: { name: 'Sales Core', description: 'Orders schema' },
    });
    assert.equal(dsRes.statusCode, 201);
    const dataset = dsRes.json<Dataset>();

    const platPayload =
      options?.withConnector === false
        ? { name: 'Manual Platform', description: 'No connector' }
        : {
            name: 'DataArts Prod',
            description: 'Production workspace',
            connectorId: ConnectorId.dataarts,
            dataArtsConfig: {
              endpoint: 'https://dataarts.example.com',
              projectId: 'proj-1',
              workspaceId: 'ws-1',
            },
          };

    const platRes = await instance.inject({
      method: 'POST',
      url: '/api/v1/platforms',
      payload: platPayload,
    });
    assert.equal(platRes.statusCode, 201);
    const platform = platRes.json<Platform>();

    return { dataset, platform };
  }

  it('supports creating, listing, updating, and deleting tasks without requiring QA pairs', async () => {
    const emptyRes = await app.inject({ method: 'GET', url: '/api/v1/tasks' });
    assert.equal(emptyRes.statusCode, 200);
    assert.deepEqual(emptyRes.json<TaskPage>(), {
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    const { dataset, platform } = await seedDatasetAndPlatform();

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      payload: {
        name: '  Sales · DataArts  ',
        description: 'End-to-end modeling check',
        datasetId: dataset.id,
        platformId: platform.id,
      },
    });
    assert.equal(createRes.statusCode, 201);
    const created = createRes.json<Task>();
    assert.ok(created.id?.startsWith('tsk_'));
    assert.equal(created.name, 'Sales · DataArts');
    assert.equal(created.status, 'pending');
    assert.equal(created.currentStage, 'prepare');
    assert.equal(created.stages?.length, 3);
    assert.deepEqual(
      created.stages?.map((s) => s.key),
      ['prepare', 'modeling', 'evaluate'],
    );
    assert.equal(created.connectorId, ConnectorId.dataarts);

    const updateRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/tasks/${created.id}`,
      payload: {
        name: 'Sales · DataArts v2',
        description: 'Updated description',
      },
    });
    assert.equal(updateRes.statusCode, 200);
    const updated = updateRes.json<Task>();
    assert.equal(updated.name, 'Sales · DataArts v2');
    assert.equal(updated.description, 'Updated description');

    const listRes = await app.inject({ method: 'GET', url: '/api/v1/tasks' });
    assert.equal(listRes.statusCode, 200);
    const page = listRes.json<TaskPage>();
    assert.equal(page.total, 1);
    assert.equal(page.items?.[0]?.id, created.id);

    const delRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/tasks/${created.id}`,
    });
    assert.equal(delRes.statusCode, 204);

    const missingRes = await app.inject({
      method: 'GET',
      url: `/api/v1/tasks/${created.id}`,
    });
    assert.equal(missingRes.statusCode, 404);
  });

  it('rejects starting a task when the platform has no connector bound', async () => {
    const { dataset, platform } = await seedDatasetAndPlatform({
      withConnector: false,
    });

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      payload: {
        name: 'Unbound Platform Task',
        datasetId: dataset.id,
        platformId: platform.id,
      },
    });
    const created = createRes.json<Task>();

    const startRes = await app.inject({
      method: 'POST',
      url: `/api/v1/tasks/${created.id}/start`,
    });
    assert.equal(startRes.statusCode, 400);
  });

  it('fails cleanly at prepare when the bound connector does not implement buildOntology yet', async () => {
    const { dataset, platform } = await seedDatasetAndPlatform();

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      payload: {
        name: 'Default Connector Task',
        datasetId: dataset.id,
        platformId: platform.id,
        autoStart: true,
      },
    });
    assert.equal(createRes.statusCode, 201);
    const created = createRes.json<Task>();

    const finished = await waitForTaskStatus(
      app,
      created.id!,
      (t) => t.status === 'failed',
    );
    assert.equal(finished.status, 'failed');
    assert.equal(finished.currentStage, 'prepare');
    assert.match(finished.errorMessage ?? '', /not implemented/i);
    assert.equal(finished.stages?.[0]?.status, 'failed');
    assert.equal(finished.stages?.[1]?.status, 'pending');
    assert.equal(finished.stages?.[2]?.status, 'pending');
  });

  it('completes prepareData -> buildOntology -> evaluate and writes a linked report', async () => {
    await app.close();
    const steps: string[] = [];

    app = await buildApp({
      dbPath: ':memory:',
      connectorLifecycles: {
        [ConnectorId.dataarts]: {
          prepareData: async (ctx) => {
            steps.push('prepare');
            ctx.reportProgress('Syncing metadata');
          },
          buildOntology: async (ctx) => {
            steps.push('modeling');
            ctx.reportProgress('Building ontology');
            return { entities: 8 };
          },
        },
      },
    });

    const { dataset, platform } = await seedDatasetAndPlatform();
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      payload: {
        name: 'E2E Happy Path',
        datasetId: dataset.id,
        platformId: platform.id,
        autoStart: true,
      },
    });
    assert.equal(createRes.statusCode, 201);
    const created = createRes.json<Task>();

    const completed = await waitForTaskStatus(
      app,
      created.id!,
      (t) => t.status === 'completed',
    );
    assert.deepEqual(steps, ['prepare', 'modeling']);
    assert.equal(completed.status, 'completed');
    assert.ok(completed.reportId?.startsWith('rpt_'));
    assert.equal(completed.stages?.[0]?.status, 'completed');
    assert.equal(completed.stages?.[1]?.status, 'completed');
    assert.equal(completed.stages?.[2]?.status, 'completed');

    const reportRes = await app.inject({
      method: 'GET',
      url: `/api/v1/reports/${completed.reportId}`,
    });
    assert.equal(reportRes.statusCode, 200);
    const report = reportRes.json<Report>();
    assert.equal(report.name, 'E2E Happy Path');
    assert.equal(report.datasetId, dataset.id);
    assert.equal(report.platformId, platform.id);

    const conflictUpdateRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/tasks/${created.id}`,
      payload: { datasetId: 'ds_other' },
    });
    assert.equal(conflictUpdateRes.statusCode, 409);
  });

  it('cancels an active task and resets it back to pending', async () => {
    await app.close();
    let aborted = false;
    app = await buildApp({
      dbPath: ':memory:',
      connectorLifecycles: {
        [ConnectorId.dataarts]: {
          buildOntology: async (ctx) =>
            new Promise((_resolve, reject) => {
              ctx.signal.addEventListener('abort', () => {
                aborted = true;
                reject(new Error('Aborted'));
              });
            }),
        },
      },
    });

    const { dataset, platform } = await seedDatasetAndPlatform();
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      payload: {
        name: 'Cancelable Task',
        datasetId: dataset.id,
        platformId: platform.id,
        autoStart: true,
      },
    });
    const created = createRes.json<Task>();

    await waitForTaskStatus(
      app,
      created.id!,
      (t) => t.status === 'running' && t.currentStage === 'modeling',
    );

    const cancelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/tasks/${created.id}/cancel`,
    });
    assert.equal(cancelRes.statusCode, 200);
    const cancelled = cancelRes.json<Task>();
    assert.equal(cancelled.status, 'pending');
    assert.equal(aborted, true);
  });
});
