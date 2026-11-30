import assert from "node:assert/strict";
import test from "node:test";
import type { CaseArtifact, CaseRecord, CaseRule, CaseRun, CaseStage } from "ontology-evaluation-server/shared/case-types";
import type { ComparisonDetail } from "ontology-evaluation-server/shared/comparison-types";
import { modelContentError, readModelFile } from "../src/app/cases/model-import";
import { draftKey, readDraft, writeDraft } from "../src/app/cases/session";
import { CASE_TABS, caseReadiness, caseTab, cleanComparisonSelection, comparisonRunParticipants, legacyComparisonSearch, platformProgress, ruleStage, startIntent, tabSearch } from "../src/app/cases/workflow";

const artifact = (id: string, stage: CaseStage = "candidates"): CaseArtifact => ({
  id, stage, case_id: "a", title: id, format: "json", content: "{}", explanation: "", source_location: "", source_document_ids: [], created_at: "2026-11-28T00:00:00Z",
});
const requirement = (stage: CaseStage = "candidates", enabled = true): CaseRule => ({
  id: stage, stage, case_id: "a", label: "Concept", kind: "contains", expected: "device", enabled, created_at: "2026-11-28T00:00:00Z",
});
const objective: CaseRecord = { id: "a", title: "Case", concern: "Coverage", expected_outcome: "Has device", reporter: "", status: "open", created_at: "2026-11-28T00:00:00Z", updated_at: "2026-11-28T00:00:00Z" };

test("case readiness needs local evidence and rules, not attachments; missing stages remain visible", () => {
  const initial = { case: objective, artifacts: [], documents: [], rules: [], runs: [] };
  assert.equal(caseReadiness(initial).next, "model");
  const artifacts = [artifact("v1")];
  assert.equal(caseReadiness({ ...initial, artifacts }).next, "rules");
  const ready = caseReadiness({ ...initial, artifacts, rules: [requirement(), requirement("fusion"), requirement("confirmed", false)] });
  assert.equal(ready.next, "run");
  assert.equal(ready.ruleCount, 2);
  assert.deepEqual(ready.missingStages.map(s => s.value), ["fusion"]);
  assert.equal(ruleStage([artifact("f", "fusion")]), "fusion");
  assert.equal(ruleStage([artifact("f", "fusion"), ...artifacts]), "candidates");
});

test("recent evidence stays historical after an appended result or changed requirement", () => {
  const old = artifact("v1"), rule = requirement();
  const run: CaseRun = {
    id: "original", case_id: "a", trigger: "manual", created_at: old.created_at, scheduled_for: null,
    snapshot_hash: "old", previous_run_id: null, summary: { total: 1, pass: 0, fail: 1, pending: 0 }, results: [], reviews: [],
    snapshot: { artifacts: [old], documents: [], rules: [rule], case: objective },
  };
  const input = { case: objective, documents: [], rules: [rule], artifacts: [old], runs: [run] };
  assert.equal(caseReadiness(input).next, "review");
  const revised = caseReadiness({ ...input, artifacts: [artifact("v2"), old] });
  assert.equal(revised.next, "run");
  assert.equal(revised.latest?.snapshot.artifacts[0].id, "v1");
  assert.equal(caseReadiness({ ...input, rules: [{ ...rule, expected: "record" }] }).hasChanges, true);
  for (const field of ["title", "concern", "expected_outcome"] as const) {
    assert.equal(caseReadiness({ ...input, case: { ...objective, [field]: "Updated" } }).next, "run");
  }
  assert.equal(caseReadiness({ ...input, case: { ...objective, reporter: "Team", status: "resolved", updated_at: "2026-11-30T00:00:00Z" } }).next, "review");
});

test("tab links preserve context and serialize without mutating the original entry", () => {
  const original = new URLSearchParams("intent=generate&extra=a&extra=b");
  assert.equal(caseTab(original), "materials");
  const next = tabSearch(original, "before");
  assert.equal(caseTab(new URLSearchParams(next.toString())), "before");
  assert.equal(caseTab(original), "materials");
  assert.deepEqual(next.getAll("extra"), ["a", "b"]);
  assert.deepEqual(CASE_TABS, ["before", "materials", "after"]);
  assert.equal(caseTab(new URLSearchParams("tab=unknown")), "before");
  for (const [legacy, current] of [["checks", "before"], ["materials", "materials"], ["process", "after"], ["history", "after"]]) {
    assert.equal(caseTab(new URLSearchParams(`intent=generate&tab=${legacy}`)), current);
  }
  assert.equal(startIntent(new URLSearchParams("new=1")), "check");
  assert.equal(startIntent(new URLSearchParams("new=1&intent=generate")), "generate");
  assert.equal(startIntent(new URLSearchParams("new=1&intent=compare")), "compare");
});

