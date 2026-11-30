import test, {before, after} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createServer} from "node:http";

let cases: typeof import("ontology-evaluation-server/lib/cases");
let compare: typeof import("ontology-evaluation-server/lib/comparisons");
let root: string;
before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ontology-comparisons-"));
  process.env.ONTOLOGY_DATA_ROOT = root;
  cases = await import("ontology-evaluation-server/lib/cases");
  compare = await import("ontology-evaluation-server/lib/comparisons");
});
after(() => {
  cases.getCaseDb().close();
  fs.rmSync(root, {recursive: true, force: true});
});

async function fixture() {
  const item = cases.createCase({title: "设备与维修记录", concern: "缺少维修对象关系", expected_outcome: "准确表达业务关系"});
  const document = await cases.addDocument(item.id, new File(["每条维修记录都关联设备。"], "业务资料.md", {type: "text/markdown"}));
  const rule = cases.addRule(item.id, {label: "保留维修对象关系", stage: "candidates", kind: "contains", expected: "维修对象"});
  const a = compare.createComparisonVariant(item.id, {name: "自研第一版", platform_label: "自研", version: "v1"});
  const b = compare.createComparisonVariant(item.id, {name: "外部版本", platform_label: "Semantica", version: "v1"});
  return {item, document, rule, a, b};
}

test("version health tests the saved model even after editing the platform", async t => {
  const {savePlatform} = await import("ontology-evaluation-server/lib/platforms");
  const {POST} = await import("../../server/src/api/cases/[id]/comparisons/variants/[variantId]/health/route");
  const server = createServer((req,res) => {
    const cfg = Object.fromEntries(new URL(req.url!, "http://localhost").searchParams);
    res.end(JSON.stringify({protocol:"ontology-evaluation/v1",ok:true,framework:{name:"Semantica"},configuration:{...cfg, ready:cfg.model === "updated",reasons:["Unavailable frozen model"]}}));
  });
  await new Promise<void>(resolve => server.listen(0,"127.0.0.1",resolve));
  t.after(() => {server.closeAllConnections(); server.close();});
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const p = savePlatform({name:"Frozen health", adapter_type:"semantica-bridge", endpoint:`http://127.0.0.1:${address.port}`, model_name:"original",params:{mode:"text_to_ontology"}});
  const {item} = await fixture();
  const first = compare.createComparisonVariant(item.id,{name:"old",version:"1",platform_id:p.id});
  savePlatform({model_name:"updated"},p.id);
  const next = compare.createComparisonVariant(item.id,{name:"new",version:"2",platform_id:p.id});
  for (const [version, ok] of [[first,false],[next,true]] as const) {
    const response = await POST(new Request("http://localhost"), {params:Promise.resolve({id:item.id,variantId:version.id})});
    assert.equal(response.status,200);
    assert.equal((await response.json()).ok,ok);
  }
});

test("the downloaded schema preflights for a single Auto-Ontology version without calling generation", async () => {
  const {savePlatform} = await import("ontology-evaluation-server/lib/platforms");
  const {GET: example} = await import("../../server/src/api/examples/sales-order-schema/route");
  const {POST: preflight} = await import("../../server/src/api/cases/[id]/comparisons/preflight/route");
  const profile = savePlatform({name:"Auto-Ontology", adapter_type:"auto-ontology-bridge", endpoint:"http://127.0.0.1:8766", model_name:"fixture-model", params:{mode:"schema_to_terms", provider:"openai"}});
  const f = await fixture();
  const download = await example();
  assert.equal(download.status, 200);
  const schema = await cases.addDocument(f.item.id, new File([await download.text()], "sales-order-schema.json", {type:"application/json"}));
  const version = compare.createComparisonVariant(f.item.id, {name:"Schema", version:"1", platform_id:profile.id});
  const context = {params:Promise.resolve({id:f.item.id})};
  const check = () => preflight(new Request("http://localhost", {method:"POST", body:JSON.stringify({variant_ids:[version.id]})}), context);
  const invalid = await check();
  assert.equal(invalid.status, 400);
  assert.match((await invalid.json()).error, /仅接受 1 份 JSON/);
  const {PATCH} = await import("../../server/src/api/cases/[id]/comparisons/route");
  const saved = await PATCH(new Request("http://localhost", {method:"PATCH", body:JSON.stringify({document_ids:[schema.id]})}), context);
  assert.equal(saved.status, 200);
  const valid = await check();
  assert.equal(valid.status, 200);
  assert.equal((await valid.json()).input_hash, (await saved.json()).input_hash);
  assert.equal(compare.getComparisonDetail(f.item.id).runs.length, 0);
  assert.equal(cases.getCaseDetail(f.item.id).documents.length, 2);
});

