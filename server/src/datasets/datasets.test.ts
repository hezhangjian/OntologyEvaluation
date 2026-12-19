import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  DataSourceType,
  type BatchDeleteDatasetQaPairsResp,
  type BatchUpdateDatasetQaPairsResp,
  type DataSource,
  type Dataset,
  type DatasetBundle,
  type DatasetDocument,
  type DatasetDocumentPage,
  type DatasetPage,
  type DatasetQaPair,
  type DatasetQaPairPage,
  type DatasetSnapshot,
  type DatasetSnapshotPage,
  type DatasetTable,
  type DatasetTableList,
  type DatasetTablePage,
  type GenerateDatasetQaPairsResp,
  type ImportDatasetQaPairsResp,
  type SynthesizeDatasetOntologyDraftResp,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';

function buildMultipartPayload(
  parts: ReadonlyArray<
    | { name: string; value: string }
    | { name: string; fileName: string; contentType: string; content: Buffer }
  >,
): { boundary: string; body: Buffer } {
  const boundary = '----oeTestBoundary9f8e7d6c5b4a';
  const buffers: Buffer[] = [];

  for (const part of parts) {
    buffers.push(Buffer.from(`--${boundary}\r\n`, 'utf8'));
    if ('fileName' in part) {
      buffers.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${part.name}"; filename="${part.fileName}"\r\nContent-Type: ${part.contentType}\r\n\r\n`,
          'utf8',
        ),
      );
      buffers.push(part.content);
      buffers.push(Buffer.from('\r\n', 'utf8'));
    } else {
      buffers.push(
        Buffer.from(
          `Content-Disposition: form-data; name="${part.name}"\r\n\r\n${part.value}\r\n`,
          'utf8',
        ),
      );
    }
  }

  buffers.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return { boundary, body: Buffer.concat(buffers) };
}

