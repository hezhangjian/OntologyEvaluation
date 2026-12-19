import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { MCP_PROMPTS } from './mcp-resources-prompts.js';
import {
  executeMcpTool,
  initializeMcpContext,
  type McpContext,
} from './mcp-tool-handlers.js';
import { MCP_TOOLS } from './mcp-tools-schema.js';

describe('MCP Server full protocol (tools, resources, prompts, batch, errors)', () => {
  let tmpDir = '';
  let app: FastifyInstance;
  let baseUrl = '';
  let ctx: McpContext;

  async function rpc(
    payload: unknown,
    sessionId?: string,
  ): Promise<{ status: number; sessionId: string | null; body: unknown }> {
    const res = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
      },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    return {
      status: res.status,
      sessionId: res.headers.get('mcp-session-id'),
      body: text.trim() ? (JSON.parse(text) as unknown) : null,
    };
  }

  before(async () => {
    tmpDir = mkdtempSync(path.join(tmpdir(), 'oe-mcp-'));
    app = await buildApp({
      dbPath: path.join(tmpDir, 'mcp.db'),
      storageDir: path.join(tmpDir, 'storage'),
      logger: false,
    });
    baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
    ctx = {
      db: app.db,
      dbPath: app.dbPath,
      storageDir: app.storageDir,
      serverOrigin: baseUrl,
    };
    initializeMcpContext(ctx);
  });

  after(async () => {
    await app.close();
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it('advertises tools, resources, and prompts capabilities and discovery metadata', async () => {
    const discoveryRes = await fetch(`${baseUrl}/mcp`);
    assert.equal(discoveryRes.status, 200);
    const discovery = (await discoveryRes.json()) as {
      ok: boolean;
      tools: string[];
    };
    assert.equal(discovery.ok, true);
    assert.ok(discovery.tools.includes('write_report'));
    assert.ok(discovery.tools.includes('list_connectors'));

    const init = await rpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26' },
    });
    assert.equal(init.status, 200);
    assert.ok(init.sessionId && init.sessionId.length > 0);
    const initBody = init.body as {
      result: {
        capabilities: {
          tools: unknown;
          resources: unknown;
          prompts: unknown;
        };
      };
    };
    assert.ok(initBody.result.capabilities.tools);
    assert.ok(initBody.result.capabilities.resources);
    assert.ok(initBody.result.capabilities.prompts);

    // JSON-RPC notifications (no id) return 202 Accepted with empty body
    const notif = await rpc(
      {
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      },
      init.sessionId ?? undefined,
    );
    assert.equal(notif.status, 202);
    assert.equal(notif.body, null);
  });

  it('executes full agent workflow across datasets, connectors, evaluations, reports, resources, and prompts', async () => {
    // 1. List built-in connectors via MCP
    const connRes = await rpc({
      jsonrpc: '2.0',
      id: 101,
      method: 'tools/call',
      params: { name: 'list_connectors', arguments: {} },
    });
    const connectors = (
      connRes.body as {
        result: { structuredContent: { items: Array<{ id: string }> } };
      }
    ).result.structuredContent;
    assert.ok(connectors.items.some((c) => c.id === 'autoontology'));
    assert.ok(connectors.items.some((c) => c.id === 'dataarts'));

    // 2. Seed sample dataset via MCP
    const seedRes = await rpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'seed_sample_dataset',
        arguments: { template: 'sales_orders' },
      },
    });
    const seeded = (
      seedRes.body as {
        result: {
          structuredContent: { id: string; qaPairCount: number };
        };
      }
    ).result.structuredContent;
    assert.ok(seeded.id);
    assert.ok(seeded.qaPairCount >= 4);

    // 3. Blind context read hides reference answer
    const ctxRes = await rpc({
      jsonrpc: '2.0',
      id: 3,
      method: 'tools/call',
      params: {
        name: 'get_dataset_context',
        arguments: { datasetId: seeded.id, includeAnswers: false },
      },
    });
    const dsCtx = (
      ctxRes.body as {
        result: {
          structuredContent: {
            documents: Array<{ id: string; fileName: string }>;
            qaPairs: Array<{ id: string; question: string; answer?: string }>;
          };
        };
      }
    ).result.structuredContent;
    assert.ok(dsCtx.documents.length >= 1);
    assert.equal(dsCtx.qaPairs[0]?.answer, undefined);

    // 4. Write report via MCP (marked as sourceType 'mcp')
    const rptRes = await rpc({
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: {
        name: 'write_report',
        arguments: {
          name: 'MCP Sales Eval',
          datasetId: seeded.id,
          platformName: 'MCP Test Agent',
          connectorId: 'dataarts',
          items: dsCtx.qaPairs.map((qa) => ({
            qaPairId: qa.id,
            beforeAnswer: 'unknown',
            afterAnswer: '星海电子',
          })),
        },
      },
    });
    const written = (
      rptRes.body as { result: { structuredContent: { reportId: string } } }
    ).result.structuredContent;
    assert.ok(written.reportId);

    // 5. Review report item via MCP
    const reviewRes = await rpc({
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: {
        name: 'review_report_item',
        arguments: {
          reportId: written.reportId,
          qaPairId: dsCtx.qaPairs[1]!.id,
          afterStatus: 'correct',
          reviewNote: 'Approved by MCP auditor.',
        },
      },
    });
    const reviewed = (
      reviewRes.body as {
        result: {
          structuredContent: { summary: { humanReviewedCount: number } };
        };
      }
    ).result.structuredContent;
    assert.equal(reviewed.summary.humanReviewedCount, 1);

    // 6. List & read MCP Resources (verifying dataset resource never leaks reference answers)
    const listRes = await rpc({
      jsonrpc: '2.0',
      id: 6,
      method: 'resources/list',
    });
    const resources = (
      listRes.body as { result: { resources: Array<{ uri: string }> } }
    ).result.resources;
    assert.ok(resources.some((r) => r.uri === 'ontology://system/health'));
    assert.ok(resources.some((r) => r.uri === 'ontology://connectors'));
    assert.ok(resources.some((r) => r.uri === `ontology://datasets/${seeded.id}`));
    assert.ok(
      resources.some((r) => r.uri === `ontology://reports/${written.reportId}`),
    );

    const readHealth = await rpc({
      jsonrpc: '2.0',
      id: 61,
      method: 'resources/read',
      params: { uri: 'ontology://system/health' },
    });
    const healthJson = JSON.parse(
      (
        readHealth.body as {
          result: { contents: Array<{ text: string }> };
        }
      ).result.contents[0]!.text,
    ) as { status: string; counts: { datasets: number } };
    assert.equal(healthJson.status, 'ok');
    assert.ok(healthJson.counts.datasets >= 1);

    const readDs = await rpc({
      jsonrpc: '2.0',
      id: 7,
      method: 'resources/read',
      params: { uri: `ontology://datasets/${seeded.id}` },
    });
    const dsText = (
      readDs.body as { result: { contents: Array<{ text: string }> } }
    ).result.contents[0]!.text;
    const dsParsed = JSON.parse(dsText) as {
      qaPairs: Array<Record<string, unknown>>;
    };
    assert.equal('answer' in (dsParsed.qaPairs[0] ?? {}), false);

    // 8. List & get MCP Prompts
    const promptsList = await rpc({
      jsonrpc: '2.0',
      id: 8,
      method: 'prompts/list',
    });
    const prompts = (
      promptsList.body as { result: { prompts: Array<{ name: string }> } }
    ).result.prompts;
    assert.ok(
      prompts.some((p) => p.name === 'evaluate_ontology_before_after'),
    );
    assert.ok(prompts.some((p) => p.name === 'improve_ontology_quality'));

    const qualityPrompt = await rpc({
      jsonrpc: '2.0',
      id: 81,
      method: 'prompts/get',
      params: {
        name: 'improve_ontology_quality',
        arguments: { datasetId: seeded.id },
      },
    });
    const qualityMsg = (
      qualityPrompt.body as {
        result: { messages: Array<{ content: { text: string } }> };
      }
    ).result.messages[0]!.content.text;
    assert.ok(qualityMsg.includes('get_dataset_context'));
    assert.ok(qualityMsg.includes('diff_ontologies'));

    // 9. Ontology tools, dataset synthesis, QA generation, snapshots, failure dataset, and compare
    const synthRes = await rpc({
      jsonrpc: '2.0',
      id: 19,
      method: 'tools/call',
      params: {
        name: 'synthesize_dataset_ontology',
        arguments: {
          datasetId: seeded.id,
          fileName: 'mcp-synth.ttl',
          saveToDataset: true,
        },
      },
    });
    const synth = (
      synthRes.body as {
        result: {
          structuredContent: {
            fileName: string;
            savedDocument?: { id: string };
            turtle: string;
            classCount: number;
          };
        };
      }
    ).result.structuredContent;
    assert.equal(synth.fileName, 'mcp-synth.ttl');
    assert.ok(synth.savedDocument?.id);
    assert.ok(synth.turtle.includes('owl:Class'));
    assert.ok(synth.classCount >= 1);

    const genRes = await rpc({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: {
        name: 'generate_dataset_qa_pairs',
        arguments: { datasetId: seeded.id, maxCount: 5, dryRun: true },
      },
    });
    const gen = (
      genRes.body as {
        result: {
          structuredContent: {
            saved: boolean;
            savedCount: number;
            candidates: unknown[];
          };
        };
      }
    ).result.structuredContent;
    assert.equal(gen.saved, false);
    assert.equal(gen.savedCount, 0);
    assert.ok(gen.candidates.length >= 1);

    const ontRptRes = await rpc({
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: {
        name: 'write_report',
        arguments: {
          name: 'MCP Ontology Report',
          datasetId: seeded.id,
          platformName: 'MCP Ontology Agent',
          ontologyFileName: 'agent-model.ttl',
          ontologyText:
            '@prefix : <http://ex.org#> . @prefix owl: <http://www.w3.org/2002/07/owl#> . :Order a owl:Class .',
          items: [
            {
              qaPairId: dsCtx.qaPairs[0]!.id,
              beforeAnswer: 'unknown',
              afterAnswer: '星海电子',
            },
          ],
        },
      },
    });
    const ontWritten = (
      ontRptRes.body as { result: { structuredContent: { reportId: string } } }
    ).result.structuredContent;
    const fetchedRpt = (await (
      await fetch(`${baseUrl}/api/v1/reports/${ontWritten.reportId}`)
    ).json()) as {
      sourceType?: string;
      ontologyFileName?: string;
      ontologyText?: string;
    };
    assert.equal(fetchedRpt.sourceType, 'mcp');
    assert.equal(fetchedRpt.ontologyFileName, 'agent-model.ttl');
    assert.ok(fetchedRpt.ontologyText?.includes(':Order a owl:Class'));

    const cmpRes = await rpc({
      jsonrpc: '2.0',
      id: 21,
      method: 'tools/call',
      params: {
        name: 'compare_reports',
        arguments: {
          reportIds: [written.reportId, ontWritten.reportId],
        },
      },
    });
    const cmp = (
      cmpRes.body as {
        result: { structuredContent: { reports: unknown[] } };
      }
    ).result.structuredContent;
    assert.equal(cmp.reports.length, 2);
  });

  it('handles JSON-RPC batches, malformed JSON (-32700), and standard error codes properly', async () => {
    const batchRes = await rpc([
      { jsonrpc: '2.0', id: 'a', method: 'ping' },
      { jsonrpc: '2.0', id: 'b', method: 'unknown/method' },
    ]);
    assert.equal(batchRes.status, 200);
    const items = batchRes.body as Array<{
      id: string;
      result?: unknown;
      error?: { code: number };
    }>;
    assert.equal(items.length, 2);
    assert.deepEqual(items[0]?.result, {});
    assert.equal(items[1]?.error?.code, -32601);

    const invalidTool = await rpc({
      jsonrpc: '2.0',
      id: 'c',
      method: 'tools/call',
      params: { name: 'nonexistent_tool', arguments: {} },
    });
    const errBody = invalidTool.body as { error: { code: number } };
    assert.equal(errBody.error.code, -32602);

    const badJsonRes = await fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{not-valid-json',
    });
    assert.equal(badJsonRes.status, 400);
    const badJsonBody = (await badJsonRes.json()) as {
      error?: { code: number };
    };
    assert.equal(badJsonBody.error?.code, -32700);
  });

  it('enforces schema-to-handler completeness across all 21 MCP tools and 3 prompts', async () => {
    assert.equal(MCP_TOOLS.length, 21);
    const seenToolNames = new Set<string>();
    for (const tool of MCP_TOOLS) {
      assert.equal(
        seenToolNames.has(tool.name),
        false,
        `Duplicate tool ${tool.name}`,
      );
      seenToolNames.add(tool.name);
      assert.ok(
        tool.description.trim().length > 10,
        `${tool.name} needs description`,
      );
      assert.equal(
        tool.inputSchema.type,
        'object',
        `${tool.name} schema must be object`,
      );
      const props = (tool.inputSchema.properties ?? {}) as Record<
        string,
        unknown
      >;
      const required = Array.isArray(tool.inputSchema.required)
        ? (tool.inputSchema.required as string[])
        : [];
      for (const reqKey of required) {
        assert.ok(
          Object.prototype.hasOwnProperty.call(props, reqKey),
          `${tool.name} required field '${reqKey}' missing from properties`,
        );
      }

      try {
        await executeMcpTool(ctx, tool.name, {});
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        assert.equal(
          /Unknown MCP tool/i.test(msg),
          false,
          `Tool '${tool.name}' has no handler implementation`,
        );
      }
    }

    assert.equal(MCP_PROMPTS.length, 3);
    const seenPrompts = new Set<string>();
    for (const p of MCP_PROMPTS) {
      assert.equal(
        seenPrompts.has(p.name),
        false,
        `Duplicate prompt ${p.name}`,
      );
      seenPrompts.add(p.name);
      assert.ok(p.description.trim().length > 10);
    }
  });
});
