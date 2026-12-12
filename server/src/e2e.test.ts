import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  configureApiClient,
  createDataset,
  createEvaluation,
  createPlatform,
  createReport,
  getEvaluation,
  getEvaluationPackage,
  getJudgeSettings,
  getLlmSettings,
  getReport,
  importDatasetQuestions,
  regradeReport,
  submitEvaluationAnswers,
  testJudgeSettings,
  testPlatformConnection,
  updateJudgeSettings,
  updateLlmSettings,
  uploadDatasetFile,
  uploadEvaluationResults,
} from "@ontology-evaluation/api/client";
import { LlmProvider, type Evaluation } from "@ontology-evaluation/api/types";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { closeDb } from "./db/index.js";

const REPO_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));

async function waitForEvaluationCompletion(
  evaluationId: string,
  timeoutMs = 10_000,
): Promise<Evaluation> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const ev = await getEvaluation(evaluationId);
    if (ev.status === "completed" || ev.status === "failed") {
      return ev;
    }
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error(`Evaluation '${evaluationId}' did not finish within ${timeoutMs}ms.`);
}

describe("OntologyEvaluation E2E across all 5 R&D integration modes", () => {
  let tempDir = "";
  let app: FastifyInstance;
  let serverUrl = "";
  let datasetId = "";

  before(async () => {
    tempDir = mkdtempSync(join(tmpdir(), "oe-e2e-"));
    process.env.OE_DB_PATH = join(tempDir, "test.sqlite");

    app = await buildApp({ logger: false });
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    serverUrl = address;
    process.env.OE_SERVER_URL = serverUrl;
    configureApiClient({ baseUrl: serverUrl });
  });

  after(async () => {
    await app.close();
    closeDb();
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("uploads source CSV files and imports evaluation questions", async () => {
    const ds = await createDataset({
      name: "sales-orders-demo",
      description: "Cross-table customer and order dataset",
    });
    assert.ok(ds.id);
    datasetId = ds.id;

    const customersBuf = readFileSync(
      join(REPO_ROOT, "examples/sample-data/customers.csv"),
    );
    const ordersBuf = readFileSync(
      join(REPO_ROOT, "examples/sample-data/orders.csv"),
    );
    const questionsBuf = readFileSync(
      join(REPO_ROOT, "examples/sample-data/questions.csv"),
    );

    const f1 = await uploadDatasetFile(datasetId, {
      file: new File([customersBuf], "customers.csv", { type: "text/csv" }),
    });
    assert.ok(f1.id);

    const f2 = await uploadDatasetFile(datasetId, {
      file: new File([ordersBuf], "orders.csv", { type: "text/csv" }),
    });
    assert.ok(f2.id);

    const updated = await importDatasetQuestions(datasetId, {
      file: new File([questionsBuf], "questions.csv", { type: "text/csv" }),
      mode: "replace",
    });
    assert.equal(updated.fileCount, 2);
    assert.equal(updated.questionCount, 4);
  });

  it("runs Mode 1 (http_sync) and generates Before vs After report", async () => {
    const plat = await createPlatform({
      name: "demo-http-sync",
      integrationMode: "http_sync",
      baseUrl: `${serverUrl}/mock/http-sync`,
    });
    assert.ok(plat.id);

    const conn = await testPlatformConnection(plat.id);
    assert.equal(conn.ok, true);

    const ev = await createEvaluation({
      name: "eval-sync",
      datasetId,
      platformId: plat.id,
      autoStart: true,
    });
    assert.ok(ev.id);

    const done = await waitForEvaluationCompletion(ev.id);
    assert.equal(done.status, "completed");
    assert.ok(done.reportId);

    const rpt = await getReport(done.reportId);
    assert.equal(rpt.summary?.totalQuestions, 4);
    assert.ok((rpt.summary?.afterAccuracy ?? 0) > (rpt.summary?.beforeAccuracy ?? 0));
    assert.ok((rpt.summary?.improvedCount ?? 0) > 0);
  });

  it("runs Mode 2 (http_staged: /before -> /model -> /after)", async () => {
    const plat = await createPlatform({
      name: "demo-http-staged",
      integrationMode: "http_staged",
      baseUrl: `${serverUrl}/mock/http-staged`,
    });
    assert.ok(plat.id);

    const ev = await createEvaluation({
      name: "eval-staged",
      datasetId,
      platformId: plat.id,
      autoStart: true,
    });
    const done = await waitForEvaluationCompletion(ev.id!);
    assert.equal(done.status, "completed");
    assert.ok(done.reportId);
    assert.ok((done.afterAccuracy ?? 0) > (done.beforeAccuracy ?? 0));
  });

  it("runs Mode 3 (http_async: POST /tasks + GET /tasks/:taskId polling)", async () => {
    const plat = await createPlatform({
      name: "demo-http-async",
      integrationMode: "http_async",
      baseUrl: `${serverUrl}/mock/http-async`,
    });
    assert.ok(plat.id);

    const ev = await createEvaluation({
      name: "eval-async",
      datasetId,
      platformId: plat.id,
      autoStart: true,
    });
    const done = await waitForEvaluationCompletion(ev.id!);
    assert.equal(done.status, "completed");
    assert.ok(done.externalTaskId);
    assert.ok(done.reportId);
  });

  it("runs Mode 4 (push_api: pull package without leaked answers, push results)", async () => {
    const plat = await createPlatform({
      name: "script-push-platform",
      integrationMode: "push_api",
    });
    assert.ok(plat.id);

    const ev = await createEvaluation({
      name: "eval-push",
      datasetId,
      platformId: plat.id,
    });
    assert.equal(ev.status, "awaiting_submission");

    const pkg = await getEvaluationPackage(ev.id!);
    assert.equal(pkg.files?.length, 2);
    assert.equal(pkg.questions?.length, 4);
    // Ensure expectedAnswer is never exposed in the R&D input package
    for (const q of pkg.questions ?? []) {
      assert.equal("expectedAnswer" in q, false);
    }

    const expectedMap: Record<string, { before: string; after: string }> = {
      "订单O101的客户名称是什么？": { before: "未知", after: "星海电子" },
      "订单O101所属大区是什么？": { before: "未找到", after: "华东大区" },
      "订单O102对应的客户信用等级是什么？": { before: "AA", after: "AA" },
      "订单O103的amount是多少？": { before: "0", after: "215000" },
    };

    const submitted = await submitEvaluationAnswers(ev.id!, {
      modelingSummary: "Pushed via REST API",
      answers: (pkg.questions ?? []).map(q => ({
        questionId: q.id,
        beforeAnswer: expectedMap[q.question ?? ""]?.before ?? "",
        afterAnswer: expectedMap[q.question ?? ""]?.after ?? "",
      })),
    });

    assert.equal(submitted.status, "completed");
    assert.equal(submitted.beforeAccuracy, 0.25);
    assert.equal(submitted.afterAccuracy, 1);
    assert.equal(submitted.accuracyDelta, 0.75);
  });

  it("runs Mode 5 (file_upload: both combined file and separate before/after files)", async () => {
    const plat = await createPlatform({
      name: "offline-file-platform",
      integrationMode: "file_upload",
    });
    const ev = await createEvaluation({
      name: "eval-upload",
      datasetId,
      platformId: plat.id!,
    });

    const combinedCsv = [
      "question,beforeAnswer,afterAnswer",
      "订单O101的客户名称是什么？,未找到,星海电子",
      "订单O101所属大区是什么？,未找到,华东大区",
      "订单O102对应的客户信用等级是什么？,未找到,AA",
      "订单O103的amount是多少？,215000,215000",
    ].join("\n");

    const afterCombined = await uploadEvaluationResults(ev.id!, {
      combinedFile: new Blob([combinedCsv], { type: "text/csv" }),
    });
    assert.equal(afterCombined.status, "completed");
    assert.equal(afterCombined.beforeAccuracy, 0.25);
    assert.equal(afterCombined.afterAccuracy, 1);

    // Also test separate beforeFile + afterFile upload
    const beforeCsv = [
      "question,answer",
      "订单O101的客户名称是什么？,星海电子",
      "订单O101所属大区是什么？,未知",
      "订单O102对应的客户信用等级是什么？,AA",
      "订单O103的amount是多少？,未知",
    ].join("\n");
    const afterCsv = [
      "question,answer",
      "订单O101的客户名称是什么？,星海电子",
      "订单O101所属大区是什么？,华东大区",
      "订单O102对应的客户信用等级是什么？,AA",
      "订单O103的amount是多少？,215000",
    ].join("\n");

    const afterSeparate = await uploadEvaluationResults(ev.id!, {
      beforeFile: new Blob([beforeCsv], { type: "text/csv" }),
      afterFile: new Blob([afterCsv], { type: "text/csv" }),
    });
    assert.equal(afterSeparate.beforeAccuracy, 0.5);
    assert.equal(afterSeparate.afterAccuracy, 1);
    assert.equal(afterSeparate.accuracyDelta, 0.5);
  });

  it("runs Mode 6A (Streamable HTTP MCP /mcp: initialize, tools/list, write_report)", async () => {
    const initRes = await fetch(`${serverUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-03-26",
          capabilities: {},
          clientInfo: { name: "test-agent", version: "1.0.0" },
        },
      }),
    });
    assert.equal(initRes.status, 200);
    const sessionId = initRes.headers.get("mcp-session-id");
    assert.ok(sessionId);
    const initJson = (await initRes.json()) as {
      result?: { protocolVersion?: string };
    };
    assert.equal(initJson.result?.protocolVersion, "2025-03-26");

    // Notification must return 202 Accepted
    const notifRes = await fetch(`${serverUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Mcp-Session-Id": sessionId,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      }),
    });
    assert.equal(notifRes.status, 202);

    const listRes = await fetch(`${serverUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Mcp-Session-Id": sessionId,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
      }),
    });
    const listJson = (await listRes.json()) as {
      result?: { tools?: Array<{ name: string }> };
    };
    const toolNames = (listJson.result?.tools ?? []).map(t => t.name);
    assert.ok(toolNames.includes("write_report"));
    assert.ok(toolNames.includes("get_dataset_context"));

    // Write a standalone Before vs After report directly via MCP write_report
    const callRes = await fetch(`${serverUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Mcp-Session-Id": sessionId,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "write_report",
          arguments: {
            name: "MCP直写本体评测报告",
            platformName: "DataArts Ontology MCP",
            modelingSummary: "Extracted Customer and Order concepts",
            items: [
              {
                question: "订单O101所属大区是什么？",
                expectedAnswer: "华东大区",
                beforeAnswer: "无法关联客户表",
                afterAnswer: "华东大区",
              },
              {
                question: "订单O102的信用等级？",
                expectedAnswer: "AA",
                beforeAnswer: "未知",
                afterAnswer: "AA",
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
    assert.equal(callJson.result?.structuredContent?.summary?.beforeAccuracy, 0);
    assert.equal(callJson.result?.structuredContent?.summary?.afterAccuracy, 1);
    assert.equal(callJson.result?.structuredContent?.summary?.accuracyDelta, 1);

    const persisted = await getReport(writtenId);
    assert.equal(persisted.integrationMode, "mcp");
    assert.equal(persisted.items?.length, 2);
  });

  it("runs Mode 6B (Stdio MCP subprocess: pnpm --silent mcp -> write_report)", async () => {
    const child = spawn("pnpm", ["--silent", "--dir", REPO_ROOT, "mcp"], {
      env: {
        ...process.env,
        OE_DB_PATH: join(tempDir, "test.sqlite"),
      },
      stdio: ["pipe", "pipe", "pipe"],
    });

    const lines: string[] = [];
    let stdoutBuf = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdoutBuf += chunk.toString("utf8");
      let nl = stdoutBuf.indexOf("\n");
      while (nl !== -1) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (line) lines.push(line);
        nl = stdoutBuf.indexOf("\n");
      }
    });

    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2024-11-05" },
      })}\n`,
    );
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        method: "notifications/initialized",
      })}\n`,
    );
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "write_report",
          arguments: {
            name: "Stdio-MCP报告",
            datasetId,
            platformName: "Stdio Agent",
            items: [
              {
                question: "订单O101的客户名称是什么？",
                beforeAnswer: "星海电子",
                afterAnswer: "星海电子",
              },
              {
                question: "订单O101所属大区是什么？",
                beforeAnswer: "未知",
                afterAnswer: "华东大区",
              },
              {
                question: "订单O102对应的客户信用等级是什么？",
                beforeAnswer: "未知",
                afterAnswer: "AA",
              },
              {
                question: "订单O103的amount是多少？",
                beforeAnswer: "未知",
                afterAnswer: "215000",
              },
            ],
          },
        },
      })}\n`,
    );
    child.stdin.end();

    const exitCode = await new Promise<number | null>(resolveExit => {
      child.on("close", code => resolveExit(code));
    });
    assert.equal(exitCode, 0);
    // Pure JSON-RPC stdout: exactly 2 responses (id 1 and id 2; notification produced none)
    assert.equal(lines.length, 2);

    const writeResp = JSON.parse(lines[1]) as {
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
    assert.equal(writeResp.result?.structuredContent?.summary?.beforeAccuracy, 0.25);
    assert.equal(writeResp.result?.structuredContent?.summary?.afterAccuracy, 1);

    // Confirm HTTP server sees the report written by the Stdio MCP process
    const visibleInServer = await getReport(stdioReportId);
    assert.equal(visibleInServer.platformName, "Stdio Agent");
    assert.equal(visibleInServer.summary?.improvedCount, 3);
  });

  it("supports LLM-as-Judge config, connection test, semantic grading, and report regrade", async () => {
    // Start a local mock OpenAI-compatible /chat/completions endpoint
    let lastAuthHeader = "";
    const mockLlmServer: Server = createServer((req, res) => {
      if (req.method === "POST" && req.url === "/v1/chat/completions") {
        lastAuthHeader = String(req.headers.authorization ?? "");
        const chunks: Buffer[] = [];
        req.on("data", chunk => chunks.push(Buffer.from(chunk)));
        req.on("end", () => {
          const bodyText = Buffer.concat(chunks).toString("utf8");
          const isPairPrompt = bodyText.includes("建模前回答 (before)");
          const content = isPairPrompt
            ? JSON.stringify({
                before: {
                  status: "wrong",
                  score: 0.2,
                  reason: "建模前仅提及部分属性，缺少关键属性。",
                },
                after: {
                  status: "correct",
                  score: 1,
                  reason: "五个核心属性全部命中，附加说明不影响语义正确性。",
                },
              })
            : JSON.stringify({
                status: "correct",
                score: 1,
                reason: "样例语义完全一致。",
              });

          res.writeHead(200, { "Content-Type": "application/json" });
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

    await new Promise<void>(resolveListen => {
      mockLlmServer.listen(0, "127.0.0.1", () => resolveListen());
    });

    try {
      const addr = mockLlmServer.address();
      assert.ok(addr && typeof addr === "object");
      const mockApiBase = `http://127.0.0.1:${addr.port}/v1`;

      // 1. Create a report with judge disabled using the misgraded attribute-list fixture
      const textReport = await createReport({
        name: "属性列举文本匹配报告",
        platformName: "Test Platform",
        items: [
          {
            question: "该对象类型包含哪些属性？",
            expectedAnswer:
              "aaa(string)、a123132(string)、id(string)、aa2(string)、aaa3(string)",
            beforeAnswer: "原始文档草稿中只提到了 aaa、aa2。",
            afterAnswer:
              "本体中该对象类型列出的属性有：aaa、a123132、id、aa2、aaa3。原始文档草稿中实际列出的属性为：aaa、aa2、aaa3。",
          },
        ],
      });
      assert.ok(textReport.id);
      assert.equal(textReport.summary?.judgeMode, "text");
      assert.equal(textReport.items?.[0]?.afterStatus, "wrong");
      assert.equal(textReport.items?.[0]?.change, "unchanged");

      // 2. Configure shared LLM settings and enable Judge toggle
      const updatedLlm = await updateLlmSettings({
        provider: LlmProvider["openai-compatible"],
        baseUrl: mockApiBase,
        apiKey: "sk-live-secret-key-556677",
        model: "mock-judge-e2e",
        temperature: 0,
        timeoutSeconds: 30,
      });
      assert.equal(updatedLlm.apiKeyConfigured, true);
      assert.equal(updatedLlm.apiKeyMasked, "sk-l****6677");
      assert.equal(JSON.stringify(updatedLlm).includes("secret-key"), false);

      const fetchedLlm = await getLlmSettings();
      assert.equal(fetchedLlm.apiKeyMasked, "sk-l****6677");
      assert.equal(JSON.stringify(fetchedLlm).includes("secret-key"), false);

      const enabledJudge = await updateJudgeSettings({ enabled: true });
      assert.equal(enabledJudge.enabled, true);
      assert.equal((await getJudgeSettings()).enabled, true);

      // 3. Test connectivity & sample grading against configured LLM
      const testRes = await testJudgeSettings();
      assert.equal(testRes.ok, true);
      assert.equal(testRes.sampleStatus, "correct");
      assert.equal(lastAuthHeader, "Bearer sk-live-secret-key-556677");

      // 4. Regrade the previously misgraded text report using LLM
      const regraded = await regradeReport(textReport.id);
      assert.equal(regraded.summary?.judgeMode, "llm");
      assert.equal(regraded.items?.[0]?.beforeStatus, "wrong");
      assert.equal(regraded.items?.[0]?.afterStatus, "correct");
      assert.equal(regraded.items?.[0]?.change, "improved");
      assert.equal(regraded.items?.[0]?.judgeModel, "mock-judge-e2e");
      assert.ok(regraded.items?.[0]?.afterReason?.includes("五个核心属性全部命中"));
      assert.equal(regraded.summary?.afterAccuracy, 1);

      // 5. Newly created report while judge is enabled directly uses LLM
      const directLlmReport = await createReport({
        name: "LLM直接判分报告",
        platformName: "Test Platform",
        items: [
          {
            question: "该对象类型包含哪些属性？",
            expectedAnswer:
              "aaa(string)、a123132(string)、id(string)、aa2(string)、aaa3(string)",
            beforeAnswer: "仅提到 aaa。",
            afterAnswer:
              "本体中该对象类型列出的属性有：aaa、a123132、id、aa2、aaa3。",
          },
        ],
      });
      assert.equal(directLlmReport.summary?.judgeMode, "llm");
      assert.equal(directLlmReport.items?.[0]?.afterStatus, "correct");
      assert.ok(directLlmReport.items?.[0]?.beforeReason);
      assert.ok(directLlmReport.items?.[0]?.afterReason);
    } finally {
      await updateJudgeSettings({ enabled: false });
      await new Promise<void>(resolveClose => mockLlmServer.close(() => resolveClose()));
    }
  });
});
