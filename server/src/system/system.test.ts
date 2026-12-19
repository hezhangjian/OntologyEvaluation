import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type {
  AuditEventPage,
  Dataset,
  LivenessHealth,
  Platform,
  Report,
  SystemHealth,
  WorkspaceBackup,
  WorkspaceRestoreResult,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';

describe('System health diagnostics, workspace audit log, and backup/restore', () => {
  let srcDir: string;
  let dstDir: string;
  let srcApp: FastifyInstance;
  let dstApp: FastifyInstance;

  before(async () => {
    srcDir = mkdtempSync(path.join(tmpdir(), 'oe-sys-src-'));
    dstDir = mkdtempSync(path.join(tmpdir(), 'oe-sys-dst-'));
    srcApp = await buildApp({
      dbPath: path.join(srcDir, 'src.db'),
      storageDir: path.join(srcDir, 'storage'),
    });
    dstApp = await buildApp({
      dbPath: path.join(dstDir, 'dst.db'),
      storageDir: path.join(dstDir, 'storage'),
    });
  });

  after(async () => {
    await srcApp.close();
    await dstApp.close();
    rmSync(srcDir, { recursive: true, force: true });
    rmSync(dstDir, { recursive: true, force: true });
  });

  it('reports liveness and runtime diagnostics, records audit events automatically, and round-trips workspace backup with redacted API keys', async () => {
    const liveRes = await srcApp.inject({
      method: 'GET',
      url: '/api/v1/health',
    });
    assert.equal(liveRes.statusCode, 200);
    assert.equal(liveRes.json<LivenessHealth>().status, 'ok');

    // Populate source workspace across datasets, platforms (bound with secret + unbound), and reports
    const dsRes = await srcApp.inject({
      method: 'POST',
      url: '/api/v1/datasets/samples',
      payload: { template: 'sales_orders', name: 'Backup Sales' },
    });
    assert.equal(dsRes.statusCode, 201);
    const ds = dsRes.json<Dataset>();

    const boundPlatRes = await srcApp.inject({
      method: 'POST',
      url: '/api/v1/platforms',
      payload: {
        name: 'HTTP Staged Adapter',
        description: 'Connector-bound HTTP platform',
        connectorId: 'http',
        httpConfig: {
          protocol: 'staged',
          baseUrl: 'https://adapter.example.com/v1',
          apiKey: 'sk-super-secret-do-not-export-1234',
          timeoutSeconds: 45,
          maxRetries: 2,
          customHeaders: { 'X-Team': 'Ontology' },
        },
      },
    });
    assert.equal(boundPlatRes.statusCode, 201);
    const boundPlat = boundPlatRes.json<Platform>();

    const manualPlatRes = await srcApp.inject({
      method: 'POST',
      url: '/api/v1/platforms',
      payload: {
        name: 'Manual Upload Runner',
        description: 'Unbound external platform',
      },
    });
    assert.equal(manualPlatRes.statusCode, 201);

    const reportRes = await srcApp.inject({
      method: 'POST',
      url: '/api/v1/reports',
      payload: {
        name: 'Backup Ontology Report',
        datasetId: ds.id,
        datasetName: ds.name,
        platformId: boundPlat.id,
        platformName: boundPlat.name,
        connectorId: 'http',
        ontologyFileName: 'sales-out.ttl',
        ontologyText:
          '@prefix : <http://ex.org/#> .\n@prefix owl: <http://www.w3.org/2002/07/owl#> .\n@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .\n:Entity a owl:Class .\n:Order a owl:Class ; rdfs:subClassOf :Entity .\n:Product a owl:Class ; rdfs:subClassOf :Entity .\n:contains a owl:ObjectProperty ; rdfs:domain :Order ; rdfs:range :Product .',
        items: [
          {
            question: 'What is top product?',
            answer: 'Widget Pro',
            beforeAnswer: 'Unknown',
            afterAnswer: 'Widget Pro',
          },
        ],
      },
    });
    assert.equal(reportRes.statusCode, 201);

    // Inspect system health diagnostics
    const healthRes = await srcApp.inject({
      method: 'GET',
      url: '/api/v1/system/health',
    });
    assert.equal(healthRes.statusCode, 200);
    const health = healthRes.json<SystemHealth>();
    assert.equal(health.status, 'ok');
    assert.ok((health.dbSizeBytes ?? 0) > 0);
    assert.equal(health.counts?.datasets, 1);
    assert.ok((health.counts?.datasetDocuments ?? 0) >= 2);
    assert.ok((health.counts?.datasetQaPairs ?? 0) >= 5);
    assert.equal(health.counts?.platforms, 2);
    assert.equal(health.counts?.reports, 1);
    assert.ok((health.counts?.auditEvents ?? 0) >= 4);

    // Inspect filtered & unfiltered audit trail
    const allEventsRes = await srcApp.inject({
      method: 'GET',
      url: '/api/v1/system/audit-events?limit=20',
    });
    assert.equal(allEventsRes.statusCode, 200);
    const allEvents = allEventsRes.json<AuditEventPage>();
    assert.ok((allEvents.total ?? 0) >= 4);

    const platEventsRes = await srcApp.inject({
      method: 'GET',
      url: '/api/v1/system/audit-events?entityType=platform',
    });
    assert.equal(platEventsRes.statusCode, 200);
    assert.equal(platEventsRes.json<AuditEventPage>().total, 2);

    // Export backup and verify secrets are redacted
    const backupRes = await srcApp.inject({
      method: 'GET',
      url: '/api/v1/system/backup',
    });
    assert.equal(backupRes.statusCode, 200);
    const rawBackupText = backupRes.body;
    assert.ok(!rawBackupText.includes('sk-super-secret-do-not-export-1234'));

    const backup = backupRes.json<WorkspaceBackup>();
    assert.equal(backup.datasets?.length, 1);
    assert.equal(backup.platforms?.length, 2);
    assert.equal(backup.reports?.length, 1);
    backup.reports![0]!.name = 'Backup Ontology Evaluation Suite Run #12';

    // Reject invalid backup format
    const badRestoreRes = await dstApp.inject({
      method: 'POST',
      url: '/api/v1/system/restore',
      payload: { format: 'wrong-format/v0' },
    });
    assert.equal(badRestoreRes.statusCode, 400);

    // Restore into clean destination workspace
    const restoreRes = await dstApp.inject({
      method: 'POST',
      url: '/api/v1/system/restore',
      payload: backup,
    });
    assert.equal(restoreRes.statusCode, 200);
    const restored = restoreRes.json<WorkspaceRestoreResult>();
    assert.equal(restored.datasetsImported, 1);
    assert.equal(restored.platformsImported, 2);
    assert.equal(restored.platformsSkipped, 0);
    assert.equal(restored.reportsImported, 1);
    assert.deepStrictEqual(restored.warnings, []);

    const dstHealth = (
      await dstApp.inject({ method: 'GET', url: '/api/v1/system/health' })
    ).json<SystemHealth>();
    assert.equal(dstHealth.counts?.datasets, 1);
    assert.equal(dstHealth.counts?.platforms, 2);
    assert.equal(dstHealth.counts?.reports, 1);

    const dstReports = (
      await dstApp.inject({ method: 'GET', url: '/api/v1/reports' })
    ).json<{ items: Report[] }>();
    const dstReportDetail = (
      await dstApp.inject({
        method: 'GET',
        url: `/api/v1/reports/${dstReports.items[0]!.id}`,
      })
    ).json<Report>();
    assert.equal(
      dstReportDetail.name,
      'Backup Ontology Evaluation Suite Run #12',
    );
    assert.equal(dstReportDetail.ontologyFileName, 'sales-out.ttl');
    assert.equal(dstReportDetail.ontologyQuality?.classCount, 3);

    // Second restore skips duplicate platforms non-destructively
    const secondRestore = (
      await dstApp.inject({
        method: 'POST',
        url: '/api/v1/system/restore',
        payload: backup,
      })
    ).json<WorkspaceRestoreResult>();
    assert.equal(secondRestore.platformsSkipped, 2);
  });
});
