import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import test from "node:test";
import { checkComparisonConnection, COMPARISON_PROTOCOL, executeComparisonAdapter, type ComparisonAdapterInput } from "./comparison-adapters";
import type { PlatformConfig } from "../shared/comparison-types";

const input: ComparisonAdapterInput = {
  request_id: "test-request", input_hash: "frozen-hash",
  case: { id: "case-1", title: "Synthetic model", concern: "Missing relation", expected_outcome: "DO_NOT_SEND_REFERENCE_ANSWER", reporter: "private-reporter", status: "open", created_at: "2026-01-01", updated_at: "2026-01-01" },
  documents: [{ id: "doc-1", filename: "synthetic.json", sha256: "fixture-hash", text: "Synthetic document" }],
};
const artifact = { stage: "candidates", title: "Model", format: "json", content: '{"classes":["Device"]}', explanation: "Synthetic response for adapter contract testing only.", source_document_ids: ["doc-1"], source_location: "input" };
const result = { protocol: COMPARISON_PROTOCOL, request_id: input.request_id, input_hash: input.input_hash, artifacts: [artifact], metadata: { framework_version: "0.8.0" } };

async function withServer(handler: (request: IncomingMessage, response: ServerResponse) => void, run: (platform: PlatformConfig) => Promise<void>) {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  try {
    await run({ id: "platform-1", platform_id: "synthetic-bridge", name: "Contract test fixture", adapter_type: "benchmark-http", endpoint: `http://127.0.0.1:${address.port}`, model_name: "fixture-model", params: {}, secret_env_name: null });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
}

test("generation sends only frozen source material and omits evaluator answers and credentials", async () => {
  const token = "SYNTHETIC_SECRET_FOR_TEST";
  process.env.OE_ADAPTER_TEST_TOKEN = token;
  try {
    await withServer((req, res) => {
      assert.equal(req.headers.authorization, `Bearer ${token}`);
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        assert.equal(req.url, "/evaluate");
        assert.ok(!body.includes("DO_NOT_SEND_REFERENCE_ANSWER"));
        assert.ok(!body.includes("private-reporter"));
        assert.ok(!body.includes(token));
        const payload = JSON.parse(body);
        assert.deepEqual(payload.documents, input.documents);
        assert.equal(payload.configuration.model_name, "fixture-model");
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ ...result, metadata: { accidentally_echoed: token } }));
      });
    }, async (platform) => {
      const response = await executeComparisonAdapter({ ...platform, secret_env_name: "OE_ADAPTER_TEST_TOKEN" }, input);
      assert.equal(response.artifacts[0].stage, "candidates");
      assert.equal(response.metadata?.accidentally_echoed, "[REDACTED]");
    });
  } finally { delete process.env.OE_ADAPTER_TEST_TOKEN; }
});

test("native Explorer health is rejected and configured bridge readiness is respected", async () => {
  await withServer((_req, res) => res.end(JSON.stringify({ status: "healthy" })), async (platform) => {
    assert.equal((await checkComparisonConnection(platform)).ok, false);
  });
  await withServer((_req, res) => res.end(JSON.stringify({ protocol: COMPARISON_PROTOCOL, ok: true, framework: { name: "Semantica", version: "0.8.0" }, capabilities: ["graph_to_ontology", "text_to_ontology"], readiness: { graph_to_ontology: true, text_to_ontology: false } })), async (platform) => {
    assert.equal((await checkComparisonConnection({ ...platform, adapter_type: "semantica-bridge" })).ok, true);
    assert.equal((await checkComparisonConnection({ ...platform, params: { mode: "text_to_ontology" } })).ok, false);
  });
});

test("mismatched input identity and foreign source references are not accepted", async () => {
  await withServer((_req, res) => res.end(JSON.stringify({ ...result, input_hash: "another-input" })), async (platform) => {
    await assert.rejects(executeComparisonAdapter(platform, input), /指纹不匹配/);
  });
  await withServer((_req, res) => res.end(JSON.stringify({ ...result, artifacts: [{ ...artifact, source_document_ids: ["foreign-doc"] }] })), async (platform) => {
    await assert.rejects(executeComparisonAdapter(platform, input), /不属于本轮/);
  });
});

