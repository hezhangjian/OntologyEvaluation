import test, {before, after} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {execFile} from "node:child_process";
import {promisify} from "node:util";

let cases: typeof import("./cases");
let compare: typeof import("./comparisons");
let worker: typeof import("./comparison-worker");
let root: string;
before(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ontology-comparisons-"));
  process.env.ONTOLOGY_DATA_ROOT = root;
  cases = await import("./cases");
  compare = await import("./comparisons");
  worker = await import("./comparison-worker");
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

function artifact(caseId: string, variantId: string, content: string, documentId?: string) {
  return compare.addComparisonArtifact(caseId, variantId, {
    stage: "candidates", title: "候选模型", content, format: "text",
    source_document_ids: documentId ? [documentId] : [], explanation: "根据原文建立关联",
  });
}
function platform(name: string): string {
  const id = randomUUID();
  compare.getComparisonDb().prepare(`INSERT INTO platforms
    (id,platform_id,name,adapter_type,endpoint,params_json,created_at)
    VALUES (?,?,?,'benchmark-http','http://127.0.0.1:9999','{}',?)`)
    .run(id, `platform-${id}`, name, new Date().toISOString());
  return id;
}

test("one version generates with its frozen mode, without inventing a baseline; graph preflight rejects text and broken endpoints", async () => {
  const {item, document} = await fixture();
  const p = platform("Semantica");
  const db = compare.getComparisonDb();
  const setMode = (mode:string) => db.prepare("UPDATE platforms SET adapter_type='semantica-bridge',params_json=? WHERE id=?").run(JSON.stringify({mode}), p);
  setMode("text_to_ontology");
  const text = compare.createComparisonVariant(item.id, {name:"text", version:"1", platform_id:p});
  setMode("graph_to_ontology");
  const graph = compare.createComparisonVariant(item.id, {name:"graph", version:"2", platform_id:p});
  const run = (ids:string[]) => compare.createComparisonRun(item.id, {mode:"live", variant_ids:ids, baseline_variant_id:ids.length > 1 ? ids[0] : null});
  assert.throws(() => run([text.id, graph.id]), /不同任务/);
  assert.throws(() => run([graph.id]), /业务资料\.md.*JSON/);
  const round = run([text.id]);
  assert.equal(round.baseline_variant_id, null);
  assert.equal(round.status, "queued");
  await worker.processNextComparison(async (config, input) => {
    assert.equal(config.params.mode,"text_to_ontology");
    assert.deepEqual(input.documents.map(doc => doc.id), [document.id]);
    return {artifacts:[{stage:"candidates",title:"生成",format:"text",content:"维修对象",explanation:"测试",source_document_ids:[document.id],source_location:""}]};
  });
  assert.equal(compare.getComparisonRun(item.id, round.id).status,"completed");
  const e = {id:"x", type:"Device"};
  for (const [entities, relationships, issue] of [[[e,e],[],/invalid.json.*重复/],[[e],[{source:"x",target:"y",type:"pointsTo"}],/invalid.json.*端点/]] as const) {
    const bad = await cases.addDocument(item.id,new File([JSON.stringify({entities,relationships})],"invalid.json"));
    compare.updateComparisonInputs(item.id,{document_ids:[bad.id]});
    assert.throws(() => compare.preflightGeneration(item.id,{variant_ids:[graph.id]}),issue);
    assert.throws(() => run([graph.id]),issue);
  }
  assert.equal(compare.getComparisonRuns(item.id).length,1);
});

test("one generated version can be checked under new rules without another model call", async () => {
  const item = cases.createCase({title: "先生成后检查", concern: "保留设备与维修关系"});
  const doc = await cases.addDocument(item.id, new File(["维修记录关联设备"], "maintenance.txt"));
  const variant = compare.createComparisonVariant(item.id, {name: "单版本", version: "1", platform_id: platform("生成服务")});
  const live = compare.createComparisonRun(item.id, {mode: "live", variant_ids: [variant.id]});
  let calls = 0;
  const execute = async () => {
    calls++;
    return {artifacts: [{stage: "candidates" as const, title: "本体", format: "text" as const, content: "维修对象", explanation: "Synthetic generated result", source_document_ids: [doc.id], source_location: ""}], metadata: {actual_model: "synthetic-model", usage: {total_tokens: 12}}};
  };
  await worker.processNextComparison(execute);
  const generated = compare.getComparisonRun(item.id, live.id);
  assert.equal(generated.members[0].summary.total, 0);
  cases.addRule(item.id, {label: "保留维修关系", stage: "candidates", kind: "contains", expected: "维修对象"});
  const checked = compare.createComparisonRun(item.id, {mode: "stored", variant_ids: [variant.id]});
  assert.equal(checked.status, "completed");
  assert.equal(checked.baseline_variant_id, null);
  assert.equal(checked.members[0].summary.pass, 1);
  assert.equal(checked.members[0].input_matches, true);
  assert.deepEqual(checked.members[0].artifacts, generated.members[0].artifacts);
  assert.deepEqual(checked.members[0].metadata, generated.members[0].metadata);
  assert.equal(checked.members[0].metadata?.actual_model, "synthetic-model");
  assert.deepEqual(checked.members[0].metadata?.usage, {total_tokens: 12});
  assert.equal(await worker.processNextComparison(execute), false);
  assert.equal(calls, 1);
  assert.deepEqual(compare.getComparisonRun(item.id, live.id), generated);
  assert.equal(compare.createComparisonRun(item.id, {repeat_run_id: checked.id}).members[0].summary.pass, 1);
});

async function liveFixture(modelName?: string) {
  const f = await fixture();
  artifact(f.item.id, f.a.id, "维修对象", f.document.id);
  const p = platform("在线平台");
  if (modelName) compare.getComparisonDb().prepare("UPDATE platforms SET model_name=? WHERE id=?").run(modelName, p);
  const live = compare.createComparisonVariant(f.item.id, {name: "在线版本", platform_id: p, version: "v1"});
  return {...f, p, live};
}

test("human judgments belong only to the reviewed execution, leaving checks and generation evidence intact", async () => {
  const {item, document, a, live} = await liveFixture();
  cases.addRule(item.id, {label: "人工核对语义", stage: "candidates", kind: "manual"});
  const run = compare.createComparisonRun(item.id, {mode: "live", variant_ids: [a.id, live.id], baseline_variant_id: a.id});
  const review = {variant_id: a.id, verdict: "inconclusive", explanation: "需要核对关系方向"};
  assert.equal(run.members[0].execution_status, "completed");
  assert.throws(() => compare.appendComparisonReview(item.id, run.id, review), {status: 409});
  await worker.processNextComparison(async () => ({
    artifacts: [{stage: "candidates", title: "生成本体", format: "text", content: "维修对象", explanation: "", source_document_ids: [document.id], source_location: ""}],
    metadata: {actual_model: "fixture-model"},
  }));
  const original = compare.getComparisonRun(item.id, run.id);
  assert.equal(original.members[1].summary.pending, 1);
  const reviewed = compare.appendComparisonReview(item.id, run.id, {...review, variant_id: live.id});
  const saved = compare.getComparisonRun(item.id, run.id);
  assert.equal(saved.members[1].reviews?.length, 1);
  assert.deepEqual(saved, reviewed);
  assert.deepEqual(saved, {...original, members: [original.members[0], {...original.members[1], reviews: saved.members[1].reviews}]});
  const checked = compare.createComparisonRun(item.id, {mode: "stored", variant_ids: [live.id]});
  assert.deepEqual(checked.members[0].metadata, original.members[1].metadata);
  assert.deepEqual(checked.members[0].reviews ?? [], []);
  compare.appendComparisonReview(item.id, checked.id, {...review, variant_id: live.id});
  const repeat = compare.createComparisonRun(item.id, {repeat_run_id: checked.id});
  assert.deepEqual(repeat.members[0].reviews ?? [], []);
  assert.deepEqual(repeat.members[0].metadata, checked.members[0].metadata);
});

test("platform versions never mix artifacts and exact repeat retains one frozen benchmark", async () => {
  const {item, document, rule, a, b} = await fixture();
  const firstArtifact = artifact(item.id, a.id, "维修对象", document.id);
  artifact(item.id, b.id, "遗漏关联", document.id);
  const run = compare.createComparisonRun(item.id, {variant_ids: [a.id, b.id], baseline_variant_id: a.id, mode: "stored"});
  assert.equal(run.members[0].summary.pass, 1);
  assert.equal(run.members[1].summary.fail, 1);
  assert.equal(run.members[0].artifacts[0].id, firstArtifact.id);
  assert.ok(run.members.every((member) => member.input_matches));
  assert.equal(cases.getArtifacts(item.id).length, 0);
  artifact(item.id, b.id, "维修对象", document.id);
  const improved = compare.createComparisonRun(item.id, {variant_ids: [a.id, b.id], baseline_variant_id: a.id});
  assert.deepEqual(compare.comparisonChange(improved, run, b.id), {comparable: true, improvements: 1, regressions: 0, coverage_filled: 0});
  cases.updateRule(item.id, {id: rule.id, expected: "另一个条件"});
  await cases.addDocument(item.id, new File(["补充输入"], "补充.md"));
  const changed = compare.createComparisonRun(item.id, {variant_ids: [a.id, b.id], baseline_variant_id: a.id});
  assert.notEqual(changed.benchmark_hash, run.benchmark_hash);
  assert.ok(changed.members.every((member) => !member.input_matches));
  assert.equal(compare.comparisonChange(changed, run, b.id).comparable, false);
  const repeat = compare.createComparisonRun(item.id, {repeat_run_id: run.id});
  assert.deepEqual(repeat.snapshot, run.snapshot);
  assert.deepEqual(repeat.members, run.members);
  assert.equal(repeat.benchmark_hash, run.benchmark_hash);
  assert.equal(repeat.previous_run_id, run.id);
  assert.equal(compare.getComparisonRun(item.id, run.id).members[1].summary.fail, 1);
});

test("case references are isolated; explicit copy preserves old case artifacts and forbids duplicate selections", async () => {
  const f = await fixture();
  const other = await fixture();
  assert.throws(() => artifact(f.item.id, other.a.id, "内容"), /不存在/);
  assert.throws(() => artifact(f.item.id, f.a.id, "内容", other.document.id), /当前案例/);
  assert.throws(() => compare.createComparisonRun(f.item.id, {variant_ids: [f.a.id, f.a.id], baseline_variant_id: f.a.id}), /重复/);
  assert.throws(() => compare.createComparisonRun(f.item.id, {variant_ids: [f.a.id, f.b.id], baseline_variant_id: other.a.id}), /基线/);
  cases.addArtifact(f.item.id, {stage: "fusion", title: "原手工结果", content: "原有内容"});
  const copied = compare.createComparisonVariant(f.item.id, {name: "复制基线", version: "v0", copy_case_artifacts: true});
  assert.equal(compare.getComparisonArtifacts(f.item.id, copied.id)[0].content, "原有内容");
  assert.equal(cases.getArtifacts(f.item.id).length, 1);
  assert.equal(compare.getComparisonArtifacts(f.item.id, f.a.id).length, 0);
});

test("live generation supports frozen manual baseline and isolates a failed remote platform", async () => {
  const f = await liveFixture();
  const second = compare.createComparisonVariant(f.item.id, {name: "第二在线平台", platform_id: platform("会失败"), version: "v2"});
  const run = compare.createComparisonRun(f.item.id, {mode: "live", variant_ids: [f.a.id, f.live.id, second.id], baseline_variant_id: f.a.id});
  assert.equal(run.members[0].execution_status, "completed");
  assert.equal(run.members[0].provenance, "manual");
  assert.equal(run.status, "queued");
  cases.updateRule(f.item.id, {id: f.rule.id, expected: "不能泄漏的新规则"});
  compare.getComparisonDb().prepare("UPDATE platforms SET model_name='updated-after-queue' WHERE id=?").run(f.p);
  let calls = 0;
  await worker.processNextComparison(async (profile, input) => {
    calls++;
    assert.equal(profile.model_name, null);
    assert.equal(Object.hasOwn(input, "rules"), false);
    assert.equal(input.documents[0].text, "每条维修记录都关联设备。");
    assert.equal(input.input_hash, run.input_hash);
    if (profile.name === "会失败") throw new Error("有意模拟离线");
    return {
      artifacts: [{stage: "candidates", title: "生成结果", format: "text", content: "维修对象", explanation: "测试输出", source_document_ids: [f.document.id], source_location: "第1段"}],
      metadata: {framework_version: "test-1", mode: "graph_to_ontology", api_key: "must-not-persist"},
    };
  });
  const saved = compare.getComparisonRun(f.item.id, run.id);
  assert.equal(calls, 2);
  assert.equal(saved.status, "partial");
  assert.equal(saved.members[0].summary.pass, 1);
  assert.equal(saved.members[1].summary.pass, 1);
  assert.equal(saved.members[1].metadata?.framework_version, "test-1");
  assert.equal(saved.members[1].metadata?.api_key, "[REDACTED]");
  assert.ok(!compare.renderComparisonReport(saved).includes("must-not-persist"));
  assert.equal(saved.members[2].execution_status, "failed");
  assert.throws(() => compare.appendComparisonReview(f.item.id, run.id, {variant_id: saved.members[2].variant.id, verdict: "accepted", explanation: "No output"}), {status: 409});
  assert.match(saved.members[2].error!, /离线/);
  assert.equal(saved.snapshot.rules[0].expected, "维修对象");
  assert.equal(compare.getComparisonArtifacts(f.item.id, f.live.id)[0].origin, "live");
  assert.equal(await worker.processNextComparison(async () => { throw new Error("must not replay"); }), false);
});

test("claiming is exclusive and expired leases fail visibly without allowing late writes or remote replay", async () => {
  const f = await liveFixture();
  const run = compare.createComparisonRun(f.item.id, {mode: "live", variant_ids: [f.a.id, f.live.id], baseline_variant_id: f.a.id});
  const claimed = worker.claimNextComparison(new Date(Date.now() - 2 * worker.COMPARISON_LEASE_MS));
  assert.equal(claimed?.run.id, run.id);
  assert.equal(worker.claimNextComparison(), null);
  assert.equal(worker.failExpiredComparisons(), 1);
  const saved = compare.getComparisonRun(f.item.id, run.id);
  assert.equal(saved.status, "partial");
  assert.match(saved.error!, /中断或超时/);
  assert.equal(compare.persistLiveMember(run, claimed!.token, 1, {...run.members[1], execution_status: "completed"}), false);
  assert.equal(await worker.processNextComparison(async () => { throw new Error("must not replay"); }), false);
});

test("comparison schedules default off, enqueue atomically once, and catch up only once", async () => {
  const f = await fixture();
  assert.equal(compare.getComparisonSchedule(f.item.id).enabled, false);
  const now = new Date();
  const due = new Date(now.getTime() + 1000);
  compare.updateComparisonSchedule(f.item.id, {enabled: true, cadence: "daily", mode: "stored", variant_ids: [f.a.id, f.b.id], baseline_variant_id: f.a.id, next_run_at: due.toISOString()}, now);
  const catchup = new Date(due.getTime() + 10 * 86_400_000);
  assert.equal(compare.runDueComparisonSchedules(catchup).created, 1);
  assert.equal(compare.runDueComparisonSchedules(catchup).created, 0);
  assert.equal(compare.getComparisonRuns(f.item.id).length, 1);
  const schedule = compare.getComparisonSchedule(f.item.id);
  assert.ok(Date.parse(schedule.next_run_at!) > catchup.getTime());
  const saved = compare.getComparisonRuns(f.item.id)[0];
  const duplicate = compare.createComparisonRun(f.item.id, {mode: "stored", variant_ids: [f.a.id, f.b.id], baseline_variant_id: f.a.id}, {trigger: "scheduled", scheduledFor: due.toISOString()});
  assert.equal(duplicate.id, saved.id);
  compare.updateComparisonSchedule(f.item.id, {enabled: false});
  assert.equal(compare.runDueComparisonSchedules(new Date(catchup.getTime() + 20 * 86_400_000)).created, 0);
});

test("live input rejects binary files and tampered bytes without sending partial document bundles", async () => {
  const f = await liveFixture();
  await cases.addDocument(f.item.id, new File([new Uint8Array([0, 255, 1])], "反馈.pdf", {type: "application/pdf"}));
  const run = compare.createComparisonRun(f.item.id, {mode: "live", variant_ids: [f.a.id, f.live.id], baseline_variant_id: f.a.id});
  let called = false;
  await worker.processNextComparison(async () => { called = true; throw new Error("unexpected"); });
  assert.equal(called, false);
  assert.match(compare.getComparisonRun(f.item.id, run.id).members[1].error!, /不是支持的文本格式/);
  const f2 = await liveFixture();
  const second = compare.createComparisonRun(f2.item.id, {mode: "live", variant_ids: [f2.a.id, f2.live.id], baseline_variant_id: f2.a.id});
  fs.writeFileSync(path.join(root, "data", "case-files", `${f2.document.id}.bin`), "被篡改的输入");
  await worker.processNextComparison(async () => { called = true; throw new Error("unexpected"); });
  assert.equal(called, false);
  assert.match(compare.getComparisonRun(f2.item.id, second.id).members[1].error!, /指纹不一致/);
});

test("two independent workers claim one queued comparison only once", async () => {
  const f = await liveFixture();
  const run = compare.createComparisonRun(f.item.id, {mode: "live", variant_ids: [f.a.id, f.live.id], baseline_variant_id: f.a.id});
  const execute = promisify(execFile);
  const source = "const {claimNextComparison}=require('./src/lib/comparison-worker.ts'); const item=claimNextComparison();process.stdout.write(JSON.stringify(item?.run.id ?? null));";
  const outputs = await Promise.all([0, 1].map(() => execute(process.execPath,
    ["--import", "tsx", "-e", source], {cwd: process.cwd(), env: {...process.env}, timeout: 15_000})));
  const claims = outputs.map((output) => JSON.parse(output.stdout) as string | null).filter(Boolean);
  assert.deepEqual(claims, [run.id]);
  worker.failExpiredComparisons(new Date(Date.now() + 2 * worker.COMPARISON_LEASE_MS));
});

test("stored comparisons retain the generating model instead of current configuration and mark mixed sources unknown", async () => {
  const f = await liveFixture("MODEL_A");
  const db = compare.getComparisonDb();
  compare.createComparisonRun(f.item.id, {mode: "live", variant_ids: [f.a.id, f.live.id], baseline_variant_id: f.a.id});
  await worker.processNextComparison(async () => ({
    artifacts: [
      {stage: "candidates", title: "候选", format: "text", content: "维修对象", explanation: "模型输出", source_document_ids: [f.document.id], source_location: "原文"},
      {stage: "confirmed", title: "确认", format: "text", content: "设备维修对象", explanation: "模型输出", source_document_ids: [f.document.id], source_location: "原文"},
    ],
    metadata: {framework_version: "source-version-A", model: "MODEL_A"},
  }));
  db.prepare("UPDATE platforms SET model_name='MODEL_B' WHERE id=?").run(f.p);
  const saved = compare.createComparisonRun(f.item.id, {mode: "stored", variant_ids: [f.a.id, f.live.id], baseline_variant_id: f.a.id});
  const reused = saved.members[1];
  assert.equal(reused.platform?.model_name, "MODEL_A");
  assert.equal(reused.metadata?.framework_version, "source-version-A");
  assert.equal(reused.provenance, "manual"); // reuse must not dispatch another request
  assert.ok(reused.artifacts.every((item) => item.origin === "live"));
  assert.equal(reused.elapsed_ms, null);
  assert.ok(!compare.renderComparisonReport(saved).includes("MODEL_B"));
  assert.match(compare.renderComparisonReport(saved), /产物来源配置/);
  const repeated = compare.createComparisonRun(f.item.id, {repeat_run_id: saved.id});
  assert.equal(repeated.members[1].platform?.model_name, "MODEL_A");
  assert.deepEqual(repeated.members[1].metadata, reused.metadata);

  // A new execution does not return every stage. A subsequent stored bundle
  // combines two execution rounds and must not invent one generating model.
  compare.createComparisonRun(f.item.id, {mode: "live", variant_ids: [f.a.id, f.live.id], baseline_variant_id: f.a.id});
  await worker.processNextComparison(async () => ({
    artifacts: [{stage: "candidates", title: "新候选", format: "text", content: "维修对象", explanation: "新一轮输出", source_document_ids: [f.document.id], source_location: "原文"}],
    metadata: {framework_version: "source-version-B", model: "MODEL_A"},
  }));
  const mixed = compare.createComparisonRun(f.item.id, {mode: "stored", variant_ids: [f.a.id, f.live.id], baseline_variant_id: f.a.id});
  assert.equal(mixed.members[1].platform, null);
  assert.equal(mixed.members[1].metadata, undefined);
  assert.equal(mixed.members[1].artifacts.length, 2);
  assert.ok(mixed.members[1].artifacts.every((item) => item.origin === "live"));
  assert.match(compare.renderComparisonReport(mixed), /产物来源配置未记录或混合/);
  artifact(f.item.id, f.live.id, "人工修正维修对象", f.document.id);
  const manualMix = compare.createComparisonRun(f.item.id, {mode: "stored", variant_ids: [f.a.id, f.live.id], baseline_variant_id: f.a.id});
  assert.equal(manualMix.members[1].platform, null);
  assert.deepEqual(new Set(manualMix.members[1].artifacts.map((item) => item.origin)), new Set(["manual", "live"]));
});

test("platform secrets cannot enter snapshots and queued configuration remains frozen for exact repeats", async () => {
  const f = await liveFixture();
  const db = compare.getComparisonDb();
  db.prepare("UPDATE platforms SET params_json=? WHERE id=?").run(JSON.stringify({api_key: "must-not-snapshot"}), f.p);
  assert.throws(() => compare.createComparisonVariant(f.item.id, {name: "带密钥的版本", platform_id: f.p, version: "bad"}), /密钥/);
  db.prepare("UPDATE platforms SET params_json='{}',model_name='frozen-model' WHERE id=?").run(f.p);
  const frozen = compare.createComparisonVariant(f.item.id, {name: "固定模型版本", platform_id: f.p, version: "v2"});
  const run = compare.createComparisonRun(f.item.id, {mode: "live", variant_ids: [f.a.id, frozen.id], baseline_variant_id: f.a.id});
  db.prepare("UPDATE platforms SET model_name='new-model' WHERE id=?").run(f.p);
  const repeated = compare.createComparisonRun(f.item.id, {repeat_run_id: run.id});
  assert.equal(repeated.members[1].platform?.model_name, "frozen-model");
  assert.equal(repeated.benchmark_hash, run.benchmark_hash);
  while (worker.claimNextComparison()) { /* claim both synthetic queued rounds */ }
  worker.failExpiredComparisons(new Date(Date.now() + 2 * worker.COMPARISON_LEASE_MS));
});


test("common input selection preserves originals and freezes the exact selected bundle for repeats", async () => {
  const f = await liveFixture();
  const bytes = new Uint8Array([37, 80, 68, 70, 255, 0]);
  const pdf = await cases.addDocument(f.item.id, new File([bytes], "证据原件.pdf", {type: "application/pdf"}));
  const original = compare.getComparisonDetail(f.item.id);
  assert.equal(original.input_selection_explicit, false);
  assert.deepEqual(new Set(original.input_document_ids), new Set([f.document.id, pdf.id]));
  const selected = compare.updateComparisonInputs(f.item.id, {document_ids: [f.document.id]});
  assert.equal(selected.input_selection_explicit, true);
  assert.notEqual(selected.input_hash, original.input_hash);
  assert.deepEqual(selected.input_document_ids, [f.document.id]);
  assert.deepEqual(cases.downloadDocument(f.item.id, pdf.id).bytes, Buffer.from(bytes));
  assert.equal(cases.getDocuments(f.item.id).length, 2);
  artifact(f.item.id, f.a.id, "维修对象", f.document.id);
  const options = {mode: "live", variant_ids: [f.a.id, f.live.id], baseline_variant_id: f.a.id};
  const run = compare.createComparisonRun(f.item.id, options);
  const extra = await cases.addDocument(f.item.id, new File(["补充文本"], "补充.md"));
  assert.deepEqual(compare.getComparisonDetail(f.item.id).input_document_ids, [f.document.id]);
  const other = await fixture();
  assert.throws(() => compare.updateComparisonInputs(f.item.id, {document_ids: [other.document.id]}), /当前案例/);
  assert.deepEqual(compare.getComparisonDetail(f.item.id).input_document_ids, [f.document.id]);
  assert.throws(() => artifact(f.item.id, f.a.id, "维修对象", pdf.id), /资料引用/);
  compare.updateComparisonInputs(f.item.id, {document_ids: [extra.id]});
  let calls = 0;
  const adapter: Parameters<typeof worker.processNextComparison>[0] = async (_profile, input) => {
    calls++;
    assert.deepEqual(input.documents.map((document) => document.id), [f.document.id]);
    assert.equal(input.documents[0].text, "每条维修记录都关联设备。");
    return {artifacts: [{stage: "candidates", title: "生成结果", format: "text", content: "维修对象", explanation: "", source_document_ids: [f.document.id], source_location: ""}]};
  };
  await worker.processNextComparison(adapter);
  const saved = compare.getComparisonRun(f.item.id, run.id);
  assert.equal(saved.status, "completed");
  assert.deepEqual(saved.snapshot.documents.map((document) => document.id), [f.document.id]);
  assert.ok(saved.members.every((member) => member.input_matches));
  const repeat = compare.createComparisonRun(f.item.id, {repeat_run_id: saved.id});
  assert.equal(repeat.input_hash, saved.input_hash);
  assert.deepEqual(repeat.snapshot.documents, saved.snapshot.documents);
  await worker.processNextComparison(adapter);
  assert.equal(calls, 2);
  assert.deepEqual(cases.downloadDocument(f.item.id, pdf.id).bytes, Buffer.from(bytes));
  const empty = compare.updateComparisonInputs(f.item.id, {document_ids: []});
  assert.deepEqual(empty.input_document_ids, []);
  const count = compare.getComparisonRuns(f.item.id).length;
  assert.throws(() => compare.createComparisonRun(f.item.id, options), /尚未选择共同文本输入/);
  assert.throws(() => compare.updateComparisonSchedule(f.item.id, {enabled: true, cadence: "daily", ...options}), /尚未选择共同文本输入/);
  assert.equal(compare.getComparisonRuns(f.item.id).length, count);
  assert.equal(compare.getComparisonSchedule(f.item.id).enabled, false);
});

test("versions of one connection retain distinct model, endpoint and parameters during scheduled generation", async () => {
  const f = await fixture();
  const db = compare.getComparisonDb();
  const p = platform("共用连接");
  db.prepare("UPDATE platforms SET model_name=?,endpoint=?,params_json=?,secret_env_name=? WHERE id=?")
    .run("MODEL_A", "http://127.0.0.1:9998", JSON.stringify({generation: {temperature: 0.1}}), "SYNTHETIC_KEY_NAME", p);
  const first = compare.createComparisonVariant(f.item.id, {name: "A", platform_id: p, version: "v1"});
  db.prepare("UPDATE platforms SET model_name=?,endpoint=?,params_json=? WHERE id=?")
    .run("MODEL_B", "http://127.0.0.1:9999", JSON.stringify({generation: {temperature: 0.8}}), p);
  const second = compare.createComparisonVariant(f.item.id, {name: "B", platform_id: p, version: "v2"});
  (first.platform_snapshot!.params.generation as {temperature: number}).temperature = 999;
  db.prepare("UPDATE platforms SET model_name='MODEL_C',params_json='{}' WHERE id=?").run(p);
  const due = new Date(Date.now() + 1000);
  compare.updateComparisonInputs(f.item.id, {document_ids: [f.document.id]});
  compare.updateComparisonSchedule(f.item.id, {enabled: true, mode: "live", variant_ids: [first.id, second.id], baseline_variant_id: first.id, next_run_at: due.toISOString()});
  assert.equal(compare.runDueComparisonSchedules(due).created, 1);
  const run = compare.getComparisonRuns(f.item.id)[0];
  assert.equal(run.trigger, "scheduled");
  assert.deepEqual(run.members.map((member) => member.platform?.model_name), ["MODEL_A", "MODEL_B"]);
  assert.deepEqual(run.members.map((member) => member.platform?.endpoint), ["http://127.0.0.1:9998", "http://127.0.0.1:9999"]);
  assert.deepEqual(run.members.map((member) => member.platform?.params), [{generation: {temperature: 0.1}}, {generation: {temperature: 0.8}}]);
  const models: string[] = [];
  await worker.processNextComparison(async (profile) => {
    models.push(profile.model_name!);
    return {artifacts: [{stage: "candidates", title: "结果", format: "text", content: "维修对象", explanation: "", source_document_ids: [f.document.id], source_location: ""}]};
  });
  assert.deepEqual(models, ["MODEL_A", "MODEL_B"]);
  assert.equal(compare.getComparisonRun(f.item.id, run.id).status, "completed");
  compare.updateComparisonSchedule(f.item.id, {enabled: false});
});

test("legacy versions cannot infer live configuration, while stored evaluation and frozen historical repeats remain available", async () => {
  const f = await liveFixture("KNOWN_MODEL");
  const options = {mode: "live", variant_ids: [f.a.id, f.live.id], baseline_variant_id: f.a.id};
  const historic = compare.createComparisonRun(f.item.id, options);
  const db = compare.getComparisonDb();
  const legacy = {...f.live};
  delete legacy.platform_snapshot;
  db.prepare("UPDATE comparison_variants SET data_json=? WHERE id=?").run(JSON.stringify(legacy), legacy.id);
  // Match a pre-migration run: the member configuration is known, but its version had no snapshot.
  delete historic.members[1].variant.platform_snapshot;
  db.prepare("UPDATE comparison_runs SET data_json=? WHERE id=?").run(JSON.stringify(historic), historic.id);
  db.prepare("UPDATE platforms SET model_name='CURRENT_MODEL' WHERE id=?").run(f.p);
  const conflict = (error: unknown) => error instanceof cases.CaseError && error.status === 409 && /旧版本/.test(error.message);
  assert.throws(() => compare.createComparisonRun(f.item.id, options), conflict);
  assert.throws(() => compare.updateComparisonSchedule(f.item.id, {...options, enabled: true}), conflict);
  const stored = compare.createComparisonRun(f.item.id, {...options, mode: "stored"});
  assert.equal(stored.status, "completed");
  assert.equal(stored.members[1].platform, null);
  const repeat = compare.createComparisonRun(f.item.id, {repeat_run_id: historic.id});
  assert.equal(repeat.members[1].platform?.model_name, "KNOWN_MODEL");
  assert.equal(repeat.members[1].variant.platform_snapshot, undefined);
  const models: string[] = [];
  const adapter: Parameters<typeof worker.processNextComparison>[0] = async (profile) => {
    models.push(profile.model_name!);
    return {artifacts: [{stage: "candidates", title: "结果", format: "text", content: "维修对象", explanation: "", source_document_ids: [f.document.id], source_location: ""}]};
  };
  await worker.processNextComparison(adapter);
  await worker.processNextComparison(adapter);
  assert.deepEqual(models, ["KNOWN_MODEL", "KNOWN_MODEL"]);
  assert.equal(compare.getComparisonRun(f.item.id, repeat.id).status, "completed");
});


test("a selected blank text file fails clearly before any remote generation and keeps its bytes", async () => {
  const f = await liveFixture();
  const blank = "\ufeff \n\t";
  const document = await cases.addDocument(f.item.id, new File([blank], "空白.md"));
  compare.updateComparisonInputs(f.item.id, {document_ids: [document.id]});
  const run = compare.createComparisonRun(f.item.id, {mode: "live", variant_ids: [f.a.id, f.live.id], baseline_variant_id: f.a.id});
  let calls = 0;
  await worker.processNextComparison(async () => { calls++; throw new Error("must not call"); });
  assert.equal(calls, 0);
  assert.match(compare.getComparisonRun(f.item.id, run.id).members[1].error!, /没有可用于建模的文本/);
  assert.equal(cases.downloadDocument(f.item.id, document.id).bytes.toString("utf8"), blank);
});


test("manual comparison JSON validation preserves prior artifacts and frozen runs on failure", async () => {
  const {item, a} = await fixture();
  const input = {stage: "candidates", title: "JSON import", format: "json"};
  const saved = compare.addComparisonArtifact(item.id, a.id, {...input, content: '{"classes":["Device"]}'});
  const run = compare.createComparisonRun(item.id, {mode: "stored", variant_ids: [a.id]});
  for (const content of ["{bad", "\uFEFF{}", "[1,]"]) {
    assert.throws(() => compare.addComparisonArtifact(item.id, a.id, {...input, content}), /JSON/);
    assert.deepEqual(compare.getComparisonArtifacts(item.id, a.id), [saved]);
    assert.deepEqual(compare.getComparisonRun(item.id, run.id), run);
  }
  assert.equal(compare.addComparisonArtifact(item.id, a.id, {...input, content: "null"}).content, "null");
});

test("an invalid live JSON artifact fails only its platform without persisting partial output", async () => {
  const {item, document} = await fixture();
  const bad = compare.createComparisonVariant(item.id, {name: "Invalid JSON platform", platform_id: platform("Invalid"), version: "1"});
  const good = compare.createComparisonVariant(item.id, {name: "Valid JSON platform", platform_id: platform("Valid"), version: "1"});
  const run = compare.createComparisonRun(item.id, {mode: "live", variant_ids: [bad.id, good.id], baseline_variant_id: good.id});
  const createArtifact = (content: string) => ({stage: "candidates" as const, title: "Generated", format: "json" as const, content,
    explanation: "Synthetic response", source_document_ids: [document.id], source_location: "input"});
  await worker.processNextComparison(async config => ({artifacts: config.id === bad.platform_id
    ? [createArtifact('{"classes":["Device"]}'), createArtifact('{"private":SYNTHETIC_PRIVATE_CONTENT}')]
    : [createArtifact('{"relation":"维修对象"}')] }));
  const completed = compare.getComparisonRun(item.id, run.id);
  assert.equal(completed.status, "partial");
  assert.equal(completed.members[0].execution_status, "failed");
  assert.match(completed.members[0].error ?? "", /不是有效 JSON/);
  assert.doesNotMatch(completed.members[0].error ?? "", /SYNTHETIC_PRIVATE_CONTENT/);
  assert.equal(completed.members[0].artifacts.length, 0);
  assert.equal(compare.getComparisonArtifacts(item.id, bad.id).length, 0);
  assert.equal(completed.members[1].execution_status, "completed");
  assert.equal(completed.members[1].summary.pass, 1);
  assert.equal(compare.getComparisonArtifacts(item.id, good.id).length, 1);
});


test("AutoOntology invalid inputs are rejected before queuing and valid input retains its complete frozen schema", async () => {
  const item = cases.createCase({title: "Synthetic single-table extraction", concern: "Preserve every source column mapping"});
  const p = platform("AutoOntology");
  compare.getComparisonDb().prepare("UPDATE platforms SET adapter_type='auto-ontology-bridge',model_name='fixture-model',params_json=? WHERE id=?")
    .run(JSON.stringify({mode: "schema_to_terms", provider: "openai"}), p);
  const variant = compare.createComparisonVariant(item.id, {name: "Single-table terms", version: "1", platform_id: p});
  const schema = {table: {name: "orders", description: "Synthetic order schema", columns: [{name: "order_id", data_type: "integer"}]}};
  const valid = await cases.addDocument(item.id, new File([JSON.stringify(schema)], "orders.json"));
  const bad = await cases.addDocument(item.id, new File(["{broken"], "broken.json"));
  const oversized = await cases.addDocument(item.id, new File([JSON.stringify({table: {...schema.table, columns: Array.from({length: 17}, (_, index) => ({name: `column_${index}`, data_type: "text"}))}})], "too-many-columns.json"));
  const options = {mode: "live", variant_ids: [variant.id]};
  for (const [documentIds, issue] of [[[bad.id], /JSON 格式错误/], [[valid.id, bad.id], /仅接受 1 份/], [[oversized.id], /1 至 16 列/]] as const) {
    compare.updateComparisonInputs(item.id, {document_ids: [...documentIds]});
    assert.throws(() => compare.preflightGeneration(item.id, options), issue);
    assert.throws(() => compare.createComparisonRun(item.id, options), issue);
    assert.equal(compare.getComparisonRuns(item.id).length, 0);
  }
  compare.updateComparisonInputs(item.id, {document_ids: [valid.id]});
  assert.ok(compare.preflightGeneration(item.id, options).input_hash);
  const run = compare.createComparisonRun(item.id, options);
  assert.equal(run.status, "queued");
  assert.equal(run.members[0].provenance, "live");
  assert.equal(run.members[0].platform?.adapter_type, "auto-ontology-bridge");
  assert.equal(run.members[0].platform?.params.mode, "schema_to_terms");
  assert.deepEqual(run.snapshot.documents.map(document => document.id), [valid.id]);
  assert.equal(cases.downloadDocument(item.id, valid.id).bytes.toString("utf8"), JSON.stringify(schema));
});
