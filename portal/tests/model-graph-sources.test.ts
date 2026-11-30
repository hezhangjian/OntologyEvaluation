import assert from "node:assert/strict";
import test from "node:test";
import type { CaseDetail, CaseDocument, CaseRun } from "ontology-evaluation-server/shared/case-types";
import type { ComparisonArtifact, ComparisonDetail, ComparisonRun, ComparisonVariant } from "ontology-evaluation-server/shared/comparison-types";
import { currentResults, frozenCaseResults, frozenComparisonResults, leftSources } from "../src/features/model-graph/sources";

const now = "2026-01-01T12:00:00Z";
const doc = (id: string, filename = `${id}.json`): CaseDocument => ({ id, case_id: "case", filename, mime_type: "application/json", size: 123, sha256: "", source_note: "", created_at: now });
const oldDocument = doc("original");
const today = doc("today");
const data = { case: { id: "case" }, artifacts: [], documents: [today] } as unknown as CaseDetail;
const variant: ComparisonVariant = { id: "version-a", case_id: "case", name: "Platform", platform_id: "platform", platform_label: "Platform", version: "v1", notes: "", created_at: now };
function artifact(id: string, stage: ComparisonArtifact["stage"] = "candidates", sources = [oldDocument.id]): ComparisonArtifact {
  return { id, case_id: "case", variant_id: variant.id, title: id, stage, format: "json", content: '{"classes":["Device"]}', explanation: "", source_document_ids: sources, source_location: "", created_at: now, origin: "live", input_hash: "" };
}
function run(id: string, artifacts: ComparisonArtifact[], status: "completed" | "failed", documents: CaseDocument[], mode: ComparisonRun["mode"] = "live"): ComparisonRun {
  return {
    id, status, mode, case_id: "case", baseline_variant_id: null, trigger: "manual", created_at: now,
    started_at: now, finished_at: now, benchmark_hash: "", input_hash: "", previous_run_id: null, error: null,
    snapshot: { case: data.case, documents, rules: [] },
    members: [{ variant, artifacts, platform: { id: "config", platform_id: "platform", name: "Platform", adapter_type: "", endpoint: null, model_name: id + "-model", params: {}, secret_env_name: null },
      provenance: mode === "live" ? "live" : "manual", execution_status: status, error: null, elapsed_ms: 1, input_matches: true, summary: { pass: 0, fail: 0, pending: 0, total: 0 }, results: [] }],
  };
}

function comparison(artifacts: ComparisonArtifact[], runs: ComparisonRun[] = []) {
  return { artifacts, variants: [variant], runs, input_document_ids: [today.id] } as ComparisonDetail;
}

function manual(id: string, stage: ComparisonArtifact["stage"], sources: string[]) {
  return { ...artifact(id, stage, sources), origin: "manual" as const };
}

function frozenCase(artifacts: CaseDetail["artifacts"]): CaseRun {
  return { id: "frozen-case", case_id: "case", trigger: "manual", created_at: now, scheduled_for: null, snapshot_hash: "", previous_run_id: null,
    snapshot: { case: data.case, artifacts, documents: [today], rules: [] }, summary: { pass: 0, fail: 0, pending: 0, total: 0 }, results: [], reviews: [] };
}

test("a manual candidate without document IDs never infers a link to another import's parsing", () => {
  const candidate = manual("unlinked", "candidates", []);
  const imports = [candidate, manual("has-other-document", "parsing", [today.id]), manual("also-unlinked", "parsing", [])];
  const collections = [currentResults({ ...data, artifacts: imports }, null), currentResults(data, comparison(imports)),
    frozenCaseResults(frozenCase(imports), null), frozenComparisonResults(run("frozen", imports, "completed", [today], "stored"), [])];
  for (const results of collections) {
    assert.equal(results[0].id, `artifact:${candidate.id}`);
    assert.equal(results[0].parsing, undefined);
    assert.deepEqual(leftSources(results[0], results, true), { choices: [], defaultId: undefined });
  }
});

