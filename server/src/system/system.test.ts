import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type { LivenessHealth, SystemHealth } from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';

describe('System health diagnostics', () => {
  let tempDir: string;
  let app: FastifyInstance;

  beforeEach(async () => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'oe-system-test-'));
    app = await buildApp({
      dbPath: path.join(tempDir, 'system.db'),
      storageDir: path.join(tempDir, 'storage'),
    });
  });

  afterEach(async () => {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('reports liveness and runtime diagnostics', async () => {
    const liveRes = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
    });
    assert.equal(liveRes.statusCode, 200);
    assert.equal(liveRes.json<LivenessHealth>().status, 'ok');

    const healthRes = await app.inject({
      method: 'GET',
      url: '/api/v1/system/health',
    });
    assert.equal(healthRes.statusCode, 200);
    const health = healthRes.json<SystemHealth>();
    assert.equal(health.status, 'ok');
    assert.ok((health.dbSizeBytes ?? 0) > 0);
    assert.equal(health.counts?.datasets, 0);
    assert.equal(health.counts?.platforms, 0);
    assert.equal(health.counts?.tasks, 0);
    assert.equal(health.counts?.reports, 0);
  });
});
