/** Exercise the built app, always against our own server, port and empty storage. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chromium } from "playwright";
import { smokeEnvironment, startSmokeServer, workspace } from "./smoke-server.mjs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = fs.mkdtempSync(path.join(os.tmpdir(), "answer-smoke-"));
const env = smokeEnvironment(root);
const server = startSmokeServer(env);
let base;

async function checkRenderedResult(id) {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.SMOKE_CHROME_PATH, env });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(10_000);
    await page.route("**/*", route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    const url = `${base}/results?task_id=${id}`;
    assert.equal((await page.goto(url)).status(), 200);
    await page.getByText("复核理由：人工确认", { exact: true }).waitFor();

    const review = page.locator("article", { hasText: "新展好吗？" });
    await review.getByText("修改人工复核", { exact: true }).click();
    await review.getByLabel("复核理由（选填）").fill("浏览器复核确认");
    await review.getByRole("button", { name: "保存复核" }).click();
    const note = review.getByText("复核理由：浏览器复核确认", { exact: true });
    await note.waitFor();

    assert.equal((await page.reload()).status(), 200);
    await note.waitFor();
    assert.equal(page.url(), url);
    await page.getByRole("link", { name: "录入答案" }).click();
    await page.getByRole("heading", { name: "答题任务记录" }).waitFor();
    await page.goBack();
    await note.waitFor();
    assert.equal(page.url(), url);

    await page.route(`${base}/api/workbench/results?task_id=${id}`, route => route.fulfill({
      status: 503, contentType: "application/json", body: JSON.stringify({ error: "合成读取故障" }),
    }), { times: 1 });
    await page.reload();
    await page.getByRole("alert").getByText("合成读取故障").waitFor();
    await page.getByRole("button", { name: "重新加载" }).click();
    await note.waitFor();
  } finally {
    await browser.close();
  }
}

async function request(url,method="GET",body,status=200) {
  const res = await fetch(base+url,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  const data = await res.json(); assert.equal(res.status,status,`${method} ${url}: ${data.error || res.status}`); return data;
}
async function completed(id) {
  for(let i=0;i<100;i++) {
    const r = await request(`/api/results?task_id=${id}`);
    if (["failed","completed"].includes(r.task.status)) return r;
    await delay(100);
  }
  throw new Error("Timed out waiting for own task");
}
try {
  base = await server.ready;
  for (const url of ["/api", "/api/unknown", "/assets/missing.js", "/cases/missing.js", "/unknown"]) {
    const res = await fetch(base + url, { headers: { Accept: "text/html" } });
    assert.equal(res.status, 404, url);
    assert.match(res.headers.get("content-type"), /^application\/json/);
  }
  assert.equal((await fetch(base + "/results")).status, 404, "A generic fetch is not an HTML navigation");
  const invalid = await fetch(base + "/api/eval-sets", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{" });
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /有效 JSON/);
  const p = (await request("/api/platforms")).platforms[0];
  const {set:a} = await request("/api/eval-sets","POST",{name:"合成开馆问题"},201);
  const {set:b} = await request("/api/eval-sets","POST",{name:"合成闭馆问题"},201);
  assert.notEqual(a.id,b.id);
  const start = {eval_set_id:a.id,platform_ids:[p.id]};
  await request("/api/tasks","POST",start,400);
  const qUrl = set => `/api/eval-sets/${set.id}/questions`;
  await request(qUrl(a),"POST",{csv:'\uFEFF问题编号,问题,标准答案\r\nQ1,"哪天,开馆？",周三 上午 开馆\r\nQ2,新展好吗？,\r\nQ3,几点？,九点'},201);
  await request(qUrl(a),"POST",{csv:"问题编号,问题,标准答案\nQ4,新问题,\nQ1,重复编号,"},400);
  const opened = await request("/api/eval-sets");
  const qs = opened.questions.filter(q => q.eval_set_id===a.id);
  assert.equal(qs.length,3);
  await request(`${qUrl(b)}/${qs[0].id}`,"DELETE",undefined,404);
  const submit = answers => ({...start,question_fingerprint:opened.sets.find(s => s.id === a.id).question_fingerprint, inputs:{[p.id]:{mode:"submitted",answers}}});
  await request("/api/tasks","POST",{...start,inputs:{[p.id]:{mode:"files"}}},400);
  for(const invalid of [[],[{cq_id:"Q1",answer:""}],[{cq_id:"Q9",answer:"未知"}],[{cq_id:"Q1",answer:"周末"},{cq_id:"Q1",answer:"周五"}]]) {
    await request("/api/tasks","POST",submit(invalid),400);
  }
  const {id} = await request("/api/tasks","POST",submit([{cq_id:"Q1",answer:"周末 晚上 开馆"},{cq_id:"Q2",answer:"喜欢新展"}]),201);
  const draftA = submit([{cq_id:"Q1",answer:"旧草稿"}]);
  await request(`${qUrl(a)}/${qs[0].id}`,"PATCH",{question:"已经改题",expected_answer:"周末"});
  assert.match((await request("/api/tasks","POST",draftA,409)).error,/核对/);
  await request(`${qUrl(a)}/${qs[1].id}`,"DELETE");
  const r = await completed(id);
  assert.equal(r.task.status,"completed"); assert.equal(r.summary[0].total,3);
  assert.deepEqual(r.results.map(x=>x.grade),["wrong","pending_human","unanswered"]);
  assert.equal(r.results[0].question,"哪天,开馆？");
  await request("/api/results","PATCH",{result_id:r.results[1].id,grade:"correct",notes:"人工确认"});
  const retry = await request("/api/tasks","POST",{retry_task_id:id},201);
  assert.notEqual(retry.id,id); assert.equal((await completed(retry.id)).results[1].review_grade,null);
  const csv = await (await fetch(`${base}/api/results/export?task_id=${id}`)).text();
  assert.match(csv,/哪天,开馆？/); assert.match(csv,/人工确认/); assert.doesNotMatch(csv,/已经改题/);
  await checkRenderedResult(id);
  console.log("PASS browser: rendered review, save/revalidation, reload, history and error retry from results deep link");
  console.log("PASS core: scoped questions, atomic CSV, submitted answers, snapshot, review, retry and export");

  if(process.argv.includes("--with-regressions")) {
    for(const script of ["smoke","case-smoke","comparison-smoke"]) {
      const result = spawnSync(process.execPath,[`scripts/${script}.mjs`],{cwd:workspace,stdio:"inherit",timeout:120000,
        env:{...env,BASE_URL:base,CASE_SMOKE_ALLOW_WRITE:"1",CASE_SMOKE_SCHEDULER:"1",COMPARISON_SMOKE_ALLOW_WRITE:"1"}});
      assert.equal(result.status,0,`${script} failed`);
    }
  }
} finally {
  await server.stop();
  fs.rmSync(root,{recursive:true,force:true});
}
