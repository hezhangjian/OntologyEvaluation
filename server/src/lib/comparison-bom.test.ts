import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ComparisonRun } from "../shared/comparison-types";

test("frozen UTF-8 source keeps its BOM, bytes and fingerprint when sent to a bridge", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ontology-bom-"));
  process.env.ONTOLOGY_DATA_ROOT = root;
  const cases = await import("./cases");
  const { readComparisonDocuments } = await import("./comparison-worker");
  t.after(() => {
    cases.getCaseDb().close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const item = cases.createCase({ title: "UTF-8 source", concern: "Preserve original source bytes" });
  const graph = fs.readFileSync(new URL("../../../integrations/semantica/fixtures/maintenance-graph.json", import.meta.url));
  for (const withBom of [false, true]) {
    const source = withBom ? Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), graph]) : graph;
    const document = await cases.addDocument(item.id, new File([new Uint8Array(source)], withBom ? "bom.json" : "plain.json", { type: "application/json" }));
    const run: ComparisonRun = {
      id: "bom-run", case_id: item.id, baseline_variant_id: "unused", mode: "live", trigger: "manual",
      status: "queued", created_at: item.created_at, started_at: null, finished_at: null,
      benchmark_hash: "unused", input_hash: "unused", previous_run_id: null,
      snapshot: { case: item, documents: [document], rules: [] }, members: [], error: null,
    };
    const [sent] = readComparisonDocuments(run);
    assert.deepEqual(Buffer.from(sent.text, "utf8"), source);
    assert.equal(sent.sha256, createHash("sha256").update(Buffer.from(sent.text, "utf8")).digest("hex"));
    assert.equal(sent.text.startsWith("\ufeff"), withBom);
    assert.deepEqual(cases.downloadDocument(item.id, document.id).bytes, source);
  }
});