test("comparison input PATCH reports validation failures without changing the saved selection", async () => {
  const f = await fixture();
  const other = await fixture();
  const {PATCH} = await import("../../server/src/api/cases/[id]/comparisons/route");
  const context = {params: Promise.resolve({id: f.item.id})};
  const request = (body: unknown) => new Request("http://localhost/api/cases/test/comparisons", {method: "PATCH", body: JSON.stringify(body)});
  const saved = await PATCH(request({document_ids: [f.document.id]}), context);
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).input_document_ids, [f.document.id]);
  const rejected = await PATCH(request({document_ids: [other.document.id]}), context);
  assert.equal(rejected.status, 400);
  assert.match((await rejected.json()).error, /当前案例/);
  assert.deepEqual(compare.getComparisonDetail(f.item.id).input_document_ids, [f.document.id]);
  const malformed = await PATCH(new Request("http://localhost", {method: "PATCH", body: "{"}), context);
  assert.equal(malformed.status, 400);
  assert.match((await malformed.json()).error, /有效 JSON/);
  const empty = await PATCH(request({document_ids: []}), context);
  assert.equal(empty.status, 200);
  assert.deepEqual((await empty.json()).input_document_ids, []);
});

test("member review PATCH validates scope and appends a complete, exportable history", async () => {
  const {item, a, b} = await fixture();
  const other = await fixture();
  const run = compare.createComparisonRun(item.id, {variant_ids: [a.id]});
  const {PATCH} = await import("../../server/src/api/cases/[id]/comparisons/runs/[runId]/route");
  const {GET} = await import("../../server/src/api/cases/[id]/comparisons/runs/[runId]/report/route");
  const context = (id: string) => ({params: Promise.resolve({id, runId: run.id})});
  const input = {variant_id: a.id, verdict: "needs_work", explanation: "缺少设备关系", reviewer: "张老师"};
  const send = (body: unknown, id = item.id) => PATCH(new Request("http://localhost", {method: "PATCH", body: JSON.stringify(body)}), context(id));
  assert.equal((await send({...input, verdict: "pass"})).status, 400);
  assert.equal((await send({...input, explanation: "  "})).status, 400);
  assert.equal((await send({...input, variant_id: b.id})).status, 404);
  assert.equal((await send(input, other.item.id)).status, 404);
  assert.equal((await send(input)).status, 200);
  const first = compare.getComparisonRun(item.id, run.id).members[0].reviews![0];
  const next = {variant_id: a.id, verdict: "accepted", explanation: "已与资料逐项核对"};
  assert.equal((await send(next)).status, 200);
  const reviews = compare.getComparisonRun(item.id, run.id).members[0].reviews!;
  assert.equal(reviews.length, 2);
  assert.deepEqual(reviews[0], first);
  assert.notEqual(first.id, reviews[1].id);
  assert.deepEqual(reviews.map(r => [r.verdict, r.explanation, r.reviewer]), [[input.verdict, input.explanation, input.reviewer], [next.verdict, next.explanation, ""]]);
  const report = await (await GET(new Request("http://localhost"), context(item.id))).text();
  for (const r of reviews) {
    assert.ok(Number.isFinite(Date.parse(r.created_at)));
    for (const field of [r.explanation, r.reviewer || "未署名", r.created_at]) assert.ok(report.includes(field));
  }
  assert.match(report, /仍需改进[\s\S]*本轮认可/);
});

test("a successful single generation without rules or a provider model receipt has no quality or baseline claim", async () => {
  const {createElement} = await import("react");
  const {MemoryRouter} = await import("react-router");
  const {renderToStaticMarkup} = await import("react-dom/server");
  const {default: Results} = await import("../src/app/cases/[id]/compare/results");
  const {savePlatform} = await import("ontology-evaluation-server/lib/platforms");
  const item = cases.createCase({title:"Single generation",concern:"Inspect actual outputs"});
  await cases.addDocument(item.id,new File(["Synthetic"],"source.txt"));
  const profile = savePlatform({name:"Synthetic",adapter_type:"semantica-bridge",endpoint:"http://127.0.0.1:1",params:{mode:"text_to_ontology"}});
  const v = compare.createComparisonVariant(item.id,{platform_id:profile.id,name:"v1",version:"1"});
  const run = compare.createComparisonRun(item.id,{mode:"live",variant_ids:[v.id]});
  run.status = "completed";
  run.members[0].execution_status = "completed";
  run.members[0].metadata = {framework:"Semantica",mode:"text_to_ontology",model:"requested-only"};
  const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Results,{run, previous:undefined,base:"/api/test",busy:false,onRepeat:async () => {},onReviewed:() => {}})));
  assert.match(html,/生成完成，尚未配置检查规则/);
  assert.match(html,/回执模型：未报告/);
  assert.match(html,/tab=checks/);
  assert.doesNotMatch(html,/本轮基线|基线：|回执模型：requested-only/);
});
