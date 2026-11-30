/** Prepare a reproducible, isolated demo through the application's public API. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const workspace = fileURLToPath(new URL("../", import.meta.url));
const options = new Set(process.argv.slice(2));
if ([...options].some(option => !["--check", "--skip-build"].includes(option))) {
  console.error("用法：pnpm demo [--check] [--skip-build]");
  process.exit(1);
}
const port = Number(process.env.DEMO_PORT ?? 0);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error("DEMO_PORT 须为 0–65535 的整数；0 表示自动选择可用端口。");
  process.exit(1);
}

const children = new Set();
let stopping = false;
let stop;
const stopped = new Promise(resolve => { stop = resolve; });
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop(0));
function launch(args, env, label) {
  const child = spawn(process.execPath, args, { cwd: workspace, env, stdio: ["ignore", "pipe", "pipe"] });
  children.add(child);
  child.once("error", error => { console.error(`${label}启动失败：${error.message}`); stop(1); });
  child.once("close", (code, signal) => {
    children.delete(child);
    if (!stopping) {
      console.error(`${label}已退出（${code ?? signal}）。`);
      stop(1);
    }
  });
  child.stderr.on("data", chunk => process.stderr.write(chunk));
  return child;
}
async function shutdown() {
  stopping = true;
  await Promise.all([...children].map(child => new Promise(resolve => {
    child.once("close", resolve);
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
    child.once("close", () => clearTimeout(timer));
    child.kill("SIGTERM");
  })));
}
async function build() {
  console.log("正在构建演示页面…");
  const pnpm = process.env.npm_execpath;
  const child = pnpm
    ? spawn(process.execPath, [pnpm, "build"], { cwd: workspace, stdio: "inherit" })
    : spawn("pnpm", ["build"], { cwd: workspace, stdio: "inherit" });
  children.add(child);
  await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("close", code => {
      children.delete(child);
      if (code === 0) resolve(); else reject(new Error("构建未完成，请先修复构建错误。"));
    });
  });
}
async function startServer(env) {
  const child = launch(["--import", "tsx", "server/src/index.ts", "--serve-portal"], env, "演示网页服务");
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("演示网页服务启动超时。")), 30_000);
    const cleanup = () => clearTimeout(timer);
    child.once("error", error => { cleanup(); reject(error); });
    child.once("close", () => { cleanup(); reject(new Error("演示网页服务未能保持运行；检查端口或构建输出。")); });
    child.stdout.on("data", chunk => {
      output = (output + chunk).slice(-8192);
      const address = /OntologyEvaluation listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
      if (address) { cleanup(); resolve(address); }
    });
  });
}

async function prepare(base) {
  async function request(route, method = "GET", body) {
    const multipart = body instanceof FormData;
    const response = await fetch(base + route, {
      method,
      headers: body && !multipart ? { "Content-Type": "application/json" } : undefined,
      body: body ? multipart ? body : JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10_000),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(`${method} ${route}: ${data.error || response.status}`);
    return data;
  }
  const { case: scenario } = await request("/api/cases", "POST", {
    title: "演示｜设备维修本体：三方案对比（合成样例）",
    concern: "同一份维修资料，三个方案能否保留维修记录与设备的关系，并区分候选原因与确认原因？",
    expected_outcome: "展示逐项检查差异、原始证据、人工判断和改进历史；不代表任何真实厂家的性能。",
    reporter: "pnpm demo · 合成样例",
  });
  const prefix = `/api/cases/${scenario.id}`;
  const compare = `${prefix}/comparisons`;
  const source = [
    "# 设备维修合成资料",
    "本资料和甲乙丙方案均为演示人工构造，不是实际厂商输出。",
    "设备 D-01 有维修记录 R-01。每条维修记录（RepairRecord）通过维修对象（repairsDevice）关联一台设备（Device）。",
    "维修时发现环境湿度偏高，它只是待排查的候选因素，不能确认是唯一根因（soleRootCause）。",
    "请保留实体、关系和上述不确定性，并由人工核对关系方向。",
  ].join("\n\n");
  const upload = new FormData();
  upload.set("file", new Blob([source], { type: "text/markdown" }), "设备维修-合成资料.md");
  upload.set("source_note", "可复现的合成演示资料；不含真实客户数据。第 3 段定义维修对象关系，第 4 段保留原因不确定性。");
  const { document } = await request(`${prefix}/documents`, "POST", upload);
  for (const rule of [
    { label: "保留维修记录概念", kind: "contains", expected: "RepairRecord" },
    { label: "保留维修对象关系", kind: "contains", expected: "repairsDevice" },
    { label: "不将候选因素断言为唯一根因", kind: "not_contains", expected: "soleRootCause" },
    { label: "人工核对关系方向与业务含义", kind: "manual", expected: "核对维修记录 → 设备的方向；文字出现不等于语义正确。" },
  ]) await request(`${prefix}/rules`, "POST", { ...rule, stage: "candidates" });

  const models = [
    { classes: ["Device", "RepairRecord"], relationships: [], cause_status: "candidate" },
    { classes: ["Device", "RepairRecord"], relationships: [{ name: "repairsDevice", domain: "RepairRecord", range: "Device" }], cause_status: "candidate" },
    { classes: ["Device", "RepairRecord"], relationships: [{ name: "repairsDevice", domain: "RepairRecord", range: "Device" }], cause_status: "soleRootCause" },
  ];
  const variants = [];
  async function artifact(variant, model, explanation) {
    return request(`${compare}/variants/${variant.id}/artifacts`, "POST", {
      stage: "candidates", title: `${variant.name} · 候选本体`, format: "json",
      content: JSON.stringify(model, null, 2), explanation,
      source_document_ids: [document.id], source_location: "第 3、4 段：维修对象关系与候选原因",
    });
  }
  for (const [index, label] of ["甲", "乙", "丙"].entries()) {
    const { variant } = await request(`${compare}/variants`, "POST", {
      name: `方案${label}（合成样例）`, platform_label: `演示方案${label}`, version: "演示 v1",
      notes: "人工构造的教学样例，未经真实厂商平台生成；仅展示本工具如何比较与复核。",
    });
    variants.push(variant);
    await artifact(variant, models[index], ["刻意缺失维修对象关系。", "保留维修对象关系及原因不确定性。", "刻意把候选因素错误写为唯一根因。"][index]);
  }
  const selection = { mode: "stored", variant_ids: variants.map(variant => variant.id), baseline_variant_id: variants[0].id };
  const { run: first } = await request(`${compare}/runs`, "POST", selection);
  assert.deepEqual(first.members.map(member => member.summary), [
    { pass: 2, fail: 1, pending: 1, total: 4 },
    { pass: 3, fail: 0, pending: 1, total: 4 },
    { pass: 2, fail: 1, pending: 1, total: 4 },
  ]);
  async function review(run, index, verdict, explanation) {
    await request(`${compare}/runs/${run.id}`, "PATCH", {
      variant_id: variants[index].id, verdict, explanation: `合成样例人工判断：${explanation}`, reviewer: "演示评审",
    });
  }
  await review(first, 0, "needs_work", "维修记录未关联设备，需要补齐维修对象关系。");
  await review(first, 1, "accepted", "本样例的维修对象方向与资料一致，也保留了原因不确定性。");
  await review(first, 2, "needs_work", "资料仅说明候选因素，不能写为唯一根因。");
  await artifact(variants[0], models[1], "第二轮已补齐维修对象关系；保留第一轮的缺失关系快照。");
  const { run: improved } = await request(`${compare}/runs`, "POST", selection);
  assert.equal(improved.benchmark_hash, first.benchmark_hash);
  assert.equal(improved.members[0].summary.pass, 3);
  await review(improved, 0, "accepted", "补齐关系后，本样例的关系方向和业务含义已核对。");
  await review(improved, 1, "accepted", "沿用正确样例，本轮再次核对其关系方向与资料一致。");
  await review(improved, 2, "needs_work", "本轮仍把候选因素写为唯一根因，应继续修改。");
  const frozen = (await request(`${compare}/runs/${first.id}`)).run;
  assert.equal(frozen.members[0].summary.fail, 1);
  assert.equal(frozen.members[0].reviews.length, 1);
  const reportUrl = `${base}${compare}/runs/${improved.id}/report`;
  const report = await fetch(reportUrl).then(response => response.text());
  assert.match(report, /合成样例人工判断/);
  for (let attempt = 0; attempt < 50; attempt++) {
    if ((await request(compare)).worker.online) break;
    if (attempt === 49) throw new Error("后台 worker 未报告在线，演示尚未就绪。");
    await delay(100);
  }
  return {
    home_url: `${base}/?demo_case=${scenario.id}`,
    case_id: scenario.id,
    case_url: `${base}${prefix.replace("/api", "")}`,
    compare_url: `${base}${prefix.replace("/api", "")}/compare?view=results&run=${improved.id}`,
    first_run_id: first.id, improved_run_id: improved.id, report_url: reportUrl,
  };
}

let dataRoot;
try {
  if (!options.has("--skip-build")) await build();
  dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ontology-leader-demo-"));
  // The demo never inherits the real data root, platform endpoints or API keys.
  const env = {
    PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin`, TMPDIR: os.tmpdir(),
    ONTOLOGY_DATA_ROOT: dataRoot, HOST: "127.0.0.1", PORT: String(port), NODE_ENV: "production",
  };
  const base = await startServer(env);
  const worker = launch(["--import", "tsx", "server/src/worker.ts"], env, "演示后台 worker");
  worker.stdout.resume();
  const demo = await prepare(base);
  fs.writeFileSync(path.join(dataRoot, "demo-session.json"), JSON.stringify({ ...demo, data_root: dataRoot }, null, 2));
  console.log(`\n演示已就绪：${demo.home_url}`);
  console.log(`三方案比较：${demo.compare_url}`);
  console.log(`本轮报告：${demo.report_url}`);
  console.log(`隔离数据：${dataRoot}`);
  console.log("全部为合成甲乙丙样例；无需模型，不代表任何真实厂商实测。");
  console.log("演示步骤：打开比较页 → 运行结果 → 逐项规则检查 → 切换上一轮 → 展开证据与人工判断 → 下载报告。");
  console.log("首轮：甲缺关系，乙满足自动规则，丙误判根因。第二轮：甲补齐关系，第一轮快照仍保留。");
  if (options.has("--check")) {
    const html = await fetch(demo.compare_url, { headers: { Accept: "text/html" } });
    assert.equal(html.status, 200);
    assert.match(html.headers.get("content-type"), /text\/html/);
    console.log("PASS demo：三方案检查差异、改进、历史快照、人工判断、报告、worker 与页面直达。");
  } else {
    console.log("按 Ctrl+C 同时停止网页与 worker；演示记录保留在上述临时目录。再次运行会建立新的隔离演示。\n");
    process.exitCode = await stopped;
  }
} catch (error) {
  console.error(`演示启动失败：${error.message}`);
  process.exitCode = 1;
} finally {
  await shutdown();
  if (dataRoot) console.log(`演示数据保留于：${dataRoot}`);
}
