import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createHttpApp } from "./app";
import { validateGenerationMode } from "../lib/comparison-input";

test("the downloadable single-table example preserves the fixed synthetic fixture and passes preflight", async t => {
  const app = await createHttpApp();
  t.after(() => app.close());
  const response = await app.inject({url: "/api/examples/sales-order-schema"});
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["content-disposition"], 'attachment; filename="sales-order-schema.json"');
  assert.equal(response.headers["cache-control"], "no-store");
  const fixture = JSON.parse(fs.readFileSync(new URL("../../../integrations/auto-ontology/fixtures/sales-order-schema.json", import.meta.url), "utf8"));
  assert.deepEqual(response.json(), fixture);
  validateGenerationMode([{id: "synthetic", platform_id: "synthetic", name: "AutoOntology", adapter_type: "auto-ontology-bridge", endpoint: "http://127.0.0.1:8766", model_name: "fixture-model", secret_env_name: null, params: {mode: "schema_to_terms"}}], [{filename: "sales-order-schema.json", text: response.body}]);
});
