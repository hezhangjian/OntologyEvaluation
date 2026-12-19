import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { buildApp } from '../app.js';
import { resolveServerOrigin } from '../shared/http-utils.js';

describe('security, injection resistance, and HTTP boundary validation', () => {
  let tempDir = '';
  let app: FastifyInstance;
  let baseUrl = '';

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oe-sec-test-'));
    app = await buildApp({
      dbPath: join(tempDir, 'test.db'),
      storageDir: join(tempDir, 'storage'),
      logger: false,
    });
    baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
  });

  after(async () => {
    app.server.closeAllConnections?.();
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
  });

  it('resists SQL injection payloads in search query parameters across all list endpoints', async () => {
    const seedRes = await fetch(`${baseUrl}/api/v1/datasets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Safe Dataset' }),
    });
    assert.equal(seedRes.status, 201);
    await seedRes.json();

    const sqli = encodeURIComponent("' OR 1=1; DROP TABLE dataset; --");
    for (const urlPath of [
      `/api/v1/datasets?q=${sqli}`,
      `/api/v1/platforms?q=${sqli}`,
      `/api/v1/reports?q=${sqli}`,
    ]) {
      const res = await fetch(`${baseUrl}${urlPath}`);
      assert.equal(res.status, 200, `Expected 200 on ${urlPath}`);
      const body = (await res.json()) as { items?: unknown[]; total?: number };
      assert.equal(body.total ?? 0, 0);
    }

    const verifyRes = await fetch(`${baseUrl}/api/v1/datasets`);
    assert.equal(verifyRes.status, 200);
    const verify = (await verifyRes.json()) as { total: number };
    assert.equal(verify.total, 1);
  });

  it('rejects cloud metadata SSRF URLs on Connector configs', async () => {
    const ssrfHttpPlat = await fetch(`${baseUrl}/api/v1/platforms`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Metadata SSRF HTTP',
        connectorId: 'http',
        httpConfig: {
          protocol: 'sync',
          baseUrl: 'http://169.254.169.254/latest/meta-data',
        },
      }),
    });
    assert.equal(ssrfHttpPlat.status, 400);
    await ssrfHttpPlat.text();

    const ssrfAutoPlat = await fetch(`${baseUrl}/api/v1/platforms`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Metadata SSRF Auto',
        connectorId: 'autoontology',
        autoOntologyConfig: {
          endpoint: 'http://169.254.169.254/v1',
          projectId: 'proj-1',
        },
      }),
    });
    assert.equal(ssrfAutoPlat.status, 400);
    await ssrfAutoPlat.text();
  });

  it('returns clean HTTP 400 (never 500) on malformed JSON-LD, invalid sample templates, and oversized names', async () => {
    const badJsonLd = await fetch(`${baseUrl}/api/v1/ontology-analyses`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        fileName: 'broken.jsonld',
        content: '{ not valid json :::',
      }),
    });
    assert.equal(badJsonLd.status, 400);
    await badJsonLd.text();

    const badSample = await fetch(`${baseUrl}/api/v1/datasets/samples`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ template: 'unknown_template_xyz' }),
    });
    assert.equal(badSample.status, 400);
    await badSample.text();

    const longName = await fetch(`${baseUrl}/api/v1/datasets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'X'.repeat(80) }),
    });
    assert.equal(longName.status, 400);
    await longName.text();
  });

  it('neutralizes path-traversal document names and prevents Content-Disposition CRLF header injection', async () => {
    const dsRes = await fetch(`${baseUrl}/api/v1/datasets`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Header Safety DS' }),
    });
    assert.equal(dsRes.status, 201);
    const ds = (await dsRes.json()) as { id: string };

    const form = new FormData();
    form.append(
      'file',
      new Blob(
        [
          '@prefix : <http://ex.org#> .\n:A a <http://www.w3.org/2002/07/owl#Class> .\n',
        ],
        {
          type: 'text/turtle',
        },
      ),
      '../../evil\r\nX-Injected: yes.ttl',
    );

    const upRes = await fetch(
      `${baseUrl}/api/v1/datasets/${ds.id}/documents`,
      {
        method: 'POST',
        body: form,
      },
    );
    assert.equal(upRes.status, 201);
    const uploaded = (await upRes.json()) as { id: string; fileName: string };
    assert.equal(uploaded.fileName.includes('\r'), false);
    assert.equal(uploaded.fileName.includes('\n'), false);
    assert.equal(uploaded.fileName.includes('..'), false);

    const dlRes = await fetch(
      `${baseUrl}/api/v1/datasets/${ds.id}/documents/${uploaded.id}/content`,
    );
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers.get('x-injected'), null);
    const cd = dlRes.headers.get('content-disposition') ?? '';
    assert.equal(cd.includes('\r'), false);
    assert.equal(cd.includes('\n'), false);
    await dlRes.text();
  });

  it('sanitizes spoofed x-forwarded-proto headers when resolving server origin', () => {
    const savedServerUrl = process.env.OE_SERVER_URL;
    delete process.env.OE_SERVER_URL;
    try {
      const fakeReq = (headers: Record<string, string>) =>
        ({ headers }) as unknown as FastifyRequest;

      assert.equal(
        resolveServerOrigin(
          fakeReq({
            'x-forwarded-proto': 'javascript',
            host: 'api.example.com',
          }),
        ),
        'http://api.example.com',
      );
      assert.equal(
        resolveServerOrigin(
          fakeReq({
            'x-forwarded-proto': 'https, http',
            host: 'api.example.com',
          }),
        ),
        'https://api.example.com',
      );
      assert.equal(
        resolveServerOrigin(fakeReq({ host: 'localhost:15051' })),
        `http://127.0.0.1:${process.env.PORT?.trim() || '15052'}`,
      );
    } finally {
      if (savedServerUrl !== undefined) {
        process.env.OE_SERVER_URL = savedServerUrl;
      }
    }
  });
});
