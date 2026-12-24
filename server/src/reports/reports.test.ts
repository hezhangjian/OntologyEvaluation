import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { crc32 } from 'node:zlib';
import {
  ConnectorId,
  type AnalyticsOverview,
  type Dataset,
  type DatasetQaPairPage,
  type ImportReportsResp,
  type Report,
  type ReportPage,
  type ReportSnapshot,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import {
  REPORT_SNAPSHOT_FORMAT,
  REPORT_SNAPSHOT_SCHEMA_VERSION,
} from './report-io.js';
import { createZipArchive, extractZipEntries } from './zip-archive.js';

function buildMultipartPayload(
  fileName: string,
  mimeType: string,
  fileContent: Buffer,
  fieldName = 'file',
): { boundary: string; body: Buffer } {
  const boundary = '----OntologyEvaluationReportBoundary';
  const preamble = Buffer.from(
    `--${boundary}\r\n` +
      `Content-Disposition: form-data; name="${fieldName}"; filename="${fileName}"\r\n` +
      `Content-Type: ${mimeType}\r\n\r\n`,
    'utf8',
  );
  const epilogue = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return {
    boundary,
    body: Buffer.concat([preamble, fileContent, epilogue]),
  };
}

function createStoredMethodZipEntry(name: string, data: Buffer): Buffer {
  const nameBuf = Buffer.from(name, 'utf8');
  const entryCrc = crc32(data) >>> 0;

  const localHeader = Buffer.alloc(30 + nameBuf.byteLength);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(0x0800, 6);
  localHeader.writeUInt16LE(0, 8);
  localHeader.writeUInt32LE(entryCrc, 14);
  localHeader.writeUInt32LE(data.byteLength, 18);
  localHeader.writeUInt32LE(data.byteLength, 22);
  localHeader.writeUInt16LE(nameBuf.byteLength, 26);
  nameBuf.copy(localHeader, 30);

  const centralOffset = localHeader.byteLength + data.byteLength;
  const centralHeader = Buffer.alloc(46 + nameBuf.byteLength);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(0x0800, 8);
  centralHeader.writeUInt16LE(0, 10);
  centralHeader.writeUInt32LE(entryCrc, 16);
  centralHeader.writeUInt32LE(data.byteLength, 20);
  centralHeader.writeUInt32LE(data.byteLength, 24);
  centralHeader.writeUInt16LE(nameBuf.byteLength, 28);
  centralHeader.writeUInt32LE(0, 42);
  nameBuf.copy(centralHeader, 46);

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralHeader.byteLength, 12);
  eocd.writeUInt32LE(centralOffset, 16);

  return Buffer.concat([localHeader, data, centralHeader, eocd]);
}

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

  it('exports a single report as JSON and round-trips through JSON import', async () => {
    const missingExportRes = await app.inject({
      method: 'GET',
      url: '/api/v1/reports/rpt_missing/export',
    });
    assert.equal(missingExportRes.statusCode, 404);

    const createdRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports',
      payload: {
        name: '供应链仓储与库存 · DataArts',
        evaluationName: '供应链每日评测',
        platformId: 'plat_dataarts',
        platformName: 'HuaweiCloud DataArts',
        connectorId: ConnectorId.dataarts,
        datasetId: 'ds_supply',
        datasetName: '供应链仓储与库存',
      },
    });
    assert.equal(createdRes.statusCode, 201);
    const original = createdRes.json<Report>();

    const exportRes = await app.inject({
      method: 'GET',
      url: `/api/v1/reports/${original.id}/export`,
    });
    assert.equal(exportRes.statusCode, 200);
    assert.match(
      String(exportRes.headers['content-type']),
      /^application\/json/,
    );
    assert.match(
      String(exportRes.headers['content-disposition']),
      /attachment; filename=/,
    );

    const snapshot = exportRes.json<ReportSnapshot>();
    assert.equal(snapshot.format, REPORT_SNAPSHOT_FORMAT);
    assert.equal(snapshot.schemaVersion, REPORT_SNAPSHOT_SCHEMA_VERSION);
    assert.ok(snapshot.exportedAt);
    assert.deepEqual(snapshot.report, original);

    const { boundary, body } = buildMultipartPayload(
      'report-snapshot.json',
      'application/json',
      Buffer.from(exportRes.body, 'utf8'),
    );
    const importRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports/import',
      headers: {
        'content-type': `multipart/form-data; boundary=${boundary}`,
      },
      payload: body,
    });
    assert.equal(importRes.statusCode, 201);
    const importedPayload = importRes.json<ImportReportsResp>();
    assert.equal(importedPayload.importedCount, 1);
    assert.equal(importedPayload.items?.length, 1);

    const imported = importedPayload.items![0]!;
    assert.notEqual(imported.id, original.id);
    assert.ok(imported.id?.startsWith('rpt_'));
    assert.equal(imported.name, original.name);
    assert.equal(imported.evaluationName, original.evaluationName);
    assert.equal(imported.platformId, original.platformId);
    assert.equal(imported.platformName, original.platformName);
    assert.equal(imported.connectorId, original.connectorId);
    assert.equal(imported.datasetId, original.datasetId);
    assert.equal(imported.datasetName, original.datasetName);
    assert.equal(imported.createdAt, original.createdAt);
  });

  it('exports multiple reports as a ZIP archive and round-trips through ZIP import', async () => {
    const r1 = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/reports',
        payload: {
          name: '供应链仓储 · DataArts',
          evaluationName: 'Benchmark #1',
          platformId: 'plat_da',
          platformName: 'HuaweiCloud DataArts',
          connectorId: ConnectorId.dataarts,
          datasetId: 'ds_sc',
          datasetName: '供应链仓储',
        },
      })
    ).json<Report>();

    const r2 = (
      await app.inject({
        method: 'POST',
        url: '/api/v1/reports',
        payload: {
          name: '电商订单 · AutoOntology',
          platformId: 'plat_ao',
          platformName: 'NVIDIA AutoOntology',
          connectorId: ConnectorId.autoontology,
          datasetId: 'ds_ec',
          datasetName: '电商订单',
        },
      })
    ).json<Report>();

    const missingZipRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports/export',
      payload: { reportIds: [r1.id, 'rpt_does_not_exist'] },
    });
    assert.equal(missingZipRes.statusCode, 404);

    const emptyZipRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports/export',
      payload: { reportIds: [] },
    });
    assert.equal(emptyZipRes.statusCode, 400);

    const zipExportRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports/export',
      payload: { reportIds: [r1.id, r2.id, r1.id] },
    });
    assert.equal(zipExportRes.statusCode, 200);
    assert.equal(zipExportRes.headers['content-type'], 'application/zip');
    assert.match(
      String(zipExportRes.headers['content-disposition']),
      /ontology-evaluation-reports-.*\.zip/,
    );

    const zipBuffer = zipExportRes.rawPayload;
    const entries = extractZipEntries(zipBuffer, {
      maxEntries: 10,
      maxEntryBytes: 1024 * 1024,
      maxTotalUncompressedBytes: 5 * 1024 * 1024,
    });
    assert.equal(entries.length, 2);
    assert.ok(entries[0]!.name.includes('供应链仓储'));
    assert.ok(entries[1]!.name.includes('电商订单'));

    const freshApp = await buildApp({ dbPath: ':memory:' });
    try {
      const { boundary, body } = buildMultipartPayload(
        'exported-reports.zip',
        'application/zip',
        zipBuffer,
      );
      const importRes = await freshApp.inject({
        method: 'POST',
        url: '/api/v1/reports/import',
        headers: {
          'content-type': `multipart/form-data; boundary=${boundary}`,
        },
        payload: body,
      });
      assert.equal(importRes.statusCode, 201);
      const imported = importRes.json<ImportReportsResp>();
      assert.equal(imported.importedCount, 2);
      assert.equal(imported.items?.length, 2);
      assert.equal(imported.items?.[0]?.name, r1.name);
      assert.equal(imported.items?.[0]?.createdAt, r1.createdAt);
      assert.equal(imported.items?.[1]?.name, r2.name);
      assert.equal(imported.items?.[1]?.connectorId, ConnectorId.autoontology);

      const listRes = await freshApp.inject({
        method: 'GET',
        url: '/api/v1/reports',
      });
      assert.equal(listRes.json<ReportPage>().total, 2);
    } finally {
      await freshApp.close();
    }
  });

  it('ignores OS metadata entries, supports stored ZIP entries, and rolls back atomically on invalid ZIP entries', async () => {
    const validReportJson = Buffer.from(
      JSON.stringify({
        format: REPORT_SNAPSHOT_FORMAT,
        schemaVersion: REPORT_SNAPSHOT_SCHEMA_VERSION,
        report: {
          name: 'Stored ZIP Report',
          platformId: 'plat_sem',
          platformName: 'Semantica',
          connectorId: ConnectorId.semantica,
          datasetId: 'ds_1',
          datasetName: 'Core Dataset',
          createdAt: '2026-12-20T08:00:00Z',
        },
      }),
      'utf8',
    );

    const storedZip = createStoredMethodZipEntry(
      'reports/stored-report.json',
      validReportJson,
    );
    const storedMultipart = buildMultipartPayload(
      'stored.zip',
      'application/zip',
      storedZip,
    );
    const storedRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports/import',
      headers: {
        'content-type': `multipart/form-data; boundary=${storedMultipart.boundary}`,
      },
      payload: storedMultipart.body,
    });
    assert.equal(storedRes.statusCode, 201);
    const storedImported = storedRes.json<ImportReportsResp>();
    assert.equal(storedImported.importedCount, 1);
    assert.equal(
      storedImported.items?.[0]?.createdAt,
      '2026-12-20T08:00:00.000Z',
    );

    const zipWithMetadataAndInvalidEntry = createZipArchive([
      { name: '__MACOSX/._good.json', data: Buffer.from('garbage', 'utf8') },
      { name: '.DS_Store', data: Buffer.from('dsstore', 'utf8') },
      { name: 'good.json', data: validReportJson },
      {
        name: 'bad.json',
        data: Buffer.from(JSON.stringify({ name: 'Missing Platform' }), 'utf8'),
      },
    ]);
    const atomicMultipart = buildMultipartPayload(
      'mixed.zip',
      'application/zip',
      zipWithMetadataAndInvalidEntry,
    );
    const atomicRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports/import',
      headers: {
        'content-type': `multipart/form-data; boundary=${atomicMultipart.boundary}`,
      },
      payload: atomicMultipart.body,
    });
    assert.equal(atomicRes.statusCode, 400);

    const afterRollbackList = await app.inject({
      method: 'GET',
      url: '/api/v1/reports',
    });
    assert.equal(afterRollbackList.json<ReportPage>().total, 1);

    const badExtMultipart = buildMultipartPayload(
      'notes.txt',
      'text/plain',
      Buffer.from('hello', 'utf8'),
    );
    const badExtRes = await app.inject({
      method: 'POST',
      url: '/api/v1/reports/import',
      headers: {
        'content-type': `multipart/form-data; boundary=${badExtMultipart.boundary}`,
      },
      payload: badExtMultipart.body,
    });
    assert.equal(badExtRes.statusCode, 400);
  });

  it('creates direct reports with quality gates, supports HITL review & regrade, and computes analytics', async () => {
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
    assert.equal(created.gateResult?.configured, true);
    assert.equal(created.gateResult?.passed, true);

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

    const regradeRes = await app.inject({
      method: 'POST',
      url: `/api/v1/reports/${created.id}/regrades`,
      payload: { preserveHumanReviewed: true },
    });
    assert.equal(regradeRes.statusCode, 200);
    assert.equal(regradeRes.json<Report>().summary?.afterAccuracy, 1);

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

    const analyticsRes = await app.inject({
      method: 'GET',
      url: '/api/v1/analytics/overview',
    });
    assert.equal(analyticsRes.statusCode, 200);
    const analytics = analyticsRes.json<AnalyticsOverview>();
    assert.equal(analytics.totals?.reports, 1);
    assert.equal(analytics.platformMatrix?.[0]?.platformName, 'AutoOntology');
  });

  it('exports formatted HTML/CSV/Markdown reports and extracts hard-case failure datasets', async () => {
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

    const htmlExportRes = await app.inject({
      method: 'GET',
      url: `/api/v1/reports/${rptA.id}/exports?format=html`,
    });
    assert.equal(htmlExportRes.statusCode, 200);
    assert.match(htmlExportRes.body, /oeval-report-json/);

    const mdExportRes = await app.inject({
      method: 'GET',
      url: `/api/v1/reports/${rptA.id}/exports?format=markdown`,
    });
    assert.equal(mdExportRes.statusCode, 200);
    assert.match(mdExportRes.body, /Core Metrics/);

    const csvExportRes = await app.inject({
      method: 'GET',
      url: `/api/v1/reports/${rptA.id}/exports?format=csv`,
    });
    assert.equal(csvExportRes.statusCode, 200);
    assert.match(csvExportRes.body, /qaPairId/);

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
