#!/usr/bin/env node
/**
 * Case workflow integration checks. Run ONLY against an isolated development
 * server using the same ONTOLOGY_DATA_ROOT. No directories or records are deleted.
 *
 * ONTOLOGY_DATA_ROOT=/tmp/oe-test BASE_URL=http://127.0.0.1:3011 \
 * CASE_SMOKE_ALLOW_WRITE=1 CASE_SMOKE_SCHEDULER=1 node scripts/case-smoke.mjs
 *
 * CASE_SMOKE_SCHEDULER additionally tests two competing scheduler processes.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const base = (process.env.BASE_URL || "").replace(/\/$/, "");
if (!base || !path.isAbsolute(process.env.ONTOLOGY_DATA_ROOT || "") || process.env.CASE_SMOKE_ALLOW_WRITE !== "1") {
  throw new Error("Set BASE_URL, an isolated ONTOLOGY_DATA_ROOT shared with the test server, and CASE_SMOKE_ALLOW_WRITE=1. This test creates cases; never point it at your working data.");
}

async function request(route, method = "GET", body, expected = 200) {
  const isForm = body instanceof FormData;
  const res = await fetch(`${base}${route}`, {
    method,
    headers: body && !isForm ? { "Content-Type": "application/json" } : undefined,
    body: body ? isForm ? body : JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  assert.equal(res.status, expected, `${method} ${route}: ${res.status} ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : {};
}

function schedulerProcess(now) {
  return new Promise((resolve, reject) => {
    const script = `const {runDueSchedules} = require('./server/src/lib/case-scheduler.ts'); console.log(JSON.stringify(runDueSchedules(new Date(${JSON.stringify(now)}))));`;
    const child = spawn(process.execPath, ["--import", "tsx", "--eval", script], {
      cwd: ROOT, env: process.env, stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "", stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code !== 0) return reject(new Error(`scheduler process exited ${code}: ${stderr}`));
      try { resolve(JSON.parse(stdout.trim().split("\n").at(-1))); }
      catch { reject(new Error(`scheduler returned non-JSON: ${stdout} ${stderr}`)); }
    });
  });
}

async function main() {
  const unique = new Date().toISOString();
  const page = await fetch(`${base}/cases`, { headers: { Accept: "text/html" } });
  assert.equal(page.status, 200);
  assert.match(page.headers.get("content-type"), /text\/html/);
  const { platform } = await request("/api/platforms", "POST", {
    platform_id: `local-smoke-${Date.now()}`, name: "Synthetic local profile", adapter_type: "local-manual",
  }, 201);
  await request(`/api/platforms/${platform.id}`, "PATCH", { name: "Updated local profile" });
  assert.equal((await request("/api/platforms")).platforms.find((p) => p.id === platform.id)?.name, "Updated local profile");
  assert.equal((await request(`/api/platforms/${platform.id}/health`, "POST")).ok, true);
  console.log("PASS /cases, platform update and local health check");
  const { case: modelCase } = await request("/api/cases", "POST", {
    title: `隔离测试：设备与维修记录关联 ${unique}`,
    concern: "反馈指出候选模型缺少维修记录与设备的关系。",
    expected_outcome: "保留原文证据，补齐维修记录关系，按固定规则持续复评。",
    reporter: "集成测试",
  }, 201);
  assert.ok(modelCase.id);
  const prefix = `/api/cases/${modelCase.id}`;
  const initial = await request(prefix);
  assert.equal(initial.schedule.enabled, false);

  const source = "# 业务说明\n每条维修记录必须关联设备，不能把维修记录直接当作设备类型。\n";
  const form = new FormData();
  form.set("file", new Blob([source], { type: "text/markdown" }), "业务说明.md");
  form.set("source_note", "同事反馈附件，第 1 段");
  const { document } = await request(`${prefix}/documents`, "POST", form, 201);
  assert.equal(document.sha256, createHash("sha256").update(source).digest("hex"));
  const downloaded = await fetch(`${base}${prefix}/documents/${document.id}`);
  assert.equal(downloaded.status, 200);
  assert.match(downloaded.headers.get("content-disposition"), /attachment/);
  assert.equal(await downloaded.text(), source);
  assert.match(downloaded.headers.get("content-disposition"), /filename\*=UTF-8''%/);
  const malformed = await fetch(`${base}${prefix}/documents`, {
    method: "POST", headers: { "Content-Type": "multipart/form-data" }, body: "broken",
  });
  assert.equal(malformed.status, 400);
  assert.match((await malformed.json()).error, /上传格式/);
  const tooLarge = new FormData();
  tooLarge.set("file", new Blob([new Uint8Array(20 * 1024 * 1024 + 100_001)]), "oversize.bin");
  assert.match((await request(`${prefix}/documents`, "POST", tooLarge, 413)).error, /20 MB/);

  const artifactBase = {
    stage: "candidates", format: "json", explanation: "按业务原文保留设备和维修记录之间的建模判断。",
    source_document_ids: [document.id], source_location: "第 1 段",
  };
  const baselineContent = JSON.stringify({ classes: ["设备", "TODO"] });
  const { artifact: baselineArtifact } = await request(`${prefix}/artifacts`, "POST", {
    ...artifactBase, title: "初始候选模型", content: baselineContent,
  }, 201);
  const definitions = [
    { label: "保留维修记录概念", stage: "candidates", kind: "contains", expected: "维修记录" },
    { label: "不遗留占位内容", stage: "candidates", kind: "not_contains", expected: "TODO" },
    { label: "具有关系字段", stage: "candidates", kind: "json_path", expected: "relations" },
    { label: "人工确认关系语义", stage: "candidates", kind: "manual", expected: "确认关系方向与基数符合业务资料" },
    { label: "最终模型包含设备", stage: "confirmed", kind: "contains", expected: "设备" },
  ];
  const rules = [];
  for (const definition of definitions) {
    const { rule } = await request(`${prefix}/rules`, "POST", definition, 201);
    rules.push(rule);
  }
  await request(`${prefix}/rules`, "POST", { ...definitions[0], expected: "" }, 400);
  await request(`${prefix}/rules`, "POST", { ...definitions[2], expected: "__proto__.polluted" }, 400);

  const { run: first } = await request(`${prefix}/runs`, "POST", {}, 201);
  assert.deepEqual(first.summary, { pass: 0, fail: 3, pending: 2, total: 5 });
  assert.equal(first.snapshot.artifacts[0].id, baselineArtifact.id);
  assert.equal(first.trigger, "manual");
  assert.ok(first.snapshot_hash);

  const improvedContent = JSON.stringify({ classes: ["设备", "维修记录"], relations: [{ from: "维修记录", to: "设备", label: "维修对象" }] });
  await request(`${prefix}/artifacts`, "POST", {
    ...artifactBase, title: "修正后的候选模型", content: improvedContent,
  }, 201);
  const { run: second } = await request(`${prefix}/runs`, "POST", {}, 201);
  assert.deepEqual(second.summary, { pass: 3, fail: 0, pending: 2, total: 5 });
  assert.equal(second.previous_run_id, first.id);
  assert.notEqual(second.snapshot_hash, first.snapshot_hash);
  const frozen = (await request(`${prefix}/runs/${first.id}`)).run;
  assert.equal(frozen.snapshot.artifacts[0].content, baselineContent);
  assert.deepEqual(frozen.summary, first.summary);
  console.log("PASS source upload/download, stage evidence, rule evaluation, improvement and immutable baseline");

  const reviewText = "自动规则已通过，但关系基数仍需工艺同事确认；不能据此宣称建模完全正确。";
  const { run: reviewed } = await request(`${prefix}/runs/${second.id}`, "PATCH", {
    verdict: "needs_work", explanation: reviewText, reviewer: "评审人甲",
  });
  assert.equal(reviewed.reviews.length, 1);
  assert.equal(reviewed.reviews[0].explanation, reviewText);
  assert.equal(reviewed.summary.pending, 2, "human review must not silently convert pending checks into auto passes");
  const { run: rereviewed } = await request(`${prefix}/runs/${second.id}`, "PATCH", {
    verdict: "inconclusive", explanation: "补充证据后再确认，保留上一轮意见。", reviewer: "评审人乙",
  });
  assert.equal(rereviewed.reviews.length, 2);
  const report = await fetch(`${base}${prefix}/runs/${second.id}/report`);
  assert.equal(report.status, 200);
  const reportText = await report.text();
  for (const fragment of [modelCase.title, document.filename, "维修记录", "第 1 段", reviewText]) assert.ok(reportText.includes(fragment), `report missing ${fragment}`);
  await request(`${prefix}/rules`, "PATCH", { id: rules[0].id, enabled: false });
  const afterRuleEdit = (await request(`${prefix}/runs/${second.id}`)).run;
  assert.equal(afterRuleEdit.snapshot.rules.find((r) => r.id === rules[0].id).enabled, true);
  await request(`${prefix}/rules`, "PATCH", { id: rules[0].id, enabled: true });
  console.log("PASS append-only human reviews, frozen rules and explanatory report");

  await request(`${prefix}/schedule`, "PATCH", { enabled: "yes" }, 400);
  await request(`${prefix}/schedule`, "PATCH", { enabled: true, cadence: "hourly" }, 400);
  await request(`${prefix}/schedule`, "PATCH", { enabled: true, next_run_at: "2020-01-01T00:00:00Z" }, 400);
  const firstDue = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const { schedule } = await request(`${prefix}/schedule`, "PATCH", { enabled: true, cadence: "daily", next_run_at: firstDue });
  assert.equal(schedule.next_run_at, firstDue);
  assert.equal(schedule.enabled, true);

  if (process.env.CASE_SMOKE_SCHEDULER === "1") {
    const competitors = await Promise.all([schedulerProcess(firstDue), schedulerProcess(firstDue)]);
    assert.equal(competitors.reduce((total, tick) => total + tick.created, 0), 1, "same occurrence must run once across competing worker processes");
    for (const tick of competitors) assert.equal(tick.failed, 0);
    const afterTick = await request(prefix);
    const scheduled = afterTick.runs.filter((run) => run.scheduled_for === firstDue);
    assert.equal(scheduled.length, 1);
    assert.equal(scheduled[0].trigger, "scheduled");
    assert.deepEqual(scheduled[0].summary, second.summary);
    assert.equal(afterTick.schedule.last_run_at, firstDue);
    const next = new Date(Date.parse(firstDue) + 24 * 60 * 60 * 1000).toISOString();
    assert.equal(afterTick.schedule.next_run_at, next);
    assert.equal((await schedulerProcess(firstDue)).created, 0);
    const late = new Date(Date.parse(firstDue) + 10 * 24 * 60 * 60 * 1000).toISOString();
    assert.equal((await schedulerProcess(late)).created, 1, "overdue schedules must not create a catch-up flood");
    const afterLate = await request(prefix);
    assert.equal(afterLate.runs.length, 4);
    assert.equal(afterLate.schedule.next_run_at, new Date(Date.parse(late) + 24 * 60 * 60 * 1000).toISOString());
    // Restore heartbeat to real time after injected-clock tests.
    await schedulerProcess(new Date().toISOString());
    assert.equal((await request("/api/cases")).worker.online, true);
    console.log("PASS cross-process scheduler deduplication, persistent next date, restart catch-up and worker heartbeat");
  }
  const { schedule: disabled } = await request(`${prefix}/schedule`, "PATCH", { enabled: false });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.next_run_at, null);
  if (process.env.CASE_SMOKE_SCHEDULER === "1") {
    assert.equal((await schedulerProcess(new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString())).created, 0);
    await schedulerProcess(new Date().toISOString());
  }
  console.log("PASS schedule validation and disabling");
  console.log(`PASS case workflow: ${modelCase.id}`);
}

main().catch((error) => { console.error("FAIL case workflow:", error); process.exitCode = 1; });
