import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let api: typeof import("./cases");
let tempRoot: string;
before(async () => {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ontology-cases-test-"));
  process.env.ONTOLOGY_DATA_ROOT = tempRoot;
  api = await import("./cases");
});
after(() => { api.getCaseDb().close(); fs.rmSync(tempRoot, { recursive: true, force: true }); });

function newCase(title = "模型遗漏设备与故障关系") {
  return api.createCase({ title, concern: "资料明确指出设备关联故障，但候选模型没有这条关系", expected_outcome: "可以指出关系和资料出处", reporter: "测试评审人" });
}

test("missing artifacts and manual checks remain pending; literal checks do not claim semantic correctness", () => {
  const item = newCase();
  api.addRule(item.id, { label: "应出现故障关系", stage: "candidates", kind: "contains", expected: "hasFailure" });
  api.addRule(item.id, { label: "人工确认方向", stage: "candidates", kind: "manual" });
  const empty = api.runCaseEvaluation(item.id);
  assert.deepEqual(empty.summary, { pass: 0, fail: 0, pending: 2, total: 2 });
  api.addArtifact(item.id, { stage: "candidates", title: "首次候选", content: "Machine hasFailure Failure", format: "text" });
  const run = api.runCaseEvaluation(item.id);
  assert.deepEqual(run.summary, { pass: 1, fail: 0, pending: 1, total: 2 });
  assert.match(run.results[0].message, /不代表语义正确/);
});

test("runs freeze their inputs and rules while reviews append without rewriting automatic results", () => {
  const item = newCase();
  const rule = api.addRule(item.id, { label: "原规则", stage: "fusion", kind: "contains", expected: "关系" });
  const initial = api.addArtifact(item.id, { stage: "fusion", title: "第一版", content: "关系", explanation: "根据原文建立关系" });
  const first = api.runCaseEvaluation(item.id);
  const unchanged = api.runCaseEvaluation(item.id);
  assert.equal(first.snapshot_hash, unchanged.snapshot_hash);
  assert.equal(unchanged.previous_run_id, first.id);
  api.addArtifact(item.id, { stage: "fusion", title: "第二版", content: "没有预期字段" });
  api.updateRule(item.id, { id: rule.id, label: "修改后的规则", expected: "其他" });
  api.updateCase(item.id, { concern: "新提出的质疑" });
  const saved = api.getRun(item.id, first.id);
  assert.equal(saved.snapshot.artifacts[0].id, initial.id);
  assert.equal(saved.snapshot.artifacts[0].content, "关系");
  assert.equal(saved.results[0].label, "原规则");
  assert.notEqual(saved.snapshot.case.concern, "新提出的质疑");
  api.addReview(item.id, first.id, { verdict: "needs_work", explanation: "自动检查通过，但关系方向不对", reviewer: "甲" });
  const reviewed = api.addReview(item.id, first.id, { verdict: "accepted", explanation: "补充解释后确认", reviewer: "乙" });
  assert.equal(reviewed.reviews.length, 2);
  assert.equal(reviewed.summary.pass, 1);
  assert.equal(reviewed.snapshot_hash, first.snapshot_hash);
  assert.equal(api.getRun(item.id, unchanged.id).reviews.length, 0);
  assert.notEqual(api.runCaseEvaluation(item.id).snapshot_hash, first.snapshot_hash);
});

