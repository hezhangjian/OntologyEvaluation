import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type {
  ConnectorPage,
  Platform,
  PlatformConnectionResult,
  PlatformPage,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';

describe('Connectors SDK and Platform bindings', () => {
  let app: FastifyInstance;
  let healthServer: Server;
  let healthOrigin = '';

  beforeEach(async () => {
    app = await buildApp({ dbPath: ':memory:' });
    healthServer = createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => {
      healthServer.listen(0, '127.0.0.1', () => {
        const addr = healthServer.address();
        if (addr && typeof addr === 'object') {
          healthOrigin = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterEach(async () => {
    await new Promise<void>((resolve) => healthServer.close(() => resolve()));
    await app.close();
  });

  it('lists all 4 built-in connectors', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/connectors',
    });
    assert.equal(res.statusCode, 200);
    const page = res.json<ConnectorPage>();
    assert.equal(page.total, 4);
    assert.deepEqual(
      page.items?.map((c) => c.id),
      ['autoontology', 'dataarts', 'semantica', 'llm-prompt'],
    );
  });

  it('validates typed connector bindings, SSRF guards, search, cloning, and probing', async () => {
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

    const ssrfRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms',
      payload: {
        name: 'Blocked SSRF',
        connectorId: 'autoontology',
        autoOntologyConfig: {
          baseUrl: 'http://169.254.169.254/latest',
        },
      },
    });
    assert.equal(ssrfRes.statusCode, 400);

    const autoRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms',
      payload: {
        name: 'AutoOntology Live',
        connectorId: 'autoontology',
        autoOntologyConfig: {
          baseUrl: healthOrigin,
          apiKey: 'secret-token-1234',
        },
      },
    });
    assert.equal(autoRes.statusCode, 201);
    const autoPlat = autoRes.json<Platform>();
    assert.equal(autoPlat.connectorId, 'autoontology');
    assert.equal(autoPlat.autoOntologyConfig?.apiKeyConfigured, true);
    assert.equal(autoPlat.autoOntologyConfig?.apiKeyMasked, 'secr****1234');

    const liveTestRes = await app.inject({
      method: 'POST',
      url: `/api/v1/platforms/${autoPlat.id}/connection-tests`,
    });
    assert.equal(liveTestRes.statusCode, 200);
    assert.equal(liveTestRes.json<PlatformConnectionResult>().ok, true);

    const probeRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms/connection-probes',
      payload: {
        platformId: autoPlat.id,
        connectorId: 'autoontology',
        autoOntologyConfig: {
          baseUrl: healthOrigin,
        },
      },
    });
    assert.equal(probeRes.statusCode, 200);
    assert.equal(probeRes.json<PlatformConnectionResult>().ok, true);

    const cloneRes = await app.inject({
      method: 'POST',
      url: `/api/v1/platforms/${autoPlat.id}/clones`,
      payload: { name: 'AutoOntology Clone' },
    });
    assert.equal(cloneRes.statusCode, 201);
    assert.equal(
      cloneRes.json<Platform>().autoOntologyConfig?.apiKeyConfigured,
      true,
    );

    const searchRes = await app.inject({
      method: 'GET',
      url: '/api/v1/platforms?q=autoontology',
    });
    assert.equal(searchRes.statusCode, 200);
    assert.equal(searchRes.json<PlatformPage>().total, 2);
  });
});