describe('Dataset documents and QA pairs API', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await buildApp({ dbPath: ':memory:' });
  });

  afterEach(async () => {
    await app.close();
  });

  it('manages dataset documents on disk by documentId and enforces unique file names', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/datasets',
      payload: { name: 'Weld Benchmark', description: 'SMT-03 corpus' },
    });
    assert.equal(createRes.statusCode, 201);
    const created = createRes.json<Dataset>();
    assert.ok(created.id);
    assert.equal(created.documentCount, 0);
    assert.equal(created.qaPairCount, 0);

    const longChineseFileName = `${'工业制造产线焊接异常调查报告_'.repeat(8)}终版.md`;
    const fileBytes = Buffer.from('# X200 Weld Report\nLine: SMT-03\n', 'utf8');
    const expectedSha256 = createHash('sha256').update(fileBytes).digest('hex');

    const uploadPayload = buildMultipartPayload([
      {
        name: 'file',
        fileName: longChineseFileName,
        contentType: 'text/markdown',
        content: fileBytes,
      },
    ]);

    const uploadRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${created.id}/documents`,
      headers: {
        'content-type': `multipart/form-data; boundary=${uploadPayload.boundary}`,
      },
      payload: uploadPayload.body,
    });
    assert.equal(uploadRes.statusCode, 201);
    const doc = uploadRes.json<DatasetDocument>();
    assert.ok(doc.id?.startsWith('doc_'));
    assert.equal(doc.fileName, longChineseFileName);
    assert.equal(doc.mimeType, 'text/markdown');
    assert.equal(doc.sizeBytes, fileBytes.byteLength);
    assert.equal(doc.sha256, expectedSha256);

    const diskPath = path.join(
      app.storageDir,
      'dataset',
      created.id,
      'documents',
      doc.id!,
    );
    assert.equal(existsSync(diskPath), true);

    // Duplicate upload in the same dataset must return 409 without clobbering existing file
    const duplicatePayload = buildMultipartPayload([
      {
        name: 'file',
        fileName: longChineseFileName,
        contentType: 'text/markdown',
        content: Buffer.from('different content', 'utf8'),
      },
    ]);
    const dupRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${created.id}/documents`,
      headers: {
        'content-type': `multipart/form-data; boundary=${duplicatePayload.boundary}`,
      },
      payload: duplicatePayload.body,
    });
    assert.equal(dupRes.statusCode, 409);

    // Download must return the original unaltered bytes
    const downloadRes = await app.inject({
      method: 'GET',
      url: `/api/v1/datasets/${created.id}/documents/${doc.id}/content`,
    });
    assert.equal(downloadRes.statusCode, 200);
    assert.deepEqual(downloadRes.rawPayload, fileBytes);

    // Dataset list and get must report documentCount = 1
    const listRes = await app.inject({
      method: 'GET',
      url: '/api/v1/datasets',
    });
    assert.equal(listRes.statusCode, 200);
    const page = listRes.json<DatasetPage>();
    assert.equal(page.items?.[0]?.documentCount, 1);

    const docListRes = await app.inject({
      method: 'GET',
      url: `/api/v1/datasets/${created.id}/documents`,
    });
    assert.equal(docListRes.statusCode, 200);
    const docPage = docListRes.json<DatasetDocumentPage>();
    assert.equal(docPage.total, 1);
    assert.equal(docPage.items?.[0]?.id, doc.id);

    // Delete single document removes file on disk
    const deleteDocRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/datasets/${created.id}/documents/${doc.id}`,
    });
    assert.equal(deleteDocRes.statusCode, 204);
    assert.equal(existsSync(diskPath), false);
  });

  it('supports QA pair CRUD, strict CSV/JSON/JSONL imports, and cascades dataset deletion', async () => {
    const dsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/datasets',
      payload: { name: 'QA Suite' },
    });
    const ds = dsRes.json<Dataset>();
    assert.ok(ds.id);

    // Upload a document to also verify dataset deletion cleans up storage directory
    const docPayload = buildMultipartPayload([
      {
        name: 'file',
        fileName: 'notes.txt',
        contentType: 'text/plain',
        content: Buffer.from('reference notes', 'utf8'),
      },
    ]);
    await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${ds.id}/documents`,
      headers: {
        'content-type': `multipart/form-data; boundary=${docPayload.boundary}`,
      },
      payload: docPayload.body,
    });

    // Single QA pair CRUD
    const createQaRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${ds.id}/qa-pairs`,
      payload: {
        question: 'Which production line was inspected?',
        answer: 'SMT-03',
      },
    });
    assert.equal(createQaRes.statusCode, 201);
    const qa1 = createQaRes.json<DatasetQaPair>();
    assert.ok(qa1.id?.startsWith('qa_'));

    const patchQaRes = await app.inject({
      method: 'PATCH',
      url: `/api/v1/datasets/${ds.id}/qa-pairs/${qa1.id}`,
      payload: { answer: 'Line SMT-03' },
    });
    assert.equal(patchQaRes.statusCode, 200);
    assert.equal(patchQaRes.json<DatasetQaPair>().answer, 'Line SMT-03');

    // Reject legacy CSV header aliases (zero compatibility mode)
    const legacyCsv = buildMultipartPayload([
      {
        name: 'file',
        fileName: 'legacy.csv',
        contentType: 'text/csv',
        content: Buffer.from('question,expected_answer\nQ1,A1\n', 'utf8'),
      },
    ]);
    const legacyRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${ds.id}/qa-pairs/import`,
      headers: {
        'content-type': `multipart/form-data; boundary=${legacyCsv.boundary}`,
      },
      payload: legacyCsv.body,
    });
    assert.equal(legacyRes.statusCode, 400);

    // Import strict CSV in append mode (with RFC 4180 quotes and field 'mode' placed AFTER 'file')
    const validCsv = buildMultipartPayload([
      {
        name: 'file',
        fileName: 'batch.csv',
        contentType: 'text/csv',
        content: Buffer.from(
          'question,answer\n"Q2, multiline\nprompt","A2 ""quoted"""\nQ3,A3\n',
          'utf8',
        ),
      },
      { name: 'mode', value: 'append' },
    ]);
    const csvImportRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${ds.id}/qa-pairs/import`,
      headers: {
        'content-type': `multipart/form-data; boundary=${validCsv.boundary}`,
      },
      payload: validCsv.body,
    });
    assert.equal(csvImportRes.statusCode, 200);
    assert.equal(
      csvImportRes.json<ImportDatasetQaPairsResp>().importedCount,
      2,
    );

    const listAfterAppend = await app.inject({
      method: 'GET',
      url: `/api/v1/datasets/${ds.id}/qa-pairs`,
    });
    const appendPage = listAfterAppend.json<DatasetQaPairPage>();
    assert.equal(appendPage.total, 3);
    assert.deepEqual(
      appendPage.items?.map((item) => item.answer),
      ['Line SMT-03', 'A2 "quoted"', 'A3'],
    );

    // Import JSONL in replace mode
    const jsonlPayload = buildMultipartPayload([
      {
        name: 'file',
        fileName: 'replace.jsonl',
        contentType: 'application/x-ndjson',
        content: Buffer.from(
          '{"question":"First?","answer":"One"}\n{"question":"Second?","answer":"Two"}\n',
          'utf8',
        ),
      },
      { name: 'mode', value: 'replace' },
    ]);
    const replaceRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${ds.id}/qa-pairs/import`,
      headers: {
        'content-type': `multipart/form-data; boundary=${jsonlPayload.boundary}`,
      },
      payload: jsonlPayload.body,
    });
    assert.equal(replaceRes.statusCode, 200);
    assert.equal(replaceRes.json<ImportDatasetQaPairsResp>().importedCount, 2);

    const dsDetailRes = await app.inject({
      method: 'GET',
      url: `/api/v1/datasets/${ds.id}`,
    });
    const refreshedDs = dsDetailRes.json<Dataset>();
    assert.equal(refreshedDs.documentCount, 1);
    assert.equal(refreshedDs.qaPairCount, 2);

    const datasetStorageDir = path.join(app.storageDir, 'dataset', ds.id);
    assert.equal(existsSync(datasetStorageDir), true);

    // Deleting the dataset cascades DB records and removes its storage folder
    const delDsRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/datasets/${ds.id}`,
    });
    assert.equal(delDsRes.statusCode, 204);
    assert.equal(existsSync(datasetStorageDir), false);
  });

  it('supports JSON array import, rolls back invalid imports atomically, and enforces 404s', async () => {
    const missingDocRes = await app.inject({
      method: 'GET',
      url: '/api/v1/datasets/ds_missing/documents',
    });
    assert.equal(missingDocRes.statusCode, 404);

    const missingQaRes = await app.inject({
      method: 'GET',
      url: '/api/v1/datasets/ds_missing/qa-pairs',
    });
    assert.equal(missingQaRes.statusCode, 404);

    const dsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/datasets',
      payload: { name: 'JSON Import Test' },
    });
    const ds = dsRes.json<Dataset>();
    assert.ok(ds.id);

    const jsonPayload = buildMultipartPayload([
      {
        name: 'file',
        fileName: 'items.json',
        contentType: 'application/json',
        content: Buffer.from(
          JSON.stringify([
            { question: 'Q-A', answer: 'A-A' },
            { question: 'Q-B', answer: 'A-B' },
            { question: 'Q-C', answer: 'A-C' },
          ]),
          'utf8',
        ),
      },
    ]);
    const importRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${ds.id}/qa-pairs/import`,
      headers: {
        'content-type': `multipart/form-data; boundary=${jsonPayload.boundary}`,
      },
      payload: jsonPayload.body,
    });
    assert.equal(importRes.statusCode, 200);
    assert.equal(importRes.json<ImportDatasetQaPairsResp>().importedCount, 3);

    // Invalid replace import must fail with 400 and preserve existing 3 QA pairs
    const invalidReplace = buildMultipartPayload([
      {
        name: 'file',
        fileName: 'broken.json',
        contentType: 'application/json',
        content: Buffer.from(
          JSON.stringify([
            { question: 'Valid Q', answer: 'Valid A' },
            { question: 'Missing Answer', answer: '   ' },
          ]),
          'utf8',
        ),
      },
      { name: 'mode', value: 'replace' },
    ]);
    const brokenRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${ds.id}/qa-pairs/import`,
      headers: {
        'content-type': `multipart/form-data; boundary=${invalidReplace.boundary}`,
      },
      payload: invalidReplace.body,
    });
    assert.equal(brokenRes.statusCode, 400);

    // Pagination check
    const page1Res = await app.inject({
      method: 'GET',
      url: `/api/v1/datasets/${ds.id}/qa-pairs?limit=2&offset=0`,
    });
    assert.equal(page1Res.statusCode, 200);
    const page1 = page1Res.json<DatasetQaPairPage>();
    assert.equal(page1.total, 3);
    assert.equal(page1.items?.length, 2);
    assert.deepEqual(
      page1.items?.map((item) => item.question),
      ['Q-A', 'Q-B'],
    );
  });

  it('binds tables from data sources, prevents duplicates, blocks deleting referenced data sources, and cascades on dataset deletion', async () => {
    const srcRes = await app.inject({
      method: 'POST',
      url: '/api/v1/data-sources',
      payload: {
        name: 'Sales PG',
        type: DataSourceType.postgresql,
        postgresqlConfig: {
          host: 'localhost',
          database: 'sales_db',
          username: 'postgres',
        },
      },
    });
    assert.equal(srcRes.statusCode, 201);
    const source = srcRes.json<DataSource>();
    assert.ok(source.id);

    const dsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/datasets',
      payload: { name: 'Sales Eval' },
    });
    assert.equal(dsRes.statusCode, 201);
    const createdDs = dsRes.json<Dataset>();
    assert.ok(createdDs.id);
    assert.equal(createdDs.tableCount, 0);

    const addTablesRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${createdDs.id}/tables`,
      payload: {
        dataSourceId: source.id,
        tables: [
          {
            schemaName: 'public',
            tableName: 'customer',
          },
          {
            schemaName: 'public',
            tableName: 'order_summary',
          },
        ],
      },
    });
    assert.equal(addTablesRes.statusCode, 201);
    const addedList = addTablesRes.json<DatasetTableList>();
    assert.equal(addedList.items?.length, 2);
    const firstTable = addedList.items?.[0];
    assert.ok(firstTable?.id?.startsWith('tbl_'));
    assert.equal(firstTable?.dataSourceName, 'Sales PG');
    assert.equal(firstTable?.schemaName, 'public');
    assert.equal(firstTable?.tableName, 'customer');

    // Dataset summary reflects tableCount = 2
    const getDsRes = await app.inject({
      method: 'GET',
      url: `/api/v1/datasets/${createdDs.id}`,
    });
    assert.equal(getDsRes.json<Dataset>().tableCount, 2);

    // Duplicate table binding returns 409 Conflict atomically
    const dupRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${createdDs.id}/tables`,
      payload: {
        dataSourceId: source.id,
        tables: [
          {
            schemaName: 'public',
            tableName: 'new_table',
          },
          {
            schemaName: 'public',
            tableName: 'customer',
          },
        ],
      },
    });
    assert.equal(dupRes.statusCode, 409);

    // Renaming the DataSource updates dataSourceName returned by dataset tables
    await app.inject({
      method: 'PATCH',
      url: `/api/v1/data-sources/${source.id}`,
      payload: { name: 'Sales PG Primary' },
    });

    const listTablesRes = await app.inject({
      method: 'GET',
      url: `/api/v1/datasets/${createdDs.id}/tables`,
    });
    assert.equal(listTablesRes.statusCode, 200);
    const tablePage = listTablesRes.json<DatasetTablePage>();
    assert.equal(tablePage.total, 2);
    assert.equal(tablePage.items?.[0]?.dataSourceName, 'Sales PG Primary');
    assert.deepEqual(
      tablePage.items?.map((item) => item.tableName),
      ['customer', 'order_summary'],
    );

    const singleTableRes = await app.inject({
      method: 'GET',
      url: `/api/v1/datasets/${createdDs.id}/tables/${firstTable?.id}`,
    });
    assert.equal(singleTableRes.statusCode, 200);
    assert.equal(singleTableRes.json<DatasetTable>().tableName, 'customer');

    // Deleting an in-use DataSource must return 409 Conflict
    const blockedDeleteSource = await app.inject({
      method: 'DELETE',
      url: `/api/v1/data-sources/${source.id}`,
    });
    assert.equal(blockedDeleteSource.statusCode, 409);

    // Removing one table updates count to 1
    const removeOneRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/datasets/${createdDs.id}/tables/${firstTable?.id}`,
    });
    assert.equal(removeOneRes.statusCode, 204);

    // Deleting the Dataset cascades dataset_table rows, unblocking DataSource deletion
    const deleteDsRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/datasets/${createdDs.id}`,
    });
    assert.equal(deleteDsRes.statusCode, 204);

    const unblockedDeleteSource = await app.inject({
      method: 'DELETE',
      url: `/api/v1/data-sources/${source.id}`,
    });
    assert.equal(unblockedDeleteSource.statusCode, 204);
  });

  it('infers canonical MIME types for office and pdf documents on upload', async () => {
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/v1/datasets',
      payload: { name: 'Office Docs' },
    });
    assert.equal(createRes.statusCode, 201);
    const dataset = createRes.json<Dataset>();
    assert.ok(dataset.id);

    const samples = [
      {
        fileName: 'spec.docx',
        expectedMime:
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      },
      {
        fileName: 'metrics.xlsx',
        expectedMime:
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
      {
        fileName: 'deck.pptx',
        expectedMime:
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      },
      {
        fileName: 'manual.pdf',
        expectedMime: 'application/pdf',
      },
    ];

    const datasetId = dataset.id;

    for (const sample of samples) {
      const uploadPayload = buildMultipartPayload([
        {
          name: 'file',
          fileName: sample.fileName,
          contentType: 'application/octet-stream',
          content: Buffer.from(`dummy-${sample.fileName}`, 'utf8'),
        },
      ]);
      const uploadRes = await app.inject({
        method: 'POST',
        url: `/api/v1/datasets/${datasetId}/documents`,
        headers: {
          'content-type': `multipart/form-data; boundary=${uploadPayload.boundary}`,
        },
        payload: uploadPayload.body,
      });
      assert.equal(uploadRes.statusCode, 201);
      const uploaded = uploadRes.json<DatasetDocument>();
      assert.equal(uploaded.mimeType, sample.expectedMime);
    }
  });

  it('seeds all 6 sample templates, exports/imports portable bundles, clones, and searches datasets', async () => {
    for (const template of [
      'sales_orders',
      'x200_weld',
      'supply_chain',
      'healthcare_clinical',
      'financial_risk',
      'data_governance',
    ] as const) {
      const sampleRes = await app.inject({
        method: 'POST',
        url: '/api/v1/datasets/samples',
        payload: { template },
      });
      assert.equal(sampleRes.statusCode, 201);
      const seeded = sampleRes.json<Dataset>();
      assert.ok((seeded.documentCount ?? 0) >= 2);
      assert.ok((seeded.qaPairCount ?? 0) >= 5);
    }

    const searchRes = await app.inject({
      method: 'GET',
      url: '/api/v1/datasets?q=governance',
    });
    assert.equal(searchRes.statusCode, 200);
    const searchPage = searchRes.json<DatasetPage>();
    assert.equal(searchPage.total, 1);
    const govId = searchPage.items?.[0]?.id!;

    // Export bundle and re-import into a fresh dataset
    const bundleRes = await app.inject({
      method: 'GET',
      url: `/api/v1/datasets/${govId}/bundle`,
    });
    assert.equal(bundleRes.statusCode, 200);
    const bundle = bundleRes.json<DatasetBundle>();
    assert.equal(bundle.documents?.length, 3);
    assert.equal(bundle.qaPairs?.length, 6);

    const importRes = await app.inject({
      method: 'POST',
      url: '/api/v1/datasets/imports',
      payload: { ...bundle, name: 'Imported Governance' },
    });
    assert.equal(importRes.statusCode, 201);
    const imported = importRes.json<Dataset>();
    assert.equal(imported.documentCount, 3);
    assert.equal(imported.qaPairCount, 6);

    // Clone dataset including disk documents and QA pairs
    const cloneRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${govId}/clones`,
      payload: { name: 'Cloned Governance' },
    });
    assert.equal(cloneRes.statusCode, 201);
    assert.equal(cloneRes.json<Dataset>().documentCount, 3);
  });

  it('supports QA pair metadata, batch update/delete, reorder, snapshots, generation, and CSV draft synthesis', async () => {
    const sampleRes = await app.inject({
      method: 'POST',
      url: '/api/v1/datasets/samples',
      payload: { template: 'sales_orders' },
    });
    const ds = sampleRes.json<Dataset>();
    const dsId = ds.id!;

    // Synthesize Turtle ontology draft from CSV documents and save to dataset
    const draftRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${dsId}/ontology-drafts`,
      payload: { fileName: 'sales-draft.ttl', saveToDataset: true },
    });
    assert.equal(draftRes.statusCode, 200);
    const draft = draftRes.json<SynthesizeDatasetOntologyDraftResp>();
    assert.equal(draft.classCount, 2);
    assert.ok(draft.savedDocument?.id);

    // Generate grounded competency QA pairs (dry-run then save)
    const genRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${dsId}/generated-qa-pairs`,
      payload: { maxCount: 3, dryRun: false },
    });
    assert.equal(genRes.statusCode, 200);
    assert.ok((genRes.json<GenerateDatasetQaPairsResp>().savedCount ?? 0) >= 1);

    // Create snapshot before destructive batch edits
    const snapRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${dsId}/snapshots`,
      payload: { label: 'v1-baseline', notes: 'Before batch operations' },
    });
    assert.equal(snapRes.statusCode, 201);
    const snap = snapRes.json<DatasetSnapshot>();

    const qaPageRes = await app.inject({
      method: 'GET',
      url: `/api/v1/datasets/${dsId}/qa-pairs`,
    });
    const qaItems = qaPageRes.json<DatasetQaPairPage>().items ?? [];
    const firstId = qaItems[0]?.id!;
    const secondId = qaItems[1]?.id!;

    // Batch update metadata
    const batchUpRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${dsId}/qa-pairs/batch-update`,
      payload: {
        qaPairIds: [firstId, secondId],
        category: 'curated_join',
        difficulty: 'hard',
        tags: ['reviewed', 'v2'],
      },
    });
    assert.equal(batchUpRes.statusCode, 200);
    assert.equal(batchUpRes.json<BatchUpdateDatasetQaPairsResp>().updatedCount, 2);

    // Atomic reorder (move secondId to front)
    const reorderRes = await app.inject({
      method: 'PUT',
      url: `/api/v1/datasets/${dsId}/qa-pairs/order`,
      payload: { qaPairIds: [secondId, firstId] },
    });
    assert.equal(reorderRes.statusCode, 204);

    const reorderedPage = await app.inject({
      method: 'GET',
      url: `/api/v1/datasets/${dsId}/qa-pairs`,
    });
    assert.equal(reorderedPage.json<DatasetQaPairPage>().items?.[0]?.id, secondId);

    // Batch delete then restore from snapshot
    const batchDelRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${dsId}/qa-pairs/batch-delete`,
      payload: { qaPairIds: [firstId, secondId] },
    });
    assert.equal(batchDelRes.statusCode, 200);
    assert.equal(batchDelRes.json<BatchDeleteDatasetQaPairsResp>().deletedCount, 2);

    const restoreRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${dsId}/snapshots/${snap.id}/restores`,
    });
    assert.equal(restoreRes.statusCode, 200);
    assert.equal(restoreRes.json<Dataset>().qaPairCount, qaItems.length);

    const snapListRes = await app.inject({
      method: 'GET',
      url: `/api/v1/datasets/${dsId}/snapshots`,
    });
    assert.equal(snapListRes.json<DatasetSnapshotPage>().total, 1);

    const delSnapRes = await app.inject({
      method: 'DELETE',
      url: `/api/v1/datasets/${dsId}/snapshots/${snap.id}`,
    });
    assert.equal(delSnapRes.statusCode, 204);
  });
});
