import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { analyzeOntologyContent } from '../ontology/analyzer.js';

const REPO_ROOT = path.resolve(
  fileURLToPath(new URL('../../..', import.meta.url)),
);

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to allocate free port')));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(url: string, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Retry until adapter binds
    }
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error(
    `Adapter did not become healthy at ${url} within ${timeoutMs}ms`,
  );
}

describe('examples/http_staged_adapter.mjs end-to-end Connector contract test', () => {
  let child: ChildProcess | null = null;
  let adapterUrl = '';
  let tempDir = '';
  let app: FastifyInstance;
  let serverUrl = '';

  before(async () => {
    const port = await findFreePort();
    adapterUrl = `http://127.0.0.1:${port}`;
    const scriptPath = path.join(
      REPO_ROOT,
      'examples',
      'http_staged_adapter.mjs',
    );
    child = spawn(process.execPath, [scriptPath, '--port', String(port)], {
      stdio: 'ignore',
    });
    await waitForHealth(`${adapterUrl}/health`);

    tempDir = mkdtempSync(path.join(tmpdir(), 'oe-example-adapter-'));
    app = await buildApp({
      dbPath: path.join(tempDir, 'test.db'),
      storageDir: path.join(tempDir, 'storage'),
      logger: false,
    });
    serverUrl = await app.listen({ port: 0, host: '127.0.0.1' });
  });

  after(async () => {
    if (child && !child.killed) {
      child.kill('SIGTERM');
    }
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('completes /health -> /before -> /model -> /after and emits analyzable W3C Turtle', async () => {
    const healthRes = await fetch(`${adapterUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = (await healthRes.json()) as { ok: boolean; adapter: string };
    assert.equal(health.ok, true);
    assert.equal(health.adapter, 'node-http-staged');

    const qaCases = [
      { id: 'qa_1', question: 'What is the top customer?' },
      { id: 'qa_2', question: 'Which SKU has highest margin?' },
    ];
    const documents = [
      {
        fileName: 'orders.csv',
        mimeType: 'text/csv',
        contentText: 'id,customer\n1,Acme',
      },
      {
        fileName: 'products.csv',
        mimeType: 'text/csv',
        contentText: 'sku,price\nA1,99',
      },
    ];

    const beforeRes = await fetch(`${adapterUrl}/before`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ evaluationId: 'ev_smoke', documents, qaCases }),
    });
    assert.equal(beforeRes.status, 200);
    const beforeBody = (await beforeRes.json()) as {
      answers: Array<{ qaPairId: string; answer: string }>;
    };
    assert.equal(beforeBody.answers.length, 2);
    assert.equal(beforeBody.answers[0]?.qaPairId, 'qa_1');

    const modelRes = await fetch(`${adapterUrl}/model`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ evaluationId: 'ev_smoke', documents }),
    });
    assert.equal(modelRes.status, 200);
    const modelBody = (await modelRes.json()) as {
      sessionId: string;
      modelingSummary: string;
      ontologyFileName: string;
      ontologyText: string;
    };
    assert.ok(modelBody.sessionId.startsWith('ont_'));
    assert.ok(modelBody.ontologyFileName.endsWith('.ttl'));
    assert.ok(modelBody.ontologyText.includes('owl:Class'));

    const analysis = analyzeOntologyContent({
      content: modelBody.ontologyText,
      fileName: modelBody.ontologyFileName,
      format: 'turtle',
    });
    assert.equal(analysis.summary?.classCount, 3);
    assert.equal(analysis.summary?.orphanClassCount, 0);
    assert.ok((analysis.summary?.qualityScore ?? 0) >= 60);

    const afterRes = await fetch(`${adapterUrl}/after`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        evaluationId: 'ev_smoke',
        sessionId: modelBody.sessionId,
        documents,
        qaCases,
      }),
    });
    assert.equal(afterRes.status, 200);
    const afterBody = (await afterRes.json()) as {
      answers: Array<{ qaPairId: string; answer: string }>;
    };
    assert.equal(afterBody.answers.length, 2);
    assert.ok(afterBody.answers[0]?.answer.includes(modelBody.sessionId));
  });

  it('probes the spawned HTTP staged adapter via Platform connection-tests', async () => {
    const platRes = await fetch(`${serverUrl}/api/v1/platforms`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'External Node Staged Adapter',
        connectorId: 'http',
        httpConfig: {
          protocol: 'staged',
          baseUrl: adapterUrl,
        },
      }),
    });
    assert.equal(platRes.status, 201);
    const plat = (await platRes.json()) as { id: string };

    const probeRes = await fetch(
      `${serverUrl}/api/v1/platforms/${plat.id}/connection-tests`,
      { method: 'POST' },
    );
    assert.equal(probeRes.status, 200);
    const probe = (await probeRes.json()) as { ok: boolean };
    assert.equal(probe.ok, true);
  });
});