test("Semantica configuration readiness can override default readiness in both directions", async () => {
  for (const ready of [false, true]) await withServer((req, res) => {
    const url = new URL(req.url!, "http://localhost");
    assert.equal(url.pathname, "/health");
    assert.deepEqual(Object.fromEntries(url.searchParams), {mode:"text_to_ontology",provider:"example",model:"fixture-model"});
    res.end(JSON.stringify({protocol:COMPARISON_PROTOCOL,ok:true,framework:{name:"Semantica"},readiness:{text_to_ontology:!ready},configuration:{...Object.fromEntries(url.searchParams), ready, reasons:ready ? [] : ["SDK unavailable"]}}));
  }, async p => {
    const result = await checkComparisonConnection({...p, adapter_type:"semantica-bridge", params:{mode:"text_to_ontology",provider:"example", timeout_ms:1000}});
    assert.equal(result.ok, ready);
    if (!ready) assert.match(result.message,/SDK unavailable/);
  });
});

test("redirects are not followed, even when a remote asks to redirect credentials", async () => {
  let calls = 0;
  await withServer((_req, res) => { calls++; res.writeHead(302, { Location: "/unexpected" }); res.end(); }, async (platform) => {
    await assert.rejects(executeComparisonAdapter(platform, input), /重定向/);
    assert.equal(calls, 1);
  });
});

test("oversize streaming responses and invalid artifact schemas fail visibly", async () => {
  await withServer((_req, res) => { res.writeHead(200, { "Transfer-Encoding": "chunked" }); res.end("x".repeat(2 * 1024 * 1024 + 1)); }, async (platform) => {
    await assert.rejects(executeComparisonAdapter(platform, input), /超过 2 MB/);
  });
  await withServer((_req, res) => res.end(JSON.stringify({ ...result, artifacts: [{ ...artifact, stage: "imaginary" }] })), async (platform) => {
    await assert.rejects(executeComparisonAdapter(platform, input), /阶段或格式无效/);
  });
});

test("a slow platform times out without automatic retry", async () => {
  let calls = 0;
  await withServer(() => { calls++; }, async (platform) => {
    await assert.rejects(executeComparisonAdapter({ ...platform, params: { timeout_ms: 100 } }, input), /请求超时/);
    assert.equal(calls, 1);
  });
});


test("live JSON syntax failures reject the entire response without echoing model content", async () => {
  for (const content of ['{"private":SYNTHETIC_PRIVATE_CONTENT}', "\uFEFF{}"] ) {
    await withServer((_req, res) => res.end(JSON.stringify({...result, artifacts: [artifact, {...artifact, content}]})), async platform => {
      await assert.rejects(executeComparisonAdapter(platform, input), error => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /JSON/);
        assert.doesNotMatch(error.message, /SYNTHETIC_PRIVATE_CONTENT/);
        return true;
      });
    });
  }
  await withServer((_req, res) => res.end(JSON.stringify({...result, artifacts: [{...artifact, content: "null"}]})), async platform => {
    assert.equal((await executeComparisonAdapter(platform, input)).artifacts[0].content, "null");
  });
});

test("HTTP failure guidance is actionable and never forwards remote HTML or credentials", async () => {
  const statuses: Array<[number, RegExp]> = [[401, /认证/], [413, /缩小共同输入/], [422, /生成模式/], [429, /限流/], [503, /测试连接/], [504, /远端可能仍在执行/]];
  for (const [status, hint] of statuses) {
    await withServer((_req, res) => {
      res.writeHead(status, {"Content-Type": "text/html"});
      res.end('<html>PRIVATE_BODY api_key=sk-synthetic-secret Authorization: Bearer synthetic-token</html>');
    }, async platform => {
      await assert.rejects(executeComparisonAdapter(platform, input), error => {
        assert.ok(error instanceof Error);
        assert.match(error.message, new RegExp(`HTTP ${status}`));
        assert.match(error.message, hint);
        assert.doesNotMatch(error.message, /PRIVATE_BODY|api_key|sk-synthetic|synthetic-token|<html>/);
        assert.ok(error.message.length < 300);
        return true;
      });
    });
  }
});

