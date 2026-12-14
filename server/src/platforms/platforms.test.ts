import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type {
  ConnectorPage,
  Platform,
  PlatformConnectionResult,
  PlatformPage,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { executeConnectorBinding } from '../connectors/registry.js';
import type { ConnectorExecutionResult } from '../connectors/sdk.js';

describe('Connectors SDK, reference mock adapters, and Platform bindings', () => {
  let app: FastifyInstance;
  let baseOrigin = '';

  beforeEach(async () => {
    app = await buildApp({ dbPath: ':memory:' });
    const addr = await app.listen({ port: 0, host: '127.0.0.1' });
    baseOrigin = addr;
  });

  afterEach(async () => {
    await app.close();
  });

  it('lists all 4 built-in connectors with supportsAutomatedRun metadata', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/connectors',
    });
    assert.equal(res.statusCode, 200);
    const page = res.json<ConnectorPage>();
    assert.equal(page.total, 4);
    assert.deepEqual(
      page.items?.map((c) => c.id),
      ['autoontology', 'dataarts', 'semantica', 'http'],
    );
    assert.ok(page.items?.every((c) => c.supportsAutomatedRun === true));
  });

  it('validates typed connector bindings, custom headers, SSRF guards, search, cloning, and probing', async () => {
    // Unbound manual platform
    const manualRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms',
      payload: {
        name: 'Manual External Platform',
        description: 'Results uploaded via UI or MCP',
      },
    });
    assert.equal(manualRes.statusCode, 201);
    const manual = manualRes.json<Platform>();
    assert.equal(manual.connectorId, undefined);

    const manualTestRes = await app.inject({
      method: 'POST',
      url: `/api/v1/platforms/${manual.id}/connection-tests`,
    });
    assert.equal(manualTestRes.statusCode, 200);
    assert.equal(manualTestRes.json<PlatformConnectionResult>().ok, true);

    // Block SSRF metadata URL and forbidden headers
    const ssrfRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms',
      payload: {
        name: 'Blocked SSRF',
        connectorId: 'http',
        httpConfig: {
          baseUrl: 'http://169.254.169.254/latest',
        },
      },
    });
    assert.equal(ssrfRes.statusCode, 400);

    const badHeaderRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms',
      payload: {
        name: 'Forbidden Header',
        connectorId: 'http',
        httpConfig: {
          baseUrl: `${baseOrigin}/mock/http-sync`,
          customHeaders: { Authorization: 'override' },
        },
      },
    });
    assert.equal(badHeaderRes.statusCode, 400);

    // Create HTTP staged platform bound to live reference mock server
    const httpRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms',
      payload: {
        name: 'Staged HTTP Adapter',
        connectorId: 'http',
        httpConfig: {
          protocol: 'staged',
          baseUrl: `${baseOrigin}/mock/http-staged`,
          apiKey: 'secret-token-1234',
          timeoutSeconds: 45,
          maxRetries: 2,
          customHeaders: { 'X-Tenant-Id': 'tenant-alpha' },
        },
      },
    });
    assert.equal(httpRes.statusCode, 201);
    const httpPlat = httpRes.json<Platform>();
    assert.equal(httpPlat.connectorId, 'http');
    assert.equal(httpPlat.httpConfig?.protocol, 'staged');
    assert.equal(httpPlat.httpConfig?.apiKeyConfigured, true);
    assert.equal(httpPlat.httpConfig?.apiKeyMasked, 'secr****1234');
    assert.deepEqual(httpPlat.httpConfig?.customHeaders, {
      'X-Tenant-Id': 'tenant-alpha',
    });

    // Test saved connection and unsaved probe
    const liveTestRes = await app.inject({
      method: 'POST',
      url: `/api/v1/platforms/${httpPlat.id}/connection-tests`,
    });
    assert.equal(liveTestRes.statusCode, 200);
    assert.equal(liveTestRes.json<PlatformConnectionResult>().ok, true);

    const probeRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms/connection-probes',
      payload: {
        platformId: httpPlat.id,
        connectorId: 'http',
        httpConfig: {
          protocol: 'sync',
          baseUrl: `${baseOrigin}/mock/http-sync`,
        },
      },
    });
    assert.equal(probeRes.statusCode, 200);
    assert.equal(probeRes.json<PlatformConnectionResult>().ok, true);

    // Clone and search
    const cloneRes = await app.inject({
      method: 'POST',
      url: `/api/v1/platforms/${httpPlat.id}/clones`,
      payload: { name: 'Staged Clone' },
    });
    assert.equal(cloneRes.statusCode, 201);
    assert.equal(cloneRes.json<Platform>().httpConfig?.apiKeyConfigured, true);

    const searchRes = await app.inject({
      method: 'GET',
      url: '/api/v1/platforms?q=staged',
    });
    assert.equal(searchRes.statusCode, 200);
    assert.equal(searchRes.json<PlatformPage>().total, 2);
  });

  it('executes sync, staged, and async evaluations through executeConnectorBinding', async () => {
    const samplePkg = {
      evaluationId: 'eval_test',
      runId: 'run_test',
      callbackUrl: `${baseOrigin}/callback`,
      documents: [
        {
          id: 'doc_1',
          fileName: 'orders.csv',
          mimeType: 'text/csv',
          sizeBytes: 64,
          contentText: 'order_id,customer,amount\nO1,Alice,120\nO2,Alice,80\n',
          contentBase64: Buffer.from(
            'order_id,customer,amount\nO1,Alice,120\nO2,Alice,80\n',
          ).toString('base64'),
        },
      ],
      qaCases: [
        {
          id: 'qa_1',
          question: 'What is the total amount for Alice?',
        },
      ],
    };

    for (const [protocol, suffix] of [
      ['sync', '/mock/http-sync'],
      ['staged', '/mock/http-staged'],
      ['async', '/mock/http-async'],
    ] as const) {
      let completed: ConnectorExecutionResult | null = null;
      let failedMsg: string | null = null;

      await executeConnectorBinding(
        'http',
        {
          protocol,
          baseUrl: `${baseOrigin}${suffix}`,
          apiKey: '',
          timeoutSeconds: 15,
          maxRetries: 1,
          customHeaders: {},
        },
        samplePkg,
        {
          isStillRunning: () => true,
          onComplete: (res) => {
            completed = res;
          },
          onFail: (msg) => {
            failedMsg = msg;
          },
        },
      );

      assert.equal(failedMsg, null);
      assert.ok(completed);
      const res = completed as ConnectorExecutionResult;
      assert.equal(res.answers.length, 1);
      assert.ok(res.answers[0]?.afterAnswer?.includes('200'));
      assert.ok(res.ontologyText?.includes('owl:Class'));
    }
  });
});
