import assert from "node:assert/strict";
import test from "node:test";
import { autoOntologyParams } from "../src/app/platforms/auto-ontology";

test("editing an AutoOntology connection retains its explicit request budget", () => {
  const stored = {mode: "schema_to_terms", provider: "openai", timeout_ms: 5000};
  const before = structuredClone(stored);
  const saved = autoOntologyParams(JSON.parse(JSON.stringify(stored)));
  assert.equal(saved.timeout_ms, 5000);
  assert.deepEqual(saved, stored);
  assert.deepEqual(stored, before);
  assert.deepEqual(autoOntologyParams({}), {mode: "schema_to_terms", provider: "openai"});
  for (const timeout_ms of [100, 60000]) assert.equal(autoOntologyParams({timeout_ms}).timeout_ms, timeout_ms);
});

test("invalid or unsupported connection settings are rejected instead of silently reset", () => {
  for (const timeout_ms of [99, 60001, "5000", null, true, NaN, Infinity]) {
    assert.throws(() => autoOntologyParams({timeout_ms}), /请求超时预算/);
  }
  for (const params of [null, [], {mode: "text_to_ontology"}, {provider: "other"}, {extra: true}]) {
    assert.throws(() => autoOntologyParams(params), /AutoOntology/);
  }
});
