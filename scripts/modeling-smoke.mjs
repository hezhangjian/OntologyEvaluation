/** Exercise modeling through the real UI against an empty, isolated local service. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawn } from "node:child_process";
import { chromium } from "playwright";
import { smokeEnvironment, startSmokeServer, workspace } from "./smoke-server.mjs";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "modeling-smoke-"));
const env = smokeEnvironment(root);
const dev = process.argv.includes("--dev");
const server = dev ? startPrivateApi() : startSmokeServer(env);
let vite;
let browser;
let page;
let base;
let complete = false;
let phase = "start private server";
const browserErrors = [];
const blockedRequests = [];
const mutations = [];

function startPrivateApi() {
  const child = spawn(process.execPath, ["--import", "tsx", "server/src/index.ts"], { cwd: workspace, env, stdio: ["ignore", "pipe", "inherit"] });
  const ended = new Promise(resolve => child.once("close", resolve));
  const ready = new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("Private API did not start")), 30_000);
    child.once("error", reject);
    child.once("exit", code => reject(new Error(`Private API exited: ${code}`)));
    child.stdout.on("data", data => {
      output = (output + data).slice(-4096);
      const address = /OntologyEvaluation listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
      if (address) { clearTimeout(timer); resolve(address); }
    });
    child.once("close", () => clearTimeout(timer));
  });
  return { ready, async stop() { child.kill("SIGTERM"); await ended; } };
}

async function read(route) {
  assert.ok(route.startsWith("/api/"), "Read assertions must use our local API");
  const response = await fetch(base + route, { signal: AbortSignal.timeout(10_000) });
  const data = await response.json();
  assert.ok(response.ok, `${route}: ${data.error || response.status}`);
  return data;
}

async function step(name, action) {
  phase = name;
  await action();
  console.log(`PASS modeling: ${name}`);
}

async function submit(route, method, action) {
  const [response] = await Promise.all([
    page.waitForResponse(response => response.url() === base + route && response.request().method() === method),
    action(),
  ]);
  const result = await response.json();
  assert.ok(response.ok(), `${method} ${route}: ${result.error || response.status()}`);
  return result;
}

async function seed(route, body) {
  const response = await fetch(base + route, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const result = await response.json();
  assert.ok(response.ok, result.error);
  return result;
}

async function selectedTab(name, expected) {
  const tab = page.getByRole("tab", { name });
  await page.waitForURL(url => url.searchParams.get("tab") === expected);
  await tab.locator('xpath=self::*[@aria-selected="true"]').waitFor();
  assert.equal(await tab.getAttribute("aria-selected"), "true");
  assert.equal(new URL(page.url()).searchParams.get("tab"), expected);
}

async function fieldValue(locator, expected) {
  const input = await locator.elementHandle();
  assert.ok(input, "The expected form field must exist");
  await page.waitForFunction(({ input, expected }) => input.value === expected, { input, expected });
  assert.equal(await locator.inputValue(), expected);
}

async function workflow() {
  const title = "浏览器验收：维修对象关系";
  const initial = JSON.stringify({ classes: ["Device", "RepairRecord"], relationships: [] }, null, 2);
  const revised = JSON.stringify({
    classes: ["Device", "RepairRecord"],
    relationships: [{ name: "repairsDevice", domain: "RepairRecord", range: "Device" }],
  }, null, 2);
  const reviewText = "合成验收人工复核：维修记录缺少维修对象关系，应补齐后再检查。";
  let caseId;
  let api;
  let caseUrl;
  let firstArtifact;
  let firstRun;
  let reviewed;
  let secondArtifact;
  let secondRun;
  const modelPanel = () => page.getByRole("tabpanel", { name: "建模后" });
  const rulesPanel = () => page.getByRole("tabpanel", { name: "建模前" });

  await step("create an empty modeling case from the modeling home", async () => {
    assert.equal((await page.goto(base + "/modeling")).status(), 200);
    assert.equal(await page.getByRole("link", { name: "新建评估", exact: true }).count(), 1);
    await page.getByRole("link", { name: "新建评估", exact: true }).click();
    await page.getByLabel("评估名称").fill(title);
    await page.getByLabel("想重点检查什么？").fill("确认维修记录保留 repairsDevice 维修对象关系。");
    await page.getByLabel("通过标准（选填）").fill("每条维修记录都关联对应设备。");
    const created = await submit("/api/cases", "POST", () => page.getByRole("button", { name: "创建评估", exact: true }).click());
    caseId = created.case.id;
    api = `/api/cases/${caseId}`;
    caseUrl = `${base}/cases/${caseId}`;
    await page.waitForURL(url => url.pathname === `/cases/${caseId}`);
    await selectedTab("建模前", "before");
    assert.deepEqual(await page.getByRole("tab").allTextContents(), ["1建模前", "2资料", "3建模后"]);
    await rulesPanel().getByRole("button", { name: "下一步：准备资料" }).click();
    await selectedTab("资料", "materials");
    await page.getByRole("heading", { name: "上传原始资料" }).waitFor();
    await page.goBack();
    await selectedTab("建模前", "before");
    await page.goForward();
    await selectedTab("资料", "materials");
    await page.getByRole("tab", { name: "建模后" }).click();
    await selectedTab("建模后", "after");
    await modelPanel().getByRole("button", { name: "导入或粘贴本体" }).click();
    const detail = await read(api);
    assert.equal(detail.documents.length, 0);
    assert.equal(detail.artifacts.length, 0);
    assert.equal(detail.rules.length, 0);
    assert.equal(detail.case.expected_outcome, "每条维修记录都关联对应设备。");
  });

  await step("import a JSON model through the file picker", async () => {
    await modelPanel().getByLabel(/^从文件导入（也可直接粘贴）/).setInputFiles({
      name: "维修候选本体.json", mimeType: "application/json", buffer: Buffer.from(initial),
    });
    await fieldValue(modelPanel().getByLabel("本体名称"), "维修候选本体");
    await fieldValue(modelPanel().getByLabel("内容格式"), "json");
    await fieldValue(modelPanel().getByLabel("本体内容"), initial);
  });

  await step("reject a malformed JSON file without replacing the existing draft", async () => {
    const before = mutations.length;
    await modelPanel().getByLabel(/^从文件导入（也可直接粘贴）/).setInputFiles({
      name: "malformed.json", mimeType: "application/json", buffer: Buffer.from('{"classes": ['),
    });
    await modelPanel().getByRole("alert").filter({ hasText: "不是有效 JSON" }).first().waitFor();
    await fieldValue(modelPanel().getByLabel("本体名称"), "维修候选本体");
    await fieldValue(modelPanel().getByLabel("内容格式"), "json");
    await fieldValue(modelPanel().getByLabel("本体内容"), initial);
    assert.equal(mutations.length, before, "A malformed file must not submit or replace the existing draft");
    assert.equal((await read(api)).artifacts.length, 0);
  });

  await step("retain the unsaved model across tabs and refresh", async () => {
    await page.getByRole("tab", { name: "建模前" }).click();
    await selectedTab("建模前", "before");
    assert.equal((await page.reload()).status(), 200);
    await selectedTab("建模前", "before");
    await page.getByRole("tab", { name: "建模后" }).click();
    await selectedTab("建模后", "after");
    await fieldValue(modelPanel().getByLabel("本体内容"), initial);
    assert.equal((await page.reload()).status(), 200);
    await selectedTab("建模后", "after");
    await fieldValue(modelPanel().getByLabel("本体名称"), "维修候选本体");
    await fieldValue(modelPanel().getByLabel("本体内容"), initial);
    assert.equal((await read(api)).artifacts.length, 0, "A draft must not be persisted as a model artifact");
  });

  await step("reject typed malformed JSON without submitting or losing the draft", async () => {
    const invalid = '{"classes": [';
    await modelPanel().getByLabel("本体内容").fill(invalid);
    const before = mutations.length;
    await modelPanel().getByRole("button", { name: "保存本体结果", exact: true }).click();
    await modelPanel().getByRole("alert").filter({ hasText: "不是有效 JSON" }).first().waitFor();
    assert.equal(mutations.length, before, "Invalid JSON must be rejected before any write request");
    await fieldValue(modelPanel().getByLabel("本体内容"), invalid);
    assert.equal((await read(api)).artifacts.length, 0);
    await modelPanel().getByLabel("本体内容").fill(initial);
    const result = await submit(`${api}/artifacts`, "POST", () => modelPanel().getByRole("button", { name: "保存本体结果", exact: true }).click());
    firstArtifact = result.artifact;
    assert.equal(firstArtifact.stage, "candidates");
    assert.equal(firstArtifact.format, "json");
    assert.equal(firstArtifact.content, initial);
    await modelPanel().getByText("查看原始结果：维修候选本体", { exact: false }).waitFor();
    assert.equal((await read(api)).artifacts.length, 1);
  });

  await step("add a candidate-model requirement and check the saved model", async () => {
    await modelPanel().getByRole("button", { name: "查看检查要求", exact: true }).click();
    await selectedTab("建模前", "before");
    await rulesPanel().getByText("检查方式与阶段", { exact: true }).click();
    await fieldValue(rulesPanel().getByLabel("检查哪个阶段"), "candidates");
    await rulesPanel().getByLabel("检查名称").fill("保留维修对象关系");
    await rulesPanel().getByLabel("如何检查").selectOption("contains");
    await rulesPanel().getByLabel(/^要匹配的文字/).fill("repairsDevice");
    const result = await submit(`${api}/rules`, "POST", () => rulesPanel().getByRole("button", { name: "保存检查要求", exact: true }).click());
    assert.equal(result.rule.stage, "candidates");
    await page.getByRole("tab", { name: "建模后" }).click();
    const evaluated = await submit(`${api}/runs`, "POST", () => modelPanel().getByRole("button", { name: "检查已有结果", exact: true }).click());
    firstRun = evaluated.run;
    assert.deepEqual(firstRun.summary, { pass: 0, fail: 1, pending: 0, total: 1 });
    await modelPanel().getByText("保留维修对象关系", {exact: true}).waitFor();
    await modelPanel().getByRole("link", { name: "检查报告 / 人工复核" }).click();
    await page.waitForURL(`${caseUrl}/runs/${firstRun.id}`);
    await page.getByRole("heading", { name: "检查结果与上轮变化", exact: true }).waitFor();
    assert.equal(firstRun.snapshot.artifacts[0].id, firstArtifact.id);
  });

  await step("append a human review and return to the correct history tab", async () => {
    await page.getByLabel("整体复核判断").selectOption("needs_work");
    await page.getByLabel("复核人").fill("浏览器验收");
    await page.getByLabel("准备怎样向对方解释？").fill(reviewText);
    const result = await submit(`${api}/runs/${firstRun.id}`, "PATCH", () => page.getByRole("button", { name: "追加人工复核说明", exact: true }).click());
    reviewed = result.run;
    assert.equal(reviewed.reviews.length, 1);
    assert.equal(reviewed.reviews[0].explanation, reviewText);
    assert.deepEqual(reviewed.summary, firstRun.summary);
    await page.getByText(reviewText, { exact: true }).waitFor();
    assert.equal((await page.reload()).status(), 200);
    await page.getByText(reviewText, { exact: true }).waitFor();
    await page.getByRole("link", { name: "返回评估记录", exact: true }).click();
    await selectedTab("建模后", "history");
    assert.equal(new URL(page.url()).pathname, `/cases/${caseId}`);
    const history = modelPanel().locator("details").filter({ has: page.getByText(/^全部运行记录/) });
    await history.locator(`a[href="/cases/${caseId}/runs/${firstRun.id}"]`).waitFor();
    assert.equal((await page.reload()).status(), 200);
    await selectedTab("建模后", "history");
  });

  await step("revise an existing artifact as a new version and evaluate again", async () => {
    await page.getByRole("tab", { name: "建模后" }).click();
    await selectedTab("建模后", "after");
    await modelPanel().getByText("查看原始结果：维修候选本体", {exact: false}).click();
    await modelPanel().getByRole("button", { name: "以此版本起草修订", exact: true }).click();
    await fieldValue(modelPanel().getByLabel("本体内容"), initial);
    await modelPanel().getByLabel("本体内容").fill(revised);
    const stillOriginal = await read(api);
    assert.equal(stillOriginal.artifacts.length, 1);
    assert.equal(stillOriginal.artifacts[0].content, initial);
    const result = await submit(`${api}/artifacts`, "POST", () => modelPanel().getByRole("button", { name: "保存为新修订", exact: true }).click());
    secondArtifact = result.artifact;
    assert.notEqual(secondArtifact.id, firstArtifact.id);
    assert.equal(secondArtifact.content, revised);
    await modelPanel().getByText("共 2 版", { exact: true }).waitFor();
    const evaluated = await submit(`${api}/runs`, "POST", () => modelPanel().getByRole("button", { name: "检查已有结果", exact: true }).click());
    secondRun = evaluated.run;
    assert.notEqual(secondRun.id, firstRun.id);
    assert.equal(secondRun.previous_run_id, firstRun.id);
    assert.deepEqual(secondRun.summary, { pass: 1, fail: 0, pending: 0, total: 1 });
    assert.equal(secondRun.snapshot.artifacts[0].id, secondArtifact.id);
    assert.equal(secondRun.reviews.length, 0, "A new run must not inherit an old human review");
    await modelPanel().getByRole("link", { name: "检查报告 / 人工复核" }).click();
    await page.waitForURL(`${caseUrl}/runs/${secondRun.id}`);
    await page.getByRole("heading", { name: "检查结果与上轮变化", exact: true }).waitFor();
  });

  await step("preserve the first run, model content and human review", async () => {
    const frozen = (await read(`${api}/runs/${firstRun.id}`)).run;
    assert.deepEqual(frozen, reviewed, "A later artifact and run must not change the reviewed historical run");
    const detail = await read(api);
    assert.equal(detail.artifacts.length, 2);
    assert.equal(detail.runs.length, 2);
    assert.equal(detail.artifacts.find(artifact => artifact.id === firstArtifact.id).content, initial);
    assert.equal(detail.artifacts.find(artifact => artifact.id === secondArtifact.id).content, revised);
    assert.equal((await read("/api/cases")).cases.length, 1);
    await page.getByRole("link", { name: "查看上一轮快照", exact: true }).click();
    await page.waitForURL(`${caseUrl}/runs/${firstRun.id}`);
    await page.getByText(reviewText, { exact: true }).waitFor();
    const frozenGraph = page.getByRole("region", { name: "本轮快照图谱" }).getByRole("region", { name: "右侧结果", exact: true });
    await frozenGraph.getByRole("button", { name: "RepairRecord · 类", exact: true }).waitFor();
    await frozenGraph.getByText("查看原始结果", { exact: true }).click();
    await frozenGraph.locator("pre").filter({ hasText: '"relationships": []' }).waitFor();
    assert.deepEqual(mutations.map(entry => [entry.method, new URL(entry.url).pathname]), [
      ["POST", "/api/cases"], ["POST", `${api}/artifacts`], ["POST", `${api}/rules`],
      ["POST", `${api}/runs`], ["PATCH", `${api}/runs/${firstRun.id}`],
      ["POST", `${api}/artifacts`], ["POST", `${api}/runs`],
    ], "Only explicit UI saves may write; no duplicate saves or generation calls are expected");
  });
}

async function storedPlatformWorkflow() {
  const { case: item } = await seed("/api/cases", { title: "已保存的平台结果", concern: "核对设备概念" });
  const url = `/cases/${item.id}`;
  const api = `/api${url}`;
  const comparison = `${api}/comparisons`;
  await seed(`${api}/rules`, { label: "设备概念存在", stage: "candidates", kind: "contains", expected: "Device" });
  const fixture = [];
  for (const [name, content] of [["Semantica", '{"classes":["Device"]}'], ["AutoOntology", '{"terms":["Equipment"]}']]) {
    const { variant } = await seed(`${comparison}/variants`, { name, platform_label: name, version: "fixture" });
    const { artifact } = await seed(`${comparison}/variants/${variant.id}/artifacts`, { title: `${name} 导出`, stage: "candidates", format: "json", content });
    fixture.push({ variant, artifact });
  }
  const [a, b] = fixture;
  const emptySelection = await fetch(base + comparison, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ document_ids: [] }) });
  assert.ok(emptySelection.ok);
  const { run: historical } = await seed(`${comparison}/runs`, { mode: "stored", variant_ids: [a.variant.id, b.variant.id], baseline_variant_id: a.variant.id });
  const after = page.getByRole("tabpanel", { name: "建模后" });
  const semantica = after.getByRole("article", { name: "Semantica 的结果" });
  const auto = after.getByRole("article", { name: "AutoOntology 的结果" });
  await step("open saved platform outputs and recheck without generation", async () => {
    const before = mutations.length;
    await page.goto(base + url);
    await semantica.getByText("查看原始结果：Semantica 导出").click();
    assert.equal(await semantica.locator("pre:visible").textContent(), a.artifact.content);
    await auto.getByText("查看原始结果：AutoOntology 导出").click();
    assert.equal(await auto.locator("pre:visible").textContent(), b.artifact.content);
    await auto.getByText(/设备概念存在/).waitFor();
    await auto.getByText(/待复核/).waitFor();
    assert.equal(mutations.length, before, "Opening saved output must not generate or prepare a platform");
    const { run } = await submit(`${comparison}/runs`, "POST", () => auto.getByRole("button", { name: "检查已有结果" }).click());
    assert.equal(run.mode, "stored");
    assert.equal(run.members[0].provenance, "manual");
    assert.equal(run.members[0].summary.fail, 1);
    assert.equal(run.members[0].artifacts[0].id, b.artifact.id);
    await auto.getByRole("link", { name: "检查报告 / 人工复核" }).click();
    await page.getByRole("region", { name: "平台报告" }).getByRole("table", { name: "平台检查结果对比矩阵" }).waitFor();
    await page.goto(`${base}${url}/compare?view=results&run=${historical.id}`);
    await page.waitForURL(address => address.pathname === url && address.searchParams.get("run") === historical.id);
    await selectedTab("建模后", "after");
    await page.getByRole("table", { name: "平台检查结果对比矩阵" }).getByText("Semantica", {exact: true}).waitFor();
    const saved = await read(comparison);
    assert.deepEqual(saved.runs.find(item => item.id === historical.id), historical);
    assert.equal(saved.variants.length, 2);
    assert.equal(saved.artifacts.length, 2);
    assert.deepEqual(mutations.slice(before).map(entry => [entry.method, new URL(entry.url).pathname]), [["POST", `${comparison}/runs`]]);
  });

  await step("rechecking with a historical report open selects the new round and keeps browser Back", async () => {
    const { run } = await submit(`${comparison}/runs`, "POST", () => auto.getByRole("button", { name: "检查已有结果" }).click());
    assert.notEqual(run.id, historical.id);
    assert.equal(run.mode, "stored");
    await page.waitForURL(address => address.searchParams.get("run") === run.id);
    const matrix = page.getByRole("table", { name: "平台检查结果对比矩阵" });
    await matrix.getByRole("columnheader", { name: "AutoOntology", exact: true }).waitFor();
    assert.equal(await matrix.getByRole("columnheader", { name: /Semantica/ }).count(), 0);
    await page.goBack();
    await page.waitForURL(address => address.searchParams.get("run") === historical.id);
    await matrix.getByRole("columnheader", { name: /Semantica/ }).waitFor();
  });

  await step("changing selected source flags the old pass without rewriting its evidence", async () => {
    const before = await read(comparison);
    const rules = (await read(api)).rules;
    assert.equal(historical.members[0].summary.pass, 1);
    assert.equal(historical.members[0].input_matches, true);
    const form = new FormData();
    form.set("file", new File(["New comparison input"], "new-source.txt"));
    const upload = await fetch(base + api + "/documents", { method: "POST", body: form });
    assert.ok(upload.ok);
    const { document } = await upload.json();
    assert.equal((await read(comparison)).input_hash, before.input_hash, "Uploading an unselected original does not change the input");
    const selection = await fetch(base + comparison, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ document_ids: [document.id] }) });
    assert.ok(selection.ok);
    const updated = await read(comparison);
    assert.notEqual(updated.input_hash, before.input_hash);
    assert.deepEqual(updated.runs, before.runs);
    assert.deepEqual(updated.artifacts, before.artifacts);
    assert.deepEqual((await read(api)).rules, rules);
    await page.reload();
    await semantica.getByText("资料或要求已更新，以下为上次检查。", { exact: true }).waitFor();
    await semantica.getByText("1 项通过", { exact: true }).waitFor();
    assert.equal(await semantica.getByText(/产物与本轮输入不一致/).count(), 0, "Do not reinterpret the historical input match");
  });
}

async function generationPreflightWorkflow() {
  const { case: item } = await seed("/api/cases", { title: "合成资料预检", concern: "确认输入按模式校验" });
  const api = `/api/cases/${item.id}`;
  const comparison = `${api}/comparisons`;
  const { platform: graph } = await seed("/api/platforms", { name: "离线图平台", adapter_type: "semantica-bridge", endpoint: "http://127.0.0.1:1", params: { mode: "graph_to_ontology" } });
  await seed("/api/platforms", { name: "离线单表平台", adapter_type: "auto-ontology-bridge", endpoint: "http://127.0.0.1:1", model_name: "fixture", params: { mode: "schema_to_terms", provider: "openai" } });
  const { variant } = await seed(`${comparison}/variants`, { name: graph.name, version: "保留已有设置", platform_id: graph.id });
  async function upload(name, contents) {
    const form = new FormData();
    form.set("file", new File([contents], name));
    const response = await fetch(`${base}${api}/documents`, { method: "POST", body: form });
    assert.ok(response.ok, await response.text());
  }
  await upload("bad-graph.json", "{}");
  await upload("source.txt", "This source must remain unchanged.");
  await step("require explicit input, reject mixed modes, reuse a variant and preflight before generation", async () => {
    const before = mutations.length;
    await page.goto(`${base}/cases/${item.id}?tab=materials`);
    const materials = page.getByRole("tabpanel", { name: "资料" });
    const start = materials.getByRole("button", { name: "开始建模" });
    await materials.getByRole("checkbox", { name: /离线图平台/ }).check();
    assert.equal(await materials.getByRole("checkbox", { name: "bad-graph.json" }).isChecked(), false);
    assert.equal(await start.isEnabled(), false);
    await materials.getByRole("checkbox", { name: "bad-graph.json" }).check();
    await materials.getByRole("checkbox", { name: /离线单表平台/ }).check();
    await materials.getByText(/不同任务，请分别运行/).waitFor();
    assert.equal(await start.isEnabled(), false);
    await materials.getByRole("checkbox", { name: /离线单表平台/ }).uncheck();
    await page.reload();
    await selectedTab("资料", "materials");
    await materials.getByRole("checkbox", { name: "bad-graph.json", checked: true }).waitFor();
    assert.equal(mutations.length, before, "Selections and reload must not write settings or create a variant");
    const [preflight] = await Promise.all([page.waitForResponse(response => response.url() === base + comparison + "/preflight"), start.click()]);
    assert.equal(preflight.status(), 400);
    const problem = (await preflight.json()).error;
    await materials.getByRole("alert").filter({ hasText: problem }).waitFor();
    const detail = await read(comparison);
    assert.equal(detail.runs.length, 0);
    assert.deepEqual(detail.variants, [variant]);
    assert.equal(detail.input_selection_explicit, true);
    const files = (await read(api)).documents;
    assert.deepEqual(files.map(file => file.filename).sort(), ["bad-graph.json", "source.txt"]);
    assert.deepEqual(detail.input_document_ids, [files.find(file => file.filename === "bad-graph.json").id]);
    assert.deepEqual(mutations.slice(before).map(entry => [entry.method, new URL(entry.url).pathname]), [["PATCH", comparison], ["POST", `${comparison}/preflight`]]);
  });
}

async function frozenVersionLabels() {
  const { case: item } = await seed("/api/cases", { title: "同一平台两版结果", concern: "区分固定模型" });
  const comparison = `/api/cases/${item.id}/comparisons`;
  const { platform } = await seed("/api/platforms", { name: "Semantica 两版验收", adapter_type: "semantica-bridge", endpoint: "http://127.0.0.1:1", model_name: "fixture-A", params: { mode: "text_to_ontology" } });
  async function setModel(model_name) {
    const response = await fetch(`${base}/api/platforms/${platform.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ model_name }) });
    assert.ok(response.ok, await response.text());
  }
  const ids = [];
  for (const [index, model] of ["fixture-A", "fixture-B"].entries()) {
    if (index) await setModel(model);
    const { variant } = await seed(`${comparison}/variants`, { name: platform.name, platform_id: platform.id, version: `建模 ${index + 1}` });
    assert.equal(variant.platform_snapshot.model_name, model);
    await seed(`${comparison}/variants/${variant.id}/artifacts`, { title: `产物 ${index + 1}`, stage: "candidates", format: "json", content: "{}" });
    ids.push(variant.id);
  }
  await setModel("fixture-current");
  await step("same-name results use frozen model labels in cards, comparison choices and baseline options", async () => {
    const before = mutations.length;
    await page.goto(`${base}/cases/${item.id}?tab=after`);
    const after = page.getByRole("tabpanel", { name: "建模后" });
    const picker = after.getByRole("group", { name: "选择对比结果" });
    const labels = ["Semantica 两版验收 · 第 1 版（fixture-A）", "Semantica 两版验收 · 第 2 版（fixture-B）"];
    for (const label of labels) {
      await after.getByRole("article", { name: `${label} 的结果`, exact: true }).waitFor();
      await picker.getByRole("checkbox", { name: label, exact: true }).check();
    }
    const baseline = after.getByRole("combobox", { name: "对照依据" });
    for (const [index, label] of labels.entries()) {
      await baseline.selectOption({ label });
      assert.equal(await baseline.inputValue(), ids[index]);
    }
    assert.equal(await after.getByText(/fixture-current/).count(), 0);
    assert.equal(mutations.length, before);
  });
}

async function graphWorkflow() {
  const { case: item } = await seed("/api/cases", { title: "图谱与快照验收", concern: "逐项核对实体、关系和出处" });
  const api = `/api/cases/${item.id}`;
  const url = `${base}/cases/${item.id}`;
  const comparisons = `${api}/comparisons`;
  async function upload(filename, value, type = "application/json") {
    const body = new FormData();
    body.set("file", new File([value], filename, { type }));
    const response = await fetch(base + `${api}/documents`, { method: "POST", body });
    assert.ok(response.ok, response.status);
    return (await response.json()).document;
  }
  const source = await upload("maintenance-graph.json", JSON.stringify({ entities: [
    { id: "repair-1", name: "Repair A", type: "RepairRecord" },
    { id: "device-1", name: "Pump A", type: "Device", properties: { serial: "SYNTHETIC-A", note: "<svg onload=alert(1)>" } },
  ], relationships: [{ source: "repair-1", target: "device-1", type: "repairsDevice" }] }));
  const unrelated = await upload("today.txt", "Today’s selection is unrelated.", "text/plain");
  const { variant: a } = await seed(`${comparisons}/variants`, { name: "图平台甲", platform_label: "甲", version: "v1" });
  const { variant: b } = await seed(`${comparisons}/variants`, { name: "图平台乙", platform_label: "乙", version: "v2" });
  const relations = [{ name: "repairsDevice", domain: "RepairRecord", range: "Device" }];
  async function artifact(variant, title, relationships, cause_status) {
    return (await seed(`${comparisons}/variants/${variant.id}/artifacts`, {
      title, stage: "candidates", format: "json", content: JSON.stringify({ classes: ["Device", "RepairRecord"], relationships, cause_status }), source_document_ids: [source.id],
    })).artifact;
  }
  const old = await artifact(a, "甲早期", [], "candidate");
  const other = await artifact(b, "乙当前", relations, "soleRootCause");
  const { run: frozen } = await seed(`${comparisons}/runs`, { mode: "stored", variant_ids: [a.id, b.id], baseline_variant_id: a.id });
  const revised = await artifact(a, "甲修订", relations, "candidate");
  const changed = await fetch(base + comparisons, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ document_ids: [unrelated.id] }) });
  assert.ok(changed.ok);
  const before = mutations.length;

  await step("inspect the original with keyboard, source path and safe text, and retain selection on polling", async () => {
    await page.goto(url + "?tab=before");
    const original = page.getByRole("region", { name: "建模前图谱" });
    const picker = original.getByRole("combobox", { name: "原始资料 / 初始模型" });
    await original.getByRole("paragraph").filter({ hasText: "Today’s selection is unrelated." }).waitFor();
    await picker.selectOption(`doc:${source.id}`);
    const pump = original.getByRole("button", { name: "Pump A · Device", exact: true });
    await pump.focus(); await pump.press("Enter");
    await original.getByRole("heading", { name: "Pump A · Device" }).waitFor();
    await original.getByText("$.entities[1]", { exact: true }).waitFor();
    assert.match(await original.locator("dd").filter({ hasText: "SYNTHETIC-A" }).textContent(), /<svg onload=alert\(1\)>/);
    assert.equal(await original.locator("svg[onload],pre:visible").count(), 0);
    assert.equal(await original.getByRole("link", { name: "maintenance-graph.json", exact: true }).getAttribute("href"), `${api}/documents/${source.id}`);
    await original.getByText("Repair A → repairsDevice", { exact: true }).click();
    await original.getByText("$.relationships[0]", { exact: true }).waitFor();
    await page.waitForResponse(response => response.url() === base + comparisons);
    assert.equal(await pump.getAttribute("aria-pressed"), "true");
    await page.reload();
    await fieldValue(original.getByRole("combobox"), `doc:${source.id}`);
    await pump.waitFor();
  });

  await step("compare actual sources and saved revisions in two responsive graph panes without writes", async () => {
    await page.getByRole("tab", { name: "建模后" }).click();
    const graph = page.getByRole("region", { name: "建模结果对比" });
    const left = graph.getByRole("region", { name: "左侧对照", exact: true });
    const right = graph.getByRole("region", { name: "右侧结果", exact: true });
    await left.getByRole("button", { name: "Pump A · Device", exact: true }).waitFor();
    await graph.getByText(/不同层次的结构/).waitFor();
    assert.equal(await graph.locator("pre:visible").count(), 0);
    await right.getByRole("combobox").selectOption(`artifact:${revised.id}`);
    await right.getByRole("button", { name: "RepairRecord · 类" }).click();
    await right.getByText("repairsDevice → Device", { exact: true }).waitFor();
    await right.getByText("$.classes[1]", { exact: true }).waitFor();
    await right.getByRole("button", { name: "放大", exact: true }).click();
    await right.getByRole("button", { name: "适应窗口" }).click();
    await left.getByRole("combobox").selectOption(`artifact:${old.id}`);
    await graph.getByText(/结构差异 · 1 项/).click();
    await graph.getByText(/新增关系：.*repairsDevice/).waitFor();
    await left.getByRole("combobox").selectOption(`artifact:${other.id}`);
    await graph.getByText(/变更模型信息：cause_status/).waitFor();
    await left.getByText(/模型信息 · cause_status/).click();
    await left.getByText("soleRootCause", { exact: true }).waitFor();
    await page.goBack();
    await fieldValue(left.getByRole("combobox"), `artifact:${old.id}`);
    await page.reload();
    await fieldValue(right.getByRole("combobox"), `artifact:${revised.id}`);
    await fieldValue(left.getByRole("combobox"), `artifact:${old.id}`);
    const wideLeft = await left.boundingBox(), wideRight = await right.boundingBox();
    assert.ok(wideLeft.x < wideRight.x && Math.abs(wideLeft.y - wideRight.y) < 3);
    await page.setViewportSize({ width: 390, height: 840 });
    const stackedLeft = await left.boundingBox(), stackedRight = await right.boundingBox();
    assert.ok(stackedRight.y >= stackedLeft.y + stackedLeft.height && Math.abs(stackedLeft.x - stackedRight.x) < 3);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    await page.setViewportSize({ width: 1440, height: 1000 });
  });

  await step("open a frozen platform round without substituting a later revision or today's selected source", async () => {
    await page.goto(`${url}?tab=after&detail=platform-report&run=${frozen.id}`);
    const graph = page.getByRole("region", { name: "本轮快照图谱", exact: true });
    const left = graph.getByRole("region", { name: "左侧对照", exact: true });
    const right = graph.getByRole("region", { name: "右侧结果", exact: true });
    await right.getByRole("combobox").selectOption(`artifact:${old.id}`);
    await left.getByRole("button", { name: "Pump A · Device", exact: true }).waitFor();
    assert.equal(await right.locator(`option[value="artifact:${revised.id}"]`).count(), 0);
    await right.getByRole("button", { name: "RepairRecord · 类" }).click();
    assert.equal(await right.getByText(/出向关系/).count(), 0);
    const missing = new URL(page.url());
    missing.searchParams.set("graph-left-snapshot", "doc:missing-original");
    await page.goto(missing.href);
    await left.getByRole("status").filter({ hasText: "所选记录不可用，未替换" }).waitFor();
    assert.equal(await left.getByRole("button", { name: /Pump A/ }).count(), 0);
    await page.reload();
    await fieldValue(left.getByRole("combobox"), "doc:missing-original");
    await left.getByRole("status").filter({ hasText: "所选记录不可用，未替换" }).waitFor();
    assert.equal(mutations.length, before);
    assert.deepEqual((await read(comparisons)).runs.find(run => run.id === frozen.id), frozen);
  });
}

async function graphGeometryWorkflow() {
  const { case: item } = await seed("/api/cases", { title: "图形边界与字段布局验收", concern: "边线不能穿过无关字段" });
  const api = `/api/cases/${item.id}`;
  const comparisons = `${api}/comparisons`;
  const fields = ["order_id", "customer_id", "order_date", "delivery_date", "total_amount"];
  const body = new FormData();
  body.set("file", new File([JSON.stringify({ table: { name: "sales_orders", columns: fields.map(name => ({ name, data_type: "text" })) } })], "sales-order-schema.json", { type: "application/json" }));
  const uploaded = await fetch(base + `${api}/documents`, { method: "POST", body });
  assert.ok(uploaded.ok);
  const { document: schema } = await uploaded.json();
  const { variant } = await seed(`${comparisons}/variants`, { name: "Auto-Ontology · 单表术语与字段映射", platform_label: "Auto-Ontology", version: "v1 / fixture-model" });
  async function save(title, contents, sources = []) {
    return (await seed(`${comparisons}/variants/${variant.id}/artifacts`, { title, stage: "candidates", format: "json", content: JSON.stringify(contents), source_document_ids: sources })).artifact;
  }
  const mapped = await save("订单字段映射", { terms: [{ name: "Sales Order", attributes: ["Sales Order ID", "Customer ID", "Order Date", "Delivery Date", "Total Order Amount"].map((display_name, i) => ({ display_name, source_column: fields[i] })) }], fallback_reason: null }, [schema.id]);
  const longName = "特种机电设备维护与检修记录管理系统编号ABC123";
  const loop = await save("中文类与自环", { classes: [longName], relationships: Array.from({ length: 9 }, (_, i) => ({ name: `自关联的长中文关系标签${i + 1}`, domain: longName, range: longName })) });
  const parallel = await save("并行关系", { classes: ["A", "B", "C", "D"], relationships: Array.from({ length: 24 }, (_, i) => ({ name: `并行边的长中文关系名称${i + 1}`, domain: i < 12 ? "A" : "B", range: i < 12 ? "C" : "D" })) });
  const semantica = await save("Semantica 图模式关系布局", {
    classes: [{ name: "Device", uri: "urn:Device" }, { name: "Repairrecord", uri: "urn:Repairrecord", metadata: { inferred_from: "RepairRecord" } }],
    properties: [{ name: "repairsDevice", type: "object", domain: ["RepairRecord"], range: ["Device"] }, { name: "name", type: "data", domain: ["Device", "Repairrecord"], range: "xsd:string" }],
  });
  const before = mutations.length;
  const left = page.getByRole("region", { name: "左侧对照", exact: true });
  const right = page.getByRole("region", { name: "右侧结果", exact: true });

  await step("render both five-field stars at readable scale with no crossing and collapse provenance", async () => {
    await page.goto(`${base}/cases/${item.id}?tab=after&graph-right=${encodeURIComponent(`artifact:${mapped.id}`)}`);
    await left.getByRole("button", { name: "delivery_date · text" }).waitFor();
    await right.getByRole("button", { name: "Delivery Date · 映射字段" }).waitFor();
    const stats = await page.locator(".model-graph-canvas").evaluateAll(canvases => canvases.map(canvas => {
      const svg = canvas.querySelector("svg");
      const boxes = [...svg.querySelectorAll(".model-graph-node")].map(node => {
        const { e: x, f: y } = node.transform.baseVal.getItem(0).matrix;
        const box = node.querySelector("rect").getBBox();
        return { x, y, w: box.width, h: box.height };
      });
      let intersectsNode = false;
      for (const path of svg.querySelectorAll(".model-graph-edge path")) {
        for (let i = 1; i < 80; i++) {
          const { x, y } = path.getPointAtLength(path.getTotalLength() * i / 80);
          if (boxes.some(box => x > box.x + .2 && x < box.x + box.w - .2 && y > box.y + .2 && y < box.y + box.h - .2)) intersectsNode = true;
        }
      }
      return { nodes: boxes.length, columns: new Set(boxes.map(box => box.x)).size, intersectsNode,
        scale: svg.getBoundingClientRect().width / svg.viewBox.baseVal.width, fits: canvas.scrollHeight <= canvas.clientHeight + 1 && canvas.scrollWidth <= canvas.clientWidth + 1,
        top: canvas.getBoundingClientRect().top };
    }));
    assert.equal(stats.length, 2);
    for (const pane of stats) {
      assert.deepEqual([pane.nodes, pane.columns, pane.intersectsNode, pane.fits], [6, 2, false, true]);
      assert.ok(pane.scale >= .9, `Readable default scale: ${pane.scale}`);
    }
    assert.ok(Math.abs(stats[0].top - stats[1].top) < 2, "The two canvases must align at the top");
    const header = await right.locator(".model-graph-source").textContent();
    assert.match(header, /^Auto-Ontology · v1 \/ fixture-model · 候选模型/);
    assert.equal(header.split("fixture-model").length, 2);
    assert.ok(!header.includes(mapped.id.slice(0, 8)));
    const provenance = right.locator("details").filter({ has: page.getByText("查看来源详情", { exact: true }) });
    assert.equal(await provenance.evaluate(el => el.open), false);
    await provenance.locator("summary").click();
    await provenance.getByText(mapped.id, { exact: false }).waitFor();
    await provenance.getByRole("link", { name: schema.filename }).waitFor();
  });

  await step("fit CJK names and retain all self-loop and parallel-edge labels inside SVG bounds", async () => {
    async function measure() {
      return right.locator("svg").evaluate(svg => {
        const bounds = svg.viewBox.baseVal;
        const elements = [...svg.querySelectorAll(".model-graph-edge path, .model-graph-edge text")].map(el => el.getBBox());
        const margins = elements.map(box => Math.min(box.x - bounds.x, box.y - bounds.y, bounds.x + bounds.width - box.x - box.width, bounds.y + bounds.height - box.y - box.height));
        const nodes = [...svg.querySelectorAll(".model-graph-node")].map(node => {
          const box = node.querySelector("rect").getBBox();
          return Math.min(...[...node.querySelectorAll("text")].map(text => box.width - text.getBBox().x - text.getBBox().width));
        });
        const ys = [...svg.querySelectorAll(".model-graph-edge text")].map(label => label.getBBox().y);
        return { count: elements.length, edgeMargin: Math.min(...margins), nodeMargin: Math.min(...nodes), labelRows: new Set(ys).size };
      });
    }
    await right.getByRole("combobox").selectOption(`artifact:${loop.id}`);
    const node = right.getByRole("button", { name: `${longName} · 类` });
    await node.waitFor();
    assert.match(await node.locator("text").first().textContent(), /…$/);
    assert.notEqual(await node.locator("text").first().textContent(), longName);
    assert.equal(await node.locator("title").textContent(), `${longName} · 类`);
    const self = await measure();
    assert.equal(self.count, 18);
    assert.equal(self.labelRows, 9);
    assert.ok(self.edgeMargin >= 4 && self.nodeMargin >= 8, JSON.stringify(self));
    await node.click();
    await right.getByRole("heading", { name: `${longName} · 类` }).waitFor();
    await right.getByRole("combobox").selectOption(`artifact:${parallel.id}`);
    await right.getByRole("button", { name: "D · 类", exact: true }).waitFor();
    const multi = await measure();
    assert.equal(multi.count, 48);
    assert.ok(multi.edgeMargin >= 4, JSON.stringify(multi));
    assert.equal(mutations.length, before);
  });

  await step("route Semantica multi-domain data edges around nonincident node boxes", async () => {
    await right.getByRole("combobox").selectOption(`artifact:${semantica.id}`);
    await right.getByRole("button", { name: "RepairRecord · 未解析引用", exact: true }).waitFor();
    const geometry = await right.locator("svg").evaluate(svg => {
      const boxes = [...svg.querySelectorAll(".model-graph-node")].map(node => {
        const { e: x, f: y } = node.transform.baseVal.getItem(0).matrix;
        const { width, height } = node.querySelector("rect").getBBox();
        return { name: node.querySelector("title").textContent.split(" · ")[0], x, y, width, height };
      });
      const bounds = svg.viewBox.baseVal;
      const edges = [...svg.querySelectorAll(".model-graph-edge")].map(edge => {
        const title = edge.querySelector("title").textContent;
        const [from, to] = title.split(/ —.+→ /);
        const path = edge.querySelector("path");
        const length = path.getTotalLength();
        const hits = new Set();
        for (let i = 0; i <= Math.ceil(length); i++) {
          const { x, y } = path.getPointAtLength(length * i / Math.ceil(length));
          for (const box of boxes) if (box.name !== from && box.name !== to && x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height) hits.add(box.name);
        }
        const contained = [path, edge.querySelector("text")].every(el => {
          const { x, y, width, height } = el.getBBox();
          return x >= bounds.x + 4 && y >= bounds.y + 4 && x + width <= bounds.x + bounds.width - 4 && y + height <= bounds.y + bounds.height - 4;
        });
        return { title, hits: [...hits], contained, arrow: !!path.getAttribute("marker-end") };
      });
      return { rows: Object.fromEntries(boxes.map(box => [box.name, box.y])), edges };
    });
    assert.ok(geometry.rows.Repairrecord < geometry.rows.Device && geometry.rows.Device < geometry.rows.name, "Device must lie between the long edge's endpoint rows");
    assert.deepEqual(geometry.edges.map(({ title }) => title).sort(), ["Device —数据属性→ name", "RepairRecord —repairsDevice→ Device", "Repairrecord —数据属性→ name"]);
    assert.deepEqual(geometry.edges.flatMap(({ title, hits }) => hits.map(name => `${title} intersects ${name}`)), []);
    assert.ok(geometry.edges.every(edge => edge.contained && edge.arrow));
    assert.equal(mutations.length, before);
  });
}

try {
  base = await server.ready;
  if (dev) {
    const require = createRequire(new URL("../portal/package.json", import.meta.url));
    const { createServer } = await import(pathToFileURL(require.resolve("vite")).href);
    vite = await createServer({ root: fileURLToPath(new URL("../portal", import.meta.url)), cacheDir: path.join(root, "vite"), server: { port: 0, strictPort: true, proxy: { "/api": { target: base } } } });
    await vite.listen();
    base = vite.resolvedUrls.local[0].replace(/\/$/, "");
  }
  assert.equal((await read("/api/cases")).cases.length, 0, "The test must start with no modeling cases");
  browser = await chromium.launch({ headless: true, executablePath: process.env.SMOKE_CHROME_PATH, env });
  const context = await browser.newContext({ serviceWorkers: "block", viewport: { width: 1440, height: 1000 } });
  await context.route("**/*", route => {
    const request = route.request();
    const address = new URL(request.url());
    if (address.origin === base) {
      if (request.method() !== "POST" || !address.pathname.endsWith("/comparisons/runs") || request.postDataJSON()?.mode === "stored") return route.continue();
    }
    blockedRequests.push(route.request().url());
    return route.abort("blockedbyclient");
  });
  page = await context.newPage();
  page.setDefaultTimeout(12_000);
  page.on("pageerror", error => browserErrors.push(error.message));
  page.on("request", request => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) mutations.push({ method: request.method(), url: request.url() });
  });
  await workflow();
  await storedPlatformWorkflow();
  await generationPreflightWorkflow();
  await frozenVersionLabels();
  await graphWorkflow();
  await graphGeometryWorkflow();
  assert.deepEqual(browserErrors, [], "The modeling workflow must not throw browser errors");
  assert.deepEqual(blockedRequests, [], "The offline workflow must not request external resources");
  complete = true;
  console.log("PASS modeling workflow: isolated fixtures, browser actions and local API assertions; no model calls");
} catch (error) {
  console.error(`FAIL modeling phase: ${phase}`);
  if (page && !page.isClosed()) {
    await page.screenshot({ path: path.join(root, "failure.png"), fullPage: true }).catch(() => {});
    await page.content().then(html => fs.writeFileSync(path.join(root, "failure.html"), html)).catch(() => {});
  }
  console.error(`Isolated failure evidence: ${root}`);
  throw error;
} finally {
  try { await browser?.close(); }
  finally {
    try { await vite?.close(); } finally { await server.stop(); }
    if (complete) fs.rmSync(root, { recursive: true, force: true });
  }
}