test("JSON checks use own-property paths, report malformed JSON, and reject expressions and prototype paths", () => {
  const item = newCase();
  api.addRule(item.id, { label: "类别字段", stage: "confirmed", kind: "json_path", expected: "classes.0.name" });
  assert.throws(() => api.addRule(item.id, { label: "bad", stage: "confirmed", kind: "json_path", expected: "constructor.name" }), /JSON 路径/);
  assert.throws(() => api.addRule(item.id, { label: "bad", stage: "confirmed", kind: "contains", expected: " " }), /请填写/);
  assert.throws(() => api.addArtifact(item.id, { stage: "confirmed", title: "坏的 JSON", content: "{bad", format: "json" }), /不是有效 JSON/);
  // Simulate a pre-validation artifact; new validation must not rewrite old evidence.
  const legacy = api.addArtifact(item.id, { stage: "confirmed", title: "历史 JSON", content: "{bad", format: "text" });
  api.getCaseDb().prepare("UPDATE case_artifacts SET format='json' WHERE id=?").run(legacy.id);
  const historicalRun = api.runCaseEvaluation(item.id);
  assert.equal(historicalRun.results[0].status, "fail");
  assert.equal(historicalRun.snapshot.artifacts[0].content, "{bad");
  api.addArtifact(item.id, { stage: "confirmed", title: "可解析 JSON", content: JSON.stringify({ classes: [{ name: "设备" }] }), format: "json" });
  assert.equal(api.runCaseEvaluation(item.id).results[0].status, "pass");
  api.addRule(item.id, { label: "继承字段不算存在", stage: "confirmed", kind: "json_path", expected: "toString" });
  assert.equal(api.runCaseEvaluation(item.id).results[1].status, "fail");
});

test("document bytes are preserved, generated paths prevent filename traversal, and references are case scoped", async () => {
  const item = newCase(), other = newCase("另一个案例");
  const bytes = new Uint8Array([0, 1, 255, 10, 13]);
  const document = await api.addDocument(item.id, new File([bytes], "../../资料.pdf", { type: "application/pdf" }), "第 2 页");
  assert.equal(document.filename, "资料.pdf");
  assert.deepEqual(api.downloadDocument(item.id, document.id).bytes, Buffer.from(bytes));
  assert.throws(() => api.downloadDocument(other.id, document.id), /不存在/);
  assert.throws(() => api.addArtifact(other.id, { stage: "parsing", title: "越界引用", content: "片段", source_document_ids: [document.id] }), /必须属于当前案例/);
  const artifact = api.addArtifact(item.id, { stage: "parsing", title: "有效引用", content: "片段", source_document_ids: [document.id], source_location: "第 2 页" });
  assert.deepEqual(artifact.source_document_ids, [document.id]);
  const report = api.renderCaseReport(api.runCaseEvaluation(item.id));
  assert.match(report, /资料.pdf/);
  assert.match(report, /第 2 页/);
  assert.ok(!report.includes(tempRoot));
});

test("scheduled occurrence is idempotent and incompatible ids cannot leak other case runs", () => {
  const item = newCase(), other = newCase("另外的案例");
  const occurrence = "2026-11-27T01:00:00.000Z";
  const first = api.runCaseEvaluation(item.id, "scheduled", occurrence);
  const repeat = api.runCaseEvaluation(item.id, "scheduled", occurrence);
  assert.equal(repeat.id, first.id);
  assert.equal(api.getRuns(item.id).length, 1);
  assert.throws(() => api.getRun(other.id, first.id), /不存在/);
  assert.throws(() => api.runCaseEvaluation(item.id, "scheduled"), /计划时间/);
});

test("additive schema leaves original evaluation tables and data intact", () => {
  const db = api.getCaseDb();
  db.prepare("INSERT INTO eval_sets (id,name,version,corpus_version,docs_root,created_at) VALUES ('original','已有评测集','v1','v1','/original','2026-01-01')").run();
  newCase();
  assert.equal((db.prepare("SELECT name FROM eval_sets WHERE id='original'").get() as {name:string}).name, "已有评测集");
  assert.equal(api.getWorkerStatus().online, false);
});


test("case JSON imports reject malformed and BOM content atomically while preserving valid source text", () => {
  const item = newCase();
  const input = { stage: "candidates", title: "JSON import", format: "json" };
  for (const content of ['{"private":SYNTHETIC_PRIVATE_CONTENT}', "\uFEFF{}", "[1,]"]) {
    assert.throws(() => api.addArtifact(item.id, { ...input, content }), error => {
      assert.ok(error instanceof api.CaseError);
      assert.equal(error.status, 400);
      assert.doesNotMatch(error.message, /SYNTHETIC_PRIVATE_CONTENT/);
      return true;
    });
  }
  assert.equal(api.getArtifacts(item.id).length, 0);
  for (const content of ["null", ' \n {"classes": []} \n']) {
    assert.equal(api.addArtifact(item.id, { ...input, content }).content, content);
  }
});
