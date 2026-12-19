import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  configureApiClient,
  createDataset,
  createPlatform,
  createReport,
  getDataset,
  getJudgeSettings,
  getLlmSettings,
  getReport,
  importDatasetQaPairs,
  regradeReport,
  testJudgeSettings,
  testPlatformConnection,
  updateJudgeSettings,
  updateLlmSettings,
  uploadDatasetDocument,
} from '@ontology-evaluation/api/client';
import { ConnectorId, LlmProvider } from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';

const REPO_ROOT = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

describe('OntologyEvaluation full-lifecycle E2E across datasets, connectors, MCP, and Blind LLM Judge', () => {
  let tempDir = '';
  let dbPath = '';
  let storageDir = '';
  let app: FastifyInstance;
  let serverUrl = '';
  let datasetId = '';

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), 'oe-e2e-'));
    dbPath = join(tempDir, 'test.sqlite');
    storageDir = join(tempDir, 'storage');

    app = await buildApp({ dbPath, storageDir, logger: false });
    serverUrl = await app.listen({ port: 0, host: '127.0.0.1' });
    configureApiClient({ baseUrl: serverUrl });
  });

  after(async () => {
    await app.close();
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('uploads source CSV documents and imports evaluation QA pairs', async () => {
    const ds = await createDataset({
      name: 'sales-orders-demo',
      description: 'Cross-table customer and order dataset',
    });
    assert.ok(ds.id);
    datasetId = ds.id;

    const customersBuf = readFileSync(
      join(REPO_ROOT, 'examples/sample-data/customers.csv'),
    );
    const ordersBuf = readFileSync(
      join(REPO_ROOT, 'examples/sample-data/orders.csv'),
    );
    const questionsBuf = readFileSync(
      join(REPO_ROOT, 'examples/sample-data/questions.csv'),
    );

    const doc1 = await uploadDatasetDocument(datasetId, {
      file: new File([customersBuf], 'customers.csv', { type: 'text/csv' }),
    });
    assert.ok(doc1.id);

    const doc2 = await uploadDatasetDocument(datasetId, {
      file: new File([ordersBuf], 'orders.csv', { type: 'text/csv' }),
    });
    assert.ok(doc2.id);

    const imported = await importDatasetQaPairs(datasetId, {
      file: new File([questionsBuf], 'questions.csv', { type: 'text/csv' }),
      mode: 'replace',
    });
    assert.equal(imported.importedCount, 4);

    const refreshed = await getDataset(datasetId);
    assert.equal(refreshed.documentCount, 2);
    assert.equal(refreshed.qaPairCount, 4);
  });

  it('probes built-in HTTP mock connectors via platform connection tests', async () => {
    const plat = await createPlatform({
      name: 'demo-http-sync',
      connectorId: ConnectorId.http,
      httpConfig: {
        protocol: 'sync',
        baseUrl: `${serverUrl}/mock/http-sync`,
      },
    });
    assert.ok(plat.id);

    const conn = await testPlatformConnection(plat.id);
    assert.equal(conn.ok, true);
  });

  it('runs Streamable HTTP MCP (/mcp) and Stdio MCP subprocess (pnpm --silent mcp -> write_report)', async () => {
    const initRes = await fetch(`${serverUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'test-agent', version: '1.0.0' },
        },
      }),
    });
    assert.equal(initRes.status, 200);
    const sessionId = initRes.headers.get('mcp-session-id');
    assert.ok(sessionId);

    const callRes = await fetch(`${serverUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Mcp-Session-Id': sessionId,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'write_report',
          arguments: {
            name: 'MCP直写本体评测报告',
            platformName: 'DataArts Ontology MCP',
            connectorId: 'dataarts',
            modelingSummary: 'Extracted Customer and Order concepts',
            items: [
              {
                question: '订单O101所属大区是什么？',
                answer: '华东大区',
                beforeAnswer: '无法关联客户表',
                afterAnswer: '华东大区',
              },
              {
                question: '订单O102的信用等级？',
                answer: 'AA',
                beforeAnswer: '未知',
                afterAnswer: 'AA',
              },
            ],
          },
        },
      }),
    });
    assert.equal(callRes.status, 200);
    const callJson = (await callRes.json()) as {
      result?: {
        isError?: boolean;
        structuredContent?: {
          reportId?: string;
          summary?: {
            beforeAccuracy?: number;
            afterAccuracy?: number;
            accuracyDelta?: number;
          };
        };
      };
    };
    assert.notEqual(callJson.result?.isError, true);
    const writtenId = callJson.result?.structuredContent?.reportId;
    assert.ok(writtenId);
    assert.equal(
      callJson.result?.structuredContent?.summary?.beforeAccuracy,
      0,
    );
    assert.equal(callJson.result?.structuredContent?.summary?.afterAccuracy, 1);

    const persisted = await getReport(writtenId);
    assert.equal(persisted.sourceType, 'mcp');
    assert.equal(persisted.connectorId, 'dataarts');
    assert.equal(persisted.items?.length, 2);

    // Also test Stdio MCP subprocess via pnpm --silent mcp sharing the same SQLite DB
    const child = spawn('pnpm', ['--silent', '--dir', REPO_ROOT, 'mcp'], {
      env: {
        ...process.env,
        OE_DB_PATH: dbPath,
        OE_STORAGE_DIR: storageDir,
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const lines: string[] = [];
    let stdoutBuf = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8');
      let nl = stdoutBuf.indexOf('\n');
      while (nl !== -1) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (line) lines.push(line);
        nl = stdoutBuf.indexOf('\n');
      }
    });

    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2024-11-05' },
      })}\n`,
    );
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      })}\n`,
    );
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'write_report',
          arguments: {
            name: 'Stdio-MCP报告',
            datasetId,
            platformName: 'Stdio Agent',
            items: [
              {
                question: '订单O101的客户名称是什么？',
                beforeAnswer: '星海电子',
                afterAnswer: '星海电子',
              },
              {
                question: '订单O101所属大区是什么？',
                beforeAnswer: '未知',
                afterAnswer: '华东大区',
              },
              {
                question: '订单O102对应的客户信用等级是什么？',
                beforeAnswer: '未知',
                afterAnswer: 'AA',
              },
              {
                question: '订单O103的amount是多少？',
                beforeAnswer: '未知',
                afterAnswer: '215000',
              },
            ],
          },
        },
      })}\n`,
    );
    child.stdin.end();

    const exitCode = await new Promise<number | null>((resolveExit) => {
      child.on('close', (code) => resolveExit(code));
    });
    assert.equal(exitCode, 0);
    assert.equal(lines.length, 2);

    const writeResp = JSON.parse(lines[1]!) as {
      id: number;
      result?: {
        structuredContent?: {
          reportId?: string;
          summary?: { beforeAccuracy?: number; afterAccuracy?: number };
        };
      };
    };
    assert.equal(writeResp.id, 2);
    const stdioReportId = writeResp.result?.structuredContent?.reportId;
    assert.ok(stdioReportId);
    assert.equal(
      writeResp.result?.structuredContent?.summary?.beforeAccuracy,
      0.25,
    );
    assert.equal(
      writeResp.result?.structuredContent?.summary?.afterAccuracy,
      1,
    );

    const visibleInServer = await getReport(stdioReportId);
    assert.equal(visibleInServer.platformName, 'Stdio Agent');
    assert.equal(visibleInServer.summary?.improvedCount, 3);
  });

  it('supports Blind LLM-as-Judge config, connection test, semantic grading, and report regrade', async () => {
    let lastAuthHeader = '';
    const mockLlmServer: Server = createServer((req, res) => {
      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        lastAuthHeader = String(req.headers.authorization ?? '');
        const chunks: Buffer[] = [];
        req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        req.on('end', () => {
          const bodyText = Buffer.concat(chunks).toString('utf8');
          const isPairPrompt = bodyText.includes('responseA');
          let content: string;
          if (isPairPrompt) {
            const parsedReq = JSON.parse(bodyText) as {
              messages?: Array<{ content: string }>;
            };
            const userPrompt = parsedReq.messages?.[1]?.content ?? '';
            const lineA =
              userPrompt.match(
                /Candidate Answer A \(responseA\):\s*(.+)/,
              )?.[1] ?? '';
            const aHasAllFive =
              lineA.includes('a123132') && lineA.includes('aaa3');
            const goodGrade = {
              status: 'correct',
              score: 1,
              reason: 'All five core attributes matched semantically.',
            };
            const badGrade = {
              status: 'wrong',
              score: 0.2,
              reason: 'Baseline mentions only two attributes.',
            };
            content = JSON.stringify({
              responseA: aHasAllFive ? goodGrade : badGrade,
              responseB: aHasAllFive ? badGrade : goodGrade,
            });
          } else {
            content = JSON.stringify({
              status: 'correct',
              score: 1,
              reason: 'Sample semantic equivalence confirmed.',
            });
          }

          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              choices: [{ message: { content } }],
            }),
          );
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });

    await new Promise<void>((resolveListen) => {
      mockLlmServer.listen(0, '127.0.0.1', () => resolveListen());
    });

    try {
      const addr = mockLlmServer.address();
      assert.ok(addr && typeof addr === 'object');
      const mockApiBase = `http://127.0.0.1:${addr.port}/v1`;

      const textReport = await createReport({
        name: '属性列举文本匹配报告',
        platformName: 'Test Platform',
        items: [
          {
            question: '该对象类型包含哪些属性？',
            answer:
              'aaa(string)、a123132(string)、id(string)、aa2(string)、aaa3(string)',
            beforeAnswer: '原始文档草稿中只提到了 aaa、aa2。',
            afterAnswer:
              '本体中该对象类型列出的属性有：aaa、a123132、id、aa2、aaa3。原始文档草稿中实际列出的属性为：aaa、aa2、aaa3。',
          },
        ],
      });
      assert.ok(textReport.id);
      assert.equal(textReport.summary?.judgeMode, 'text');
      assert.equal(textReport.items?.[0]?.afterStatus, 'wrong');

      const updatedLlm = await updateLlmSettings({
        provider: LlmProvider['openai-compatible'],
        baseUrl: mockApiBase,
        apiKey: 'sk-live-secret-key-556677',
        model: 'mock-judge-e2e',
        temperature: 0,
        timeoutSeconds: 30,
      });
      assert.equal(updatedLlm.apiKeyConfigured, true);
      assert.equal(JSON.stringify(updatedLlm).includes('secret-key'), false);

      const fetchedLlm = await getLlmSettings();
      assert.equal(JSON.stringify(fetchedLlm).includes('secret-key'), false);

      const enabledJudge = await updateJudgeSettings({ enabled: true });
      assert.equal(enabledJudge.enabled, true);
      assert.equal((await getJudgeSettings()).enabled, true);

      const testRes = await testJudgeSettings();
      assert.equal(testRes.ok, true);
      assert.equal(testRes.sampleStatus, 'correct');
      assert.equal(lastAuthHeader, 'Bearer sk-live-secret-key-556677');

      const regraded = await regradeReport(textReport.id, {});
      assert.equal(regraded.summary?.judgeMode, 'llm');
      assert.equal(regraded.items?.[0]?.beforeStatus, 'wrong');
      assert.equal(regraded.items?.[0]?.afterStatus, 'correct');
      assert.equal(regraded.items?.[0]?.change, 'improved');
      assert.equal(regraded.items?.[0]?.judgeModel, 'mock-judge-e2e');
      assert.ok(
        regraded.items?.[0]?.afterReason?.includes('All five core attributes'),
      );
      assert.equal(regraded.summary?.afterAccuracy, 1);

      const directLlmReport = await createReport({
        name: 'LLM直接判分报告',
        platformName: 'Test Platform',
        items: [
          {
            question: '该对象类型包含哪些属性？',
            answer:
              'aaa(string)、a123132(string)、id(string)、aa2(string)、aaa3(string)',
            beforeAnswer: '仅提到 aaa。',
            afterAnswer:
              '本体中该对象类型列出的属性有：aaa、a123132、id、aa2、aaa3。',
          },
        ],
      });
      assert.equal(directLlmReport.summary?.judgeMode, 'llm');
      assert.equal(directLlmReport.items?.[0]?.afterStatus, 'correct');
    } finally {
      await updateJudgeSettings({ enabled: false });
      await new Promise<void>((resolveClose) =>
        mockLlmServer.close(() => resolveClose()),
      );
    }
  });
});
