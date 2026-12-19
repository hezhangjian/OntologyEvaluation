import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ConnectorId,
  type Report,
  type ReportPage,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';

describe('Reports API', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await buildApp({ dbPath: ':memory:' });
  });

  afterEach(async () => {
    await app.close();
  });

  it('supports creating, listing with pagination, fetching, and deleting reports', async () => {
    const emptyRes = await app.inject({
      method: 'GET',
      url: '/api/v1/reports',
    });
    assert.equal(emptyRes.statusCode, 200);
    assert.deepEqual(emptyRes.json<ReportPage>(), {
      items: [],
      total: 0,
      limit: 50,
      offset: 0,
    });

    const firstRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      payload: {
        name: '  Supply Chain · DataArts Prod  ',
        evaluationName: 'Supply Chain Cross-Platform Benchmark',
        platformId: 'plat_dataarts',
        platformName: 'DataArts Prod',
        connectorId: ConnectorId.dataarts,
        datasetId: 'ds_supply_chain',
        datasetName: 'Supply Chain Core',
      },
    });
    assert.equal(firstRes.statusCode, 201);
    const first = firstRes.json<Report>();
    assert.ok(first.id?.startsWith('rpt_'));
    assert.equal(first.name, 'Supply Chain · DataArts Prod');
    assert.equal(first.evaluationName, 'Supply Chain Cross-Platform Benchmark');
    assert.equal(first.platformId, 'plat_dataarts');
    assert.equal(first.platformName, 'DataArts Prod');
    assert.equal(first.connectorId, ConnectorId.dataarts);
    assert.equal(first.datasetId, 'ds_supply_chain');
    assert.equal(first.datasetName, 'Supply Chain Core');
    assert.ok(first.createdAt);

    const secondRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      payload: {
        name: 'Finance · Unbound Platform',
        platformId: 'plat_custom',
        platformName: 'Custom Platform',
        datasetId: 'ds_finance',
        datasetName: 'Finance Metrics',
      },
    });
    assert.equal(secondRes.statusCode, 201);
    const second = secondRes.json<Report>();
    assert.equal(second.evaluationName, '');
    assert.equal(second.connectorId, undefined);

    const pagedRes = await app.inject({
      method: 'GET',
      url: '/api/v1/reports?limit=1&offset=0',
    });
    assert.equal(pagedRes.statusCode, 200);
    const page = pagedRes.json<ReportPage>();
    assert.equal(page.total, 2);
    assert.equal(page.limit, 1);
    assert.equal(page.offset, 0);
    assert.equal(page.items?.length, 1);

    const getRes = await app.inject({
      method: 'GET',
      url: `/api/v1/reports/${first.id}`,
    });
    assert.equal(getRes.statusCode, 200);
    assert.equal(getRes.json<Report>().id, first.id);

    const deleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/reports/${first.id}`,
    });
    assert.equal(deleteRes.statusCode, 204);

    const missingGetRes = await app.inject({
      method: 'GET',
      url: `/api/v1/reports/${first.id}`,
    });
    assert.equal(missingGetRes.statusCode, 404);

    const missingDeleteRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/reports/${first.id}`,
    });
    assert.equal(missingDeleteRes.statusCode, 404);
  });

  it('rejects invalid create payloads with HTTP 400', async () => {
    const missingFieldsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      payload: { name: 'Incomplete Report' },
    });
    assert.equal(missingFieldsRes.statusCode, 400);

    const blankNameRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      payload: {
        name: '   ',
        platformId: 'plat_1',
        platformName: 'Platform 1',
        datasetId: 'ds_1',
        datasetName: 'Dataset 1',
      },
    });
    assert.equal(blankNameRes.statusCode, 400);

    const invalidConnectorRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      payload: {
        name: 'Bad Connector',
        platformId: 'plat_1',
        platformName: 'Platform 1',
        connectorId: 'unknown',
        datasetId: 'ds_1',
        datasetName: 'Dataset 1',
      },
    });
    assert.equal(invalidConnectorRes.statusCode, 400);
  });
});