test("legacy comparison links keep a run only in the report view", () => {
  for (const [legacy, detail, run] of [
    ["view=schedule&run=original", "platform-schedule", null],
    ["view=versions&run=original", "platform-versions", null],
    ["view=results&run=original", "platform-report", "original"],
    ["view=results", "platform-report", null],
    ["run=original", "platform-report", "original"],
    ["view=results&run=", "platform-report", ""],
    ["view=unknown&run=original", "platform-versions", null],
  ]) {
    const source = new URLSearchParams(`${legacy}&extra=1&extra=2`);
    const next = legacyComparisonSearch(source);
    assert.equal(next.get("tab"), "after");
    assert.equal(next.get("detail"), detail);
    assert.equal(next.get("run"), run);
    assert.equal(next.has("view"), false);
    assert.deepEqual(next.getAll("extra"), ["1", "2"]);
  }
});

test("platform outputs, previous attempts and configured versions are distinct from no progress", () => {
  const empty = { artifacts: [], variants: [], runs: [] };
  const withVersions = { ...empty, variants: [{} as ComparisonDetail["variants"][number]] };
  const withRuns = { ...withVersions, runs: [{} as ComparisonDetail["runs"][number]] };
  assert.equal(platformProgress(empty), "empty");
  assert.equal(platformProgress(withVersions), "versions");
  assert.equal(platformProgress(withRuns), "runs");
  assert.equal(platformProgress({ ...withRuns, artifacts: [{} as ComparisonDetail["artifacts"][number]] }), "results");
});

test("draft recovery is scoped, schema-limited and safe when storage is unavailable", () => {
  const values = new Map<string, string>();
  const storage = () => ({ getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => { values.set(k, v); }, removeItem: (k: string) => { values.delete(k); } });
  const key = draftKey("case/a", "model");
  const empty = { content: "", ids: [] as string[] };
  assert.equal(writeDraft(key, { content: " draft ", ids: [7], unrelated: true }, storage), true);
  assert.deepEqual(readDraft(key, empty, storage), { content: " draft ", ids: [] });
  assert.deepEqual(readDraft(draftKey("case/b", "model"), empty, storage), empty);
  storage().setItem(key, "{");
  assert.deepEqual(readDraft(key, empty, storage), empty);
  assert.equal(writeDraft(key, null, storage), true);
  assert.equal(values.has(key), false);
  const denied = () => { throw new Error("Storage blocked"); };
  assert.equal(readDraft(key, empty, denied), empty);
  assert.equal(writeDraft(key, { content: "draft" }, denied), false);
});

test("comparison restoration keeps the third participant and never substitutes a missing baseline", () => {
  assert.deepEqual(cleanComparisonSelection({ ids: ["a", "b", "c"], baseline: "c" }, ["a", "b", "c", "d"]), { ids: ["a", "b", "c"], baseline: "c" });
  assert.deepEqual(cleanComparisonSelection({ ids: ["a", "x", "b", "a"], baseline: "x" }, ["a", "b", "c"]), { ids: ["a", "b"], baseline: "" });
  assert.deepEqual(cleanComparisonSelection({ ids: [], baseline: "a" }, ["a", "b"]), { ids: [], baseline: "" });
  const single = cleanComparisonSelection({ ids: ["deleted", "c"], baseline: "deleted" }, ["c", "other"]);
  assert.deepEqual(comparisonRunParticipants(single), { variant_ids: ["c"], baseline_variant_id: null });
  assert.equal(comparisonRunParticipants({ ids: ["a", "c"], baseline: "" }), null);
  assert.deepEqual(comparisonRunParticipants({ ids: ["a", "c"], baseline: "c" }), { variant_ids: ["a", "c"], baseline_variant_id: "c" });
});

test("import infers model format, removes only a leading UTF-8 BOM, and preserves evidence", async () => {
  const json = ' {"classes":[]}\r\n';
  assert.deepEqual(await readModelFile(new File([`\uFEFF${json}`], "repair.v2.JSON")), { format: "json", title: "repair.v2", content: json });
  for (const [name, format] of [["model.TTL", "ttl"], ["model.text", "text"], ["model.markdown", "markdown"]]) {
    assert.equal((await readModelFile(new File(["sample"], name))).format, format);
  }
  assert.equal(modelContentError("json", json), null);
  assert.match(modelContentError("json", "{invalid") ?? "", /JSON/);
  assert.equal(modelContentError("ttl", "{invalid"), null);
  for (const scalar of ["null", "false", "42", '"设备"']) {
    assert.equal((await readModelFile(new File([scalar], "evidence.json"))).content, scalar);
  }
});

test("malformed JSON import rejects with the same feedback as invalid pasted JSON", async () => {
  const invalid = '{"classes":';
  await assert.rejects(readModelFile(new File([invalid], "broken.JSON")), { message: modelContentError("json", invalid) ?? "" });
});

test("unsupported source documents, invalid UTF-8, empty and oversized model imports get specific errors", async () => {
  await assert.rejects(readModelFile(new File(["%PDF"], "source.pdf")), /原始资料/);
  await assert.rejects(readModelFile(new File([new Uint8Array([0xff])], "model.txt")), /UTF-8/);
  await assert.rejects(readModelFile(new File(["binary\0payload"], "model.txt")), /二进制/);
  await assert.rejects(readModelFile(new File([], "empty.ttl")), /文件为空/);
  await assert.rejects(readModelFile(new File(["x".repeat(250_001)], "long.txt")), /250,000/);
});
