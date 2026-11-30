#!/usr/bin/env node
/** Real HTTP workflow acceptance. Explicit isolated data root and write opt-in required. */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { once } from "node:events";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = process.env.BASE_URL?.replace(/\/$/, "");
if (!base || !path.isAbsolute(process.env.ONTOLOGY_DATA_ROOT || "") || process.env.COMPARISON_SMOKE_ALLOW_WRITE !== "1") {
  throw new Error("Set BASE_URL, ONTOLOGY_DATA_ROOT (same isolated test root as server), COMPARISON_SMOKE_ALLOW_WRITE=1. Never run against working user data.");
}
async function request(route, method = "GET", body, expected) {
  const form = body instanceof FormData;
  const response = await fetch(`${base}${route}`, {
    method, headers: body && !form ? { "Content-Type": "application/json" } : undefined,
    body: body ? form ? body : JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(90_000),
  });
  const text = await response.text();
  assert.ok(expected ? response.status === expected : response.ok, `${method} ${route}: ${response.status} ${text.slice(0, 700)}`);
  return JSON.parse(text);
}
function childRun(script) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--import", "tsx", "--eval", script], { cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let output = "", error = "";
    child.stdout.on("data", (data) => { output += data; });
    child.stderr.on("data", (data) => { error += data; });
    child.on("error", reject);
    child.on("exit", (code) => code === 0 ? resolve(output.trim()) : reject(new Error(`Worker ${code}: ${error}`)));
  });
}
const nonce = Date.now().toString(36);
const { case: scenario } = await request("/api/cases", "POST", {
  title: `隔离验收：多平台维修建模 ${nonce}`, concern: "用共同维修图检查是否保留维修对象关系。",
  expected_outcome: "应能定位关系及证据，并由人工判断语义。", reporter: "自动化验收，非真实业务评测",
});
const prefix = `/api/cases/${scenario.id}`;
const compare = `${prefix}/comparisons`;
const source = fs.readFileSync(path.join(ROOT, "integrations/semantica/fixtures/maintenance-graph.json"), "utf8");
const upload = new FormData();
upload.set("file", new Blob([source], { type: "application/json" }), "maintenance-graph.json");
upload.set("source_note", "合成验收资料，不代表真实业务样本");
const { document } = await request(`${prefix}/documents`, "POST", upload);
const { rule } = await request(`${prefix}/rules`, "POST", { label: "保留 repairsDevice 关系", stage: "candidates", kind: "contains", expected: "repairsDevice" });
await request(`${prefix}/rules`, "POST", { label: "人工核对关系方向", stage: "candidates", kind: "manual", expected: "核对本体属性domain/range与业务方向，文字出现不代表语义正确" });
const firstDetail = await request(compare);
assert.equal(firstDetail.schedule.enabled, false);
const { variant: baseline } = await request(`${compare}/variants`, "POST", { name: "自研基线", platform_label: "自研平台", version: "v0" });
const { variant: alternative } = await request(`${compare}/variants`, "POST", { name: "导入对照", platform_label: "其他平台", version: "v1" });
const artifact = (title, content) => ({ stage: "candidates", title, format: "json", content: JSON.stringify(content), explanation: "仅用于验证平台版本隔离与固定条件回归。", source_document_ids: [document.id], source_location: "完整合成图" });
await request(`${compare}/variants/${baseline.id}/artifacts`, "POST", artifact("缺失关系的基线", { classes: ["Device"], properties: [] }));
await request(`${compare}/variants/${alternative.id}/artifacts`, "POST", artifact("包含关系的对照", { classes: ["Device", "RepairRecord"], properties: ["repairsDevice"] }));
const options = { variant_ids: [baseline.id, alternative.id], baseline_variant_id: baseline.id, mode: "stored" };
const { run: first } = await request(`${compare}/runs`, "POST", options);
assert.equal(first.members[0].summary.fail, 1);
assert.equal(first.members[1].summary.pass, 1);
assert.ok(first.members.every((member) => member.input_matches));
await request(`${compare}/variants/${baseline.id}/artifacts`, "POST", artifact("基线改进", { classes: ["Device", "RepairRecord"], properties: ["repairsDevice"] }));
const { run: improved } = await request(`${compare}/runs`, "POST", options);
assert.equal(improved.benchmark_hash, first.benchmark_hash);
assert.equal(improved.members[0].summary.pass, 1);
assert.equal((await request(`${compare}/runs/${first.id}`)).run.members[0].summary.fail, 1);
await request(`${prefix}/rules`, "PATCH", { id: rule.id, expected: "new-rule-for-next-iteration" });
const { run: changed } = await request(`${compare}/runs`, "POST", options);
assert.notEqual(changed.benchmark_hash, first.benchmark_hash);
const { run: repeated } = await request(`${compare}/runs`, "POST", { repeat_run_id: first.id });
assert.equal(repeated.benchmark_hash, first.benchmark_hash);
assert.equal(repeated.members[0].summary.fail, 1);
assert.equal(repeated.members[1].summary.pass, 1);
const report = await fetch(`${base}${compare}/runs/${first.id}/report`);
assert.equal(report.status, 200);
assert.match(await report.text(), /自研基线/);
console.log("PASS imported variants: isolation, improvement, frozen history, changed benchmark and exact repeat");
await request(`${prefix}/rules`, "PATCH", { id: rule.id, expected: "repairsDevice" });

