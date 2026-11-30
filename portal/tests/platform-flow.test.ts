import assert from "node:assert/strict";
import test from "node:test";
import type { ComparisonArtifact, ComparisonMember, ComparisonRun, ComparisonVariant, PlatformConfig } from "ontology-evaluation-server/shared/comparison-types";
import { nextModelingVersion, platformOutputs, platformResultLabels, profileConfig, reusableVariant, storedPlatformRun } from "../src/app/cases/[id]/platform-flow";

const semantica: PlatformConfig = { id: "s", platform_id: "semantica", name: "Semantica", adapter_type: "semantica-bridge", endpoint: "http://127.0.0.1:1", model_name: "fixture", params: { mode: "text_to_ontology", provider: "fixture" }, secret_env_name: null };
const auto: PlatformConfig = { ...semantica, id: "a", platform_id: "auto", name: "AutoOntology", adapter_type: "auto-ontology-bridge", params: { mode: "schema_to_terms" } };
const variant = (config: PlatformConfig): ComparisonVariant => ({ id: `v-${config.id}`, case_id: "c", name: config.name, platform_id: config.id, platform_snapshot: config, platform_label: config.name, version: "v1", notes: "", created_at: "2026-12-01" });

test("generation reuses only a compatible frozen connection and never upgrades old versions", () => {
  const {params, ...fields} = semantica;
  const current = profileConfig({...fields, params_json: '{"provider":"fixture","mode":"text_to_ontology"}'});
  const older = variant(semantica);
  const legacy = {...older, id: "legacy", platform_snapshot: undefined};
  const graph = variant({...semantica, params: {...params, mode: "graph_to_ontology"}});
  assert.equal(reusableVariant([older, legacy, graph, variant(auto)], current), older);
  assert.equal(reusableVariant([older], {...current, model_name: "changed"}), undefined);
  assert.equal(reusableVariant([older], {...current, secret_env_name: "OTHER_ENV"}), undefined);
  assert.equal(reusableVariant([older], {...current, endpoint: "http://127.0.0.1:2"}), undefined);
});

test("same-name results and automatic revisions distinguish two frozen models of one platform", () => {
  const first = { ...variant(semantica), version: "建模" };
  const changed = { ...semantica, model_name: "fixture-B" };
  assert.equal(reusableVariant([first], changed), undefined);
  const second = { ...variant(changed), id: "second", version: nextModelingVersion([first], changed.id) };
  assert.equal(second.version, "建模 2");
  assert.equal(nextModelingVersion([first, second], changed.id), "建模 3");
  assert.equal(reusableVariant([first, second], changed), second);
  assert.equal(platformResultLabels([first]).get(first.id), "Semantica");
  assert.deepEqual([...platformResultLabels([first, second]).values()], ["Semantica · 第 1 版（fixture）", "Semantica · 第 2 版（fixture-B）"]);
  const sameModel = { ...second, id: "third" };
  const labels = platformResultLabels([first, second, sameModel]);
  assert.notEqual(labels.get(second.id), labels.get(sameModel.id));
});

test("saved live artifacts keep provenance, failures remain visible, and checks must match current artifacts", () => {
  const s = variant(semantica), a = variant(auto);
  const artifact = (v: ComparisonVariant, id: string, origin: ComparisonArtifact["origin"] = "live"): ComparisonArtifact => ({ id, variant_id: v.id, case_id: v.case_id, stage: "candidates", origin, format: "json", title: id, content: "{}", input_hash: "input", source_document_ids: [], source_location: "", explanation: "", created_at: v.created_at });
  const graph = artifact(s, "graph"), schema = artifact(a, "schema");
  const member = (v: ComparisonVariant, artifacts: ComparisonArtifact[], execution_status: ComparisonMember["execution_status"]): ComparisonMember => ({ variant: v, platform: v.platform_snapshot ?? null, artifacts, execution_status, error: execution_status === "failed" ? "生成失败示例" : null, elapsed_ms: null, provenance: "live", input_matches: true, summary: { pass: 0, fail: 0, pending: 0, total: 0 }, results: [] });
  const generated = { id: "generated", mode: "live", members: [member(s, [graph], "completed"), member(a, [schema], "completed")] } as ComparisonRun;
  const failed = { id: "failed", mode: "live", members: [member(a, [], "failed")] } as ComparisonRun;
  const revised = artifact(s, "revised", "manual");
  const [sem, terms] = platformOutputs({ variants: [s, a], artifacts: [revised, schema, graph], runs: [failed, generated] });
  assert.deepEqual(sem.artifacts, [revised]);
  assert.equal(sem.check, undefined, "The previous check cannot be attributed to the revised result");
  assert.deepEqual(terms.artifacts, [schema]);
  assert.equal(terms.generation?.member.execution_status, "failed");
  assert.equal(terms.check?.run.id, generated.id, "A failed rerun must not hide earlier valid evidence");
  assert.deepEqual(storedPlatformRun([a.id]), { mode: "stored", variant_ids: [a.id], baseline_variant_id: null });
});
