import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ConnectorId,
  type AnalyticsOverview,
  type Dataset,
  type DatasetQaPairPage,
  type Report,
  type ReportBundle,
  type ReportComparison,
  type ReportImportResult,
  type ReportPage,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';

function buildMultipartPayload(
  parts: Array<
    | { name: string; value: string }
    | { name: string; fileName: string; contentType: string; content: Buffer }
  >,
): { boundary: string; body: Buffer } {
  const boundary = `----oe-report-test-${Math.random().toString(16).slice(2)}`;
  const chunks: Buffer[] = [];
  for (const part of parts) {
    chunks.push(Buffer.from(`--${boundary}\r\n`, 'utf8'));
    if ('fileName' in part) {
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${part.name}"; filename="${part.fileName}"\r\nContent-Type: ${part.contentType}\r\n\r\n`,
          'utf8',
        ),
      );
      chunks.push(part.content);
      chunks.push(Buffer.from('\r\n', 'utf8'));
    } else {
      chunks.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${part.name}"\r\n\r\n${part.value}\r\n`,
          'utf8',
        ),
      );
    }
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return { boundary, body: Buffer.concat(chunks) };
}

describe('Reports, multi-report comparison, exports/imports, failure datasets, and analytics', () => {
  let tempDir: string;
  let app: FastifyInstance;

  beforeEach(async () => {
    tempDir = mkdtempSync(path.join(tmpdir(), 'oe-reports-test-'));
    app = await buildApp({
      dbPath: path.join(tempDir, 'reports.db'),
      storageDir: path.join(tempDir, 'storage'),
    });
  });

  afterEach(async () => {
    await app.close();
    rmSync(tempDir, { recursive: true, force: true });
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

  it('creates direct reports with ontology quality gates, supports HITL review & regrade, and computes analytics', async () => {
    const sampleRes = await app.inject({
      method: 'POST',
      url: '/api/v1/datasets/samples',
      payload: { template: 'sales_orders', name: 'Sales Eval' },
    });
    assert.equal(sampleRes.statusCode, 201);
    const ds = sampleRes.json<Dataset>();

    const qaPage = (
      await app.inject({
        method: 'GET',
        url: `/api/v1/datasets/${ds.id}/qa-pairs`,
      })
    ).json<DatasetQaPairPage>();
    const qaPairs = qaPage.items ?? [];
    assert.ok(qaPairs.length >= 4);

    const ttlText = [
      '@prefix : <http://example.org/sales#> .',
      '@prefix owl: <http://www.w3.org/2002/07/owl#> .',
      '@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .',
      '@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .',
      ':Entity a owl:Class ; rdfs:label "Entity" ; rdfs:comment "Root domain entity." .',
      ':Customer a owl:Class ; rdfs:subClassOf :Entity ; rdfs:label "Customer" ; rdfs:comment "Buyer entity." .',
      ':Order a owl:Class ; rdfs:subClassOf :Entity ; rdfs:label "Order" ; rdfs:comment "Purchase order." .',
      ':orderAmount a owl:DatatypeProperty ; rdfs:label "order amount" ; rdfs:domain :Order ; rdfs:range xsd:decimal .',
      ':placedBy a owl:ObjectProperty ; rdfs:label "placed by" ; rdfs:domain :Order ; rdfs:range :Customer .',
    ].join('\n');

    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      payload: {
        name: 'AutoOntology Run 1',
        datasetId: ds.id,
        platformName: 'AutoOntology',
        connectorId: 'autoontology',
        modelingSummary: 'Extracted Customer and Order classes.',
        ontologyFileName: 'sales-model.ttl',
        ontologyText: ttlText,
        qualityGate: {
          minAfterAccuracy: 0.5,
          minUplift: 0.2,
          maxRegressions: 0,
          minOntologyQualityScore: 70,
        },
        items: qaPairs.map((qa, idx) => ({
          qaPairId: qa.id,
          beforeAnswer: idx === 0 ? qa.answer : 'unknown',
          afterAnswer: idx < qaPairs.length - 1 ? qa.answer : 'wrong guess',
          beforeLatencyMs: 120,
          afterLatencyMs: 95,
        })),
      },
    });
    assert.equal(createRes.statusCode, 201);
    const created = createRes.json<Report>();
    assert.ok(created.id?.startsWith('rpt_'));
    assert.equal(created.connectorId, 'autoontology');
    assert.equal(created.hasOntologyArtifact, true);
    assert.ok((created.ontologyQuality?.qualityScore ?? 0) >= 80);
    assert.equal(created.gateResult?.configured, true);
    assert.equal(created.gateResult?.passed, true);

    // Human-in-the-loop review override on the last failing item
    const lastQaId = qaPairs[qaPairs.length - 1]?.id!;
    const reviewRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/reports/${created.id}/items/${lastQaId}`,
      payload: {
        afterStatus: 'correct',
        afterScore: 1,
        reviewNote: 'Accepted domain synonym.',
      },
    });
    assert.equal(reviewRes.statusCode, 200);
    const reviewed = reviewRes.json<Report>();
    assert.equal(reviewed.summary?.afterAccuracy, 1);
    assert.equal(reviewed.summary?.humanReviewedCount, 1);

    // Regrade preserves human-reviewed item by default
    const regradeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/reports/${created.id}/regrades`,
      payload: { preserveHumanReviewed: true },
    });
    assert.equal(regradeRes.statusCode, 200);
    assert.equal(regradeRes.json<Report>().summary?.afterAccuracy, 1);

    // Update metadata (notes + tags)
    const patchMetaRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/reports/${created.id}`,
      payload: {
        name: 'AutoOntology Gold',
        notes: 'Approved baseline',
        tags: ['gold', 'q4'],
      },
    });
    assert.equal(patchMetaRes.statusCode, 200);
    assert.deepEqual(patchMetaRes.json<Report>().tags, ['gold', 'q4']);

    // Analytics overview includes platform leaderboard + ontology score
    const analyticsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/analytics/overview',
    });
    assert.equal(analyticsRes.statusCode, 200);
    const analytics = analyticsRes.json<AnalyticsOverview>();
    assert.equal(analytics.totals?.reports, 1);
    assert.equal(analytics.platformMatrix?.[0]?.platformName, 'AutoOntology');
    assert.ok(
      (analytics.platformMatrix?.[0]?.avgOntologyQualityScore ?? 0) >= 80,
    );
  });

  it('compares multiple reports, round-trips .oeval.html / CSV / bundle exports, and extracts hard-case failure datasets', async () => {
    const sampleRes = await app.inject({
      method: 'POST',
      url: '/api/v1/datasets/samples',
      payload: { template: 'x200_weld', name: 'Weld Benchmark' },
    });
    const ds = sampleRes.json<Dataset>();
    const qaPairs =
      (
        await app.inject({
          method: 'GET',
          url: `/api/v1/datasets/${ds.id}/qa-pairs`,
        })
      ).json<DatasetQaPairPage>().items ?? [];

    const rptARes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      payload: {
        name: 'Platform A',
        datasetId: ds.id,
        platformName: 'Baseline Engine',
        items: qaPairs.map((qa, idx) => ({
          qaPairId: qa.id,
          beforeAnswer: 'unknown',
          afterAnswer: idx < 2 ? qa.answer : 'wrong',
        })),
      },
    });
    const rptA = rptARes.json<Report>();

    const rptBRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      payload: {
        name: 'Platform B',
        datasetId: ds.id,
        platformName: 'DataArts KG',
        connectorId: 'dataarts',
        items: qaPairs.map((qa) => ({
          qaPairId: qa.id,
          beforeAnswer: 'unknown',
          afterAnswer: qa.answer,
        })),
      },
    });
    const rptB = rptBRes.json<Report>();

    // Side-by-side comparison
    const cmpRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports/comparisons',
      payload: { reportIds: [rptA.id, rptB.id] },
    });
    assert.equal(cmpRes.statusCode, 200);
    const cmp = cmpRes.json<ReportComparison>();
    assert.equal(cmp.sameDataset, true);
    assert.equal(cmp.totalAlignedQuestions, qaPairs.length);
    assert.ok((cmp.reports?.[1]?.betterThanBaselineCount ?? 0) >= 3);

    // Export standalone .oeval.html and re-import it losslessly
    const htmlExportRes = await app.inject({
      method: 'GET',
      url: `/api/v1/reports/${rptB.id}/exports?format=html`,
    });
    assert.equal(htmlExportRes.statusCode, 200);
    assert.match(htmlExportRes.body, /oeval-report-json/);

    const htmlImportPayload = buildMultipartPayload([
      {
        name: 'file',
        fileName: 'portable.oeval.html',
        contentType: 'text/html',
        content: Buffer.from(htmlExportRes.body, 'utf8'),
      },
      { name: 'name', value: 'Reimported HTML' },
    ]);
    const htmlImportRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports/imports',
      headers: {
        'content-type': `multipart/form-data; boundary=${htmlImportPayload.boundary}`,
      },
      payload: htmlImportPayload.body,
    });
    assert.equal(htmlImportRes.statusCode, 201);
    const importedHtml = htmlImportRes.json<ReportImportResult>();
    assert.equal(importedHtml.importedCount, 1);
    assert.equal(importedHtml.reports?.[0]?.name, 'Reimported HTML');
    assert.equal(importedHtml.reports?.[0]?.summary?.afterAccuracy, 1);

    // Export multi-report bundle
    const bundleRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports/bundle-exports',
      payload: { reportIds: [rptA.id, rptB.id] },
    });
    assert.equal(bundleRes.statusCode, 200);
    assert.equal(bundleRes.json<ReportBundle>().reportCount, 2);

    // Extract hard-case failure dataset from rptA (including copied disk documents!)
    const failDsRes = await app.inject({
      method: 'POST',
      url: `/api/v1/reports/${rptA.id}/failure-datasets`,
      payload: {
        name: 'Weld Hard Cases',
        mode: 'failed_after',
        includeSourceDocuments: true,
      },
    });
    assert.equal(failDsRes.statusCode, 201);
    const failDs = failDsRes.json<Dataset>();
    assert.equal(failDs.documentCount, ds.documentCount);
    assert.equal(failDs.qaPairCount, qaPairs.length - 2);
  });
});
