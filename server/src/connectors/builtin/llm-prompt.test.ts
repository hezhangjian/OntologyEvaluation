import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  ConnectorId,
  LlmProvider,
  type Dataset,
  type Platform,
  type Report,
  type Task,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../app.js';
import { uploadDatasetDocument } from '../../datasets/document-store.js';

describe('llm-prompt built-in connector', () => {
  let app: FastifyInstance;
  let mockLlmServer: Server;
  let mockLlmBaseUrl: string;

  beforeEach(async () => {
    mockLlmServer = createServer((req, res) => {
      if (req.url?.endsWith('/models')) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ data: [{ id: 'mock-doubao' }] }));
        return;
      }

      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
          messages?: Array<{ role: string; content: string }>;
        };
        const userText =
          body.messages?.find((m) => m.role === 'user')?.content ?? '';

        res.writeHead(200, { 'Content-Type': 'application/json' });

        if (userText.includes('Construct a complete domain ontology in JSON')) {
          const ontologyPayload = {
            ontologyName: 'SupplyTermsOntology',
            domainSummary: 'Models OEM supply orders, parties, and quality terms.',
            classes: [
              {
                id: 'Party',
                label: '合同方',
                description: 'Contracting party',
              },
              {
                id: 'Buyer',
                label: '买方',
                parentId: 'Party',
                description: 'OEM purchaser',
                sourceRef: 'Clause 1.1',
              },
              {
                id: 'PurchaseOrder',
                label: '采购订单',
                description: 'Binding purchase order',
                sourceRef: 'Clause 1.3',
              },
            ],
            attributes: [
              {
                id: 'terminationNoticeDays',
                label: '终止提前通知天数',
                domain: 'PurchaseOrder',
                dataType: 'integer',
                required: true,
                constraint: '>= 120 days written notice',
                description: 'Seller must notify Buyer 120 days in advance.',
              },
            ],
            relations: [
              {
                id: 'issuesOrder',
                label: '发出订单',
                domain: 'Buyer',
                range: 'PurchaseOrder',
                cardinality: '1:N',
                description: 'Buyer issues purchase orders.',
              },
            ],
          };
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: { content: JSON.stringify(ontologyPayload) },
                },
              ],
            }),
          );
          return;
        }

        if (userText.includes('### Generated Ontology (OWL/Turtle)')) {
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    content: '提前至少 120 天书面通知买方。',
                  },
                },
              ],
            }),
          );
          return;
        }

        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: '未提供具体合同条款，通常视双方约定而定。',
                },
              },
            ],
          }),
        );
      });
    });

    await new Promise<void>((resolve) =>
      mockLlmServer.listen(0, '127.0.0.1', () => resolve()),
    );
    const port = (mockLlmServer.address() as AddressInfo).port;
    mockLlmBaseUrl = `http://127.0.0.1:${port}/v1`;

    app = await buildApp({ dbPath: ':memory:' });
  });

  afterEach(async () => {
    await new Promise<void>((resolve) =>
      mockLlmServer.close(() => resolve()),
    );
    await app.close();
  });

  it('compiles local prompt IR to Turtle and generates an ontology-grounded evaluation report', async () => {
    // Configure workspace evaluator LLM (using text judge mode for deterministic test)
    const llmRes = await app.inject({
      method: 'PUT',
      url: '/api/v1/settings/llm',
      payload: {
        provider: LlmProvider['openai-compatible'],
        baseUrl: mockLlmBaseUrl,
        model: 'mock-evaluator',
        apiKey: 'test-key',
      },
    });
    assert.equal(llmRes.statusCode, 200);

    const dsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/datasets',
      payload: { name: 'OEM Terms', description: 'Contract clauses' },
    });
    assert.equal(dsRes.statusCode, 201);
    const dataset = dsRes.json<Dataset>();

    await uploadDatasetDocument(app.db, app.storageDir, dataset.id!, {
      fileName: 'terms.md',
      mimeType: 'text/markdown',
      stream: Readable.from(
        Buffer.from(
          '# 采购条款\n1.3 若订单未载明终止日期，卖方必须提前至少120天书面通知买方。',
          'utf8',
        ),
      ),
    });

    const qaRes = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${dataset.id}/qa-pairs`,
      payload: {
        question: '若订单未载明终止日期，卖方终止订单需提前多少天书面通知？',
        answer: '提前至少 120 天书面通知买方。',
      },
    });
    assert.equal(qaRes.statusCode, 201);

    const platRes = await app.inject({
      method: 'POST',
      url: '/api/v1/platforms',
      payload: {
        name: 'Doubao Prompt Baseline',
        connectorId: ConnectorId['llm-prompt'],
        llmPromptConfig: {
          provider: LlmProvider['openai-compatible'],
          baseUrl: mockLlmBaseUrl,
          model: 'mock-doubao',
          apiKey: 'secret-ark-key-9999',
          temperature: 0.1,
          timeoutSeconds: 60,
        },
      },
    });
    assert.equal(platRes.statusCode, 201);
    const platform = platRes.json<Platform>();
    assert.equal(platform.llmPromptConfig?.apiKeyConfigured, true);
    assert.equal(platform.llmPromptConfig?.apiKeyMasked, 'secr****9999');

    const testConnRes = await app.inject({
      method: 'POST',
      url: `/api/v1/platforms/${platform.id}/connection-tests`,
    });
    assert.equal(testConnRes.statusCode, 200);
    assert.equal(testConnRes.json<{ ok: boolean }>().ok, true);

    const taskRes = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      payload: {
        name: 'OEM · Doubao Baseline',
        datasetId: dataset.id,
        platformId: platform.id,
        autoStart: true,
      },
    });
    assert.equal(taskRes.statusCode, 201);
    const startedTask = taskRes.json<Task>();

    let finishedTask = startedTask;
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline) {
      const poll = await app.inject({
        method: 'GET',
        url: `/api/v1/tasks/${startedTask.id}`,
      });
      finishedTask = poll.json<Task>();
      if (
        finishedTask.status === 'completed' ||
        finishedTask.status === 'failed'
      ) {
        break;
      }
      await new Promise((r) => setTimeout(r, 20));
    }

    assert.equal(finishedTask.status, 'completed', finishedTask.errorMessage ?? '');
    assert.ok(finishedTask.reportId);

    const rptRes = await app.inject({
      method: 'GET',
      url: `/api/v1/reports/${finishedTask.reportId}`,
    });
    assert.equal(rptRes.statusCode, 200);
    const report = rptRes.json<Report>();
    assert.equal(report.ontologyFileName, 'SupplyTermsOntology.ttl');
    assert.match(report.ontologyText ?? '', /:PurchaseOrder a owl:Class/);
    assert.match(report.ontologyText ?? '', /:terminationNoticeDays a owl:DatatypeProperty/);
    assert.match(report.modelingSummary ?? '', /Modeled 3 classes/);
    assert.equal(report.items?.length, 1);
    assert.equal(report.summary?.afterCorrectCount, 1);
    assert.ok((report.summary?.accuracyDelta ?? 0) > 0);
  });
});