const scheduled = new Date(Date.now() + 30_000).toISOString();
await request(`${compare}/schedule`, "PATCH", { ...options, enabled: true, cadence: "daily", next_run_at: scheduled });
const tick = `const {runDueComparisonSchedules}=require('./server/src/lib/comparisons.ts'); console.log(JSON.stringify(runDueComparisonSchedules(new Date(${JSON.stringify(scheduled)}))));`;
const ticks = await Promise.all([childRun(tick), childRun(tick)]);
assert.equal(ticks.map((output) => JSON.parse(output).created).reduce((a, b) => a + b, 0), 1);
await request(`${compare}/schedule`, "PATCH", { enabled: false });
assert.equal((await request(compare)).schedule.enabled, false);
console.log("PASS schedule: disabled by default, concurrent occurrence deduplication, explicit disable");

// A local stub always returns 503. No model credentials or real bridge required.
const attempted = [];
const unavailable = createServer((req, res) => {
  attempted.push(`${req.method} ${req.url}`);
  req.resume();
  res.writeHead(503).end();
});
unavailable.listen(0, "127.0.0.1");
await once(unavailable, "listening");
try {
  const { platform } = await request("/api/platforms", "POST", {
    platform_id: `unavailable-${nonce}`, name: "故障隔离验收", adapter_type: "benchmark-http",
    endpoint: `http://127.0.0.1:${unavailable.address().port}`, params: { timeout_ms: 1000 },
  });
  const { variant } = await request(`${compare}/variants`, "POST", { name: "故障平台", platform_id: platform.id, version: "test" });
  const variant_ids = [baseline.id, variant.id];
  const preflight = await request(`${compare}/preflight`, "POST", { variant_ids });
  assert.match(preflight.input_hash, /^[a-f0-9]{64}$/);
  assert.deepEqual(attempted, [], "Preflight must not contact the platform");
  for (const route of [`/api/platforms/${platform.id}/health`, `${compare}/variants/${variant.id}/health`]) {
    const health = await request(route, "POST");
    assert.equal(health.ok, false);
    assert.match(health.message, /503/);
  }
  const { run: pending } = await request(`${compare}/runs`, "POST", { ...options, variant_ids, mode: "live" }, 202);
  assert.equal(pending.status, "queued");
  assert.deepEqual(attempted, ["GET /health", "GET /health"], "HTTP submission must not run queued generation");
  await childRun("const {processNextComparison}=require('./server/src/lib/comparison-worker.ts'); processNextComparison().catch(e=>{console.error(e);process.exitCode=1;});");
  const { run } = await request(`${compare}/runs/${pending.id}`);
  assert.equal(run.status, "partial");
  assert.equal(run.input_hash, preflight.input_hash);
  assert.deepEqual(run.members.map(m => m.execution_status), ["completed", "failed"]);
  assert.match(run.members[1].error, /503/);
  assert.deepEqual(attempted, ["GET /health", "GET /health", "POST /evaluate"]);
  console.log("PASS comparison HTTP: preflight, profile/version health, worker dispatch and unavailable-platform isolation");
} finally {
  await new Promise((resolve, reject) => unavailable.close(error => error ? reject(error) : resolve()));
}

if (process.env.SEMANTICA_BRIDGE_URL) {
  const { platform } = await request("/api/platforms", "POST", {
    platform_id: `semantica-${nonce}`, name: "真实 Semantica 验收", adapter_type: "semantica-bridge",
    endpoint: process.env.SEMANTICA_BRIDGE_URL, params: { mode: "graph_to_ontology" },
  });
  const health = await request(`/api/platforms/${platform.id}/health`, "POST");
  assert.equal(health.ok, true, health.message);
  const { variant: semantica } = await request(`${compare}/variants`, "POST", { name: "Semantica 实际生成", platform_id: platform.id, version: health.version || "actual" });
  const { platform: brokenProfile } = await request("/api/platforms", "POST", {
    platform_id: `unavailable-live-${nonce}`, name: "故障隔离验收", adapter_type: "benchmark-http", endpoint: "http://127.0.0.1:1", params: { timeout_ms: 100 },
  });
  const { variant: broken } = await request(`${compare}/variants`, "POST", { name: "故障平台", platform_id: brokenProfile.id, version: "test" });
  const { run: queued } = await request(`${compare}/runs`, "POST", { variant_ids: [baseline.id, broken.id, semantica.id], baseline_variant_id: baseline.id, mode: "live" });
  assert.equal(queued.status, "queued");
  // Changing the editable profile after enqueue must not change this run's frozen connection.
  await request(`/api/platforms/${platform.id}`, "PATCH", { endpoint: "http://127.0.0.1:1" });
  await childRun("const {processNextComparison}=require('./server/src/lib/comparison-worker.ts'); processNextComparison().then(done=>console.log(done)).catch(e=>{console.error(e);process.exitCode=1;});");
  const { run: live } = await request(`${compare}/runs/${queued.id}`);
  assert.equal(live.status, "partial");
  assert.equal(live.members[0].execution_status, "completed");
  assert.equal(live.members[1].execution_status, "failed");
  const member = live.members[2];
  assert.equal(member.execution_status, "completed", member.error || "Semantica did not complete");
  assert.equal(member.provenance, "live");
  assert.equal(member.input_matches, true);
  assert.equal(member.summary.pass, 1);
  assert.equal(member.summary.pending, 1);
  assert.equal(member.metadata.framework, "Semantica");
  assert.ok(member.metadata.framework_version);
  assert.ok(member.artifacts.some((item) => item.stage === "candidates" && item.content.includes("repairsDevice")));
  console.log(`PASS REAL Semantica ${member.metadata.framework_version}: graph_to_ontology, frozen connection, manual baseline, failed peer isolation, ${member.elapsed_ms}ms`);
} else console.log("SKIP real Semantica: set SEMANTICA_BRIDGE_URL to a running genuine bridge; no live integration claim is made");
console.log(JSON.stringify({ case_id: scenario.id, compare_url: `${base}/cases/${scenario.id}/compare` }));