test("Semantica legacy health fallback remains available after a scoped 404", async () => {
  const requests: string[] = [];
  await withServer((req, res) => {
    requests.push(req.url!);
    if (req.url!.includes("?")) { res.writeHead(404); res.end('private error'); return; }
    res.end(JSON.stringify({protocol: COMPARISON_PROTOCOL, ok: true, framework: {name: "Semantica"}, readiness: {graph_to_ontology: true}}));
  }, async platform => {
    const health = await checkComparisonConnection({...platform, adapter_type: "semantica-bridge", params: {mode: "graph_to_ontology"}});
    assert.equal(health.ok, true);
    assert.match(health.message, /旧版 bridge/);
  });
  assert.deepEqual(requests, ["/health?mode=graph_to_ontology", "/health"]);
});


test("named bridges reject another framework or a missing identity on health and evaluation", async () => {
  for (const [adapter, framework] of [["auto-ontology-bridge", "Semantica"], ["semantica-bridge", "AutoOntology"], ["auto-ontology-bridge", undefined]] as const) {
    await withServer((_req, res) => res.end(JSON.stringify({
      ...result, ok: true, framework: {name: framework}, metadata: {framework, mode: "schema_to_terms"},
      configuration: {mode: "schema_to_terms", provider: "openai", model: "fixture-model", ready: true},
    })), async platform => {
      const configured = {...platform, adapter_type: adapter, params: {mode: adapter === "semantica-bridge" ? "text_to_ontology" : "schema_to_terms"}};
      const health = await checkComparisonConnection(configured);
      assert.equal(health.ok, false);
      assert.match(health.message, /平台身份不匹配/);
      await assert.rejects(executeComparisonAdapter(configured, input), /平台身份不匹配/);
      // The generic protocol remains usable without a named framework assertion.
      assert.equal((await executeComparisonAdapter(platform, input)).artifacts.length, 1);
    });
  }
});

test("AutoOntology checks the selected model and requires configuration-scoped health without legacy fallback", async () => {
  for (const configuration of [undefined, {mode: "schema_to_terms", provider: "openai", model: "different-model", ready: true}, {mode: "schema_to_terms", provider: "openai", model: "fixture-model", ready: true}]) {
    await withServer((req, res) => {
      const url = new URL(req.url!, "http://localhost");
      assert.deepEqual(Object.fromEntries(url.searchParams), {mode: "schema_to_terms", provider: "openai", model: "fixture-model"});
      res.end(JSON.stringify({protocol: COMPARISON_PROTOCOL, ok: true, framework: {name: "AutoOntology", version: "1.3.0"}, readiness: {schema_to_terms: true}, configuration}));
    }, async platform => {
      assert.equal((await checkComparisonConnection({...platform, adapter_type: "auto-ontology-bridge"})).ok, configuration?.model === "fixture-model");
    });
  }
  let calls = 0;
  await withServer((_req, res) => { calls++; res.writeHead(404); res.end(); }, async platform => {
    assert.equal((await checkComparisonConnection({...platform, adapter_type: "auto-ontology-bridge"})).ok, false);
    assert.equal(calls, 1);
  });
});

test("AutoOntology accepts its scoped output and rejects an ontology-mode output", async () => {
  for (const mode of ["schema_to_terms", "text_to_ontology"]) {
    await withServer((_req, res) => res.end(JSON.stringify({...result, metadata: {framework: "AutoOntology", mode, provider: "openai", scope: "single_table_terms"}})), async platform => {
      const configured = {...platform, adapter_type: "auto-ontology-bridge", params: {mode: "schema_to_terms", provider: "openai"}};
      if (mode === "schema_to_terms") assert.equal((await executeComparisonAdapter(configured, input)).metadata?.framework, "AutoOntology");
      else await assert.rejects(executeComparisonAdapter(configured, input), /生成模式.*不匹配/);
    });
  }
});