test("manual parsing requires exact document overlap, not an identical list or today's selection", () => {
  const candidate = manual("linked", "candidates", [oldDocument.id]);
  const unrelated = manual("different-file", "parsing", [today.id, "Original"]);
  const linked = manual("explicit-overlap", "parsing", ["extra", oldDocument.id]);
  const results = currentResults({ ...data, documents: [today, oldDocument] }, comparison([candidate, unrelated, linked]));
  assert.equal(results[0].parsing?.id, `artifact:${linked.id}`);
  assert.equal(leftSources(results[0], results, true).defaultId, `doc:${oldDocument.id}`);
});

test("current graph attributes a saved output only to the successful member containing it", () => {
  const output = artifact("current-result");
  const parsed = artifact("original-parsing", "parsing");
  const older = artifact("same-stage-earlier");
  const unrelated = { ...artifact("other-platform"), variant_id: "version-b" };
  const success = run("good-round", [output, parsed], "completed", [oldDocument]);
  const failure = run("bad-round", [output, artifact("failed-parsing", "parsing", [today.id])], "failed", [today]);
  const stored = run("stored-round", [output], "completed", [today], "stored");
  const newSuccess = run("other-success", [artifact("different-result"), artifact("different-parsing", "parsing")], "completed", [today]);
  const detail = comparison([output, unrelated, older, parsed], [failure, newSuccess, stored, success]);
  const results = currentResults(data, detail);
  const current = results[0];
  assert.equal(current.label, "Platform · v1 · 候选模型");
  assert.equal(current.provenance?.请求模型, "good-round-model");
  assert.match(current.provenance?.生成轮次 ?? "", /good-round/);
  assert.equal(current.prior?.id, `artifact:${older.id}`);
  assert.equal(current.parsing?.id, `artifact:${parsed.id}`);
  assert.equal(leftSources(current, results, true).defaultId, `doc:${oldDocument.id}`);
  assert.ok(!leftSources(current, results, true).choices.some(choice => choice.id === `doc:${today.id}`));
});

test("an exact successful generation member explicitly relates its parsing even without document IDs", () => {
  const output = artifact("documentless-generated", "candidates", []);
  const parsed = artifact("same-member-parsing", "parsing", []);
  const success = run("good-round", [output, parsed], "completed", [today]);
  const mismatched = run("wrong-member", [output, artifact("wrong-parser", "parsing", [])], "completed", [today]);
  mismatched.members[0].variant = { ...variant, id: "different-version" };
  const report = run("stored", [output, manual("stored-parsing", "parsing", [])], "completed", [today], "stored");
  const history = [report, mismatched, success];
  for (const results of [currentResults(data, comparison([output, parsed], history)), frozenComparisonResults(report, history)]) {
    assert.equal(results[0].parsing?.id, `artifact:${parsed.id}`);
    assert.equal(leftSources(results[0], results, false).defaultId, `artifact:${parsed.id}`);
    assert.ok(!leftSources(results[0], results, false).choices.some(choice => choice.id === `doc:${today.id}`));
  }
});

test("a frozen graph uses its saved content and never borrows today's unrelated attachment", () => {
  const historical = { ...manual("historical", "candidates", ["missing"]), content: '{"classes":["FrozenDevice"]}' };
  const updated = { ...artifact("new-content", "candidates", [today.id]), content: '{"classes":["CurrentDevice"]}' };
  const later = run("later", [updated], "completed", [today]);
  const report = run("frozen", [historical], "completed", [today], "stored");
  const current = currentResults(data, comparison([updated, historical], [later, report]));
  assert.equal(current[0].content, updated.content);
  assert.equal(leftSources(current[0], current, false).defaultId, `doc:${today.id}`);
  const results = frozenComparisonResults(report, [later, report]);
  assert.deepEqual(results.map(result => result.id), [`artifact:${historical.id}`]);
  assert.equal(results[0].content, historical.content);
  assert.match(results[0].provenance?.报告轮次 ?? "", /frozen/);
  const left = leftSources(results[0], results, true);
  assert.equal(left.defaultId, "doc:missing");
  assert.equal(left.choices[0].href, undefined);
  assert.match(left.choices[0].note!, /未替换/);
});
