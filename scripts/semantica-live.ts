import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

async function main() {
  const args = process.argv.slice(2).filter(arg => arg !== "--");
  if (!args.length) { console.log("SKIP real Semantica: choose --graph or --text to send a synthetic input."); return; }
  if (args.length !== 1 || !["--graph", "--text"].includes(args[0])) throw new Error("Choose exactly one of --graph and --text.");
  const endpoint = process.env.SEMANTICA_BRIDGE_URL;
  if (!endpoint) throw new Error("Real call requested: set SEMANTICA_BRIDGE_URL to the running bridge.");
  const graph = args[0] === "--graph";
  const mode = graph ? "graph_to_ontology" : "text_to_ontology";
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "oe-semantica-live-"));
  process.env.ONTOLOGY_DATA_ROOT = root;
  try {
    const cases = await import("../server/src/lib/cases");
    const comparison = await import("../server/src/lib/comparisons");
    const { savePlatform } = await import("../server/src/lib/platforms");
    const { checkComparisonConnection } = await import("../server/src/lib/comparison-adapters");
    const { processNextComparison } = await import("../server/src/lib/comparison-worker");
    try {
      const item = cases.createCase({title:"Maintenance records", concern:"Identify devices and their repair records"});
      const source = graph ? fs.readFileSync(new URL("../integrations/semantica/fixtures/maintenance-graph.json", import.meta.url), "utf8") : "A technician repairs a pump. Each repair record identifies the device that was repaired, the technician who performed the work and the replacement part.";
      const doc = await cases.addDocument(item.id, new File([source], graph ? "maintenance.json" : "maintenance.txt"));
      comparison.updateComparisonInputs(item.id, {document_ids:[doc.id]});
      cases.addRule(item.id, {label:"核对生成的类", stage:"candidates", kind:"contains", expected:"\"classes\""});
      cases.addRule(item.id, {label:"人工判断关系方向", stage:"candidates", kind:"manual"});
      const profile = savePlatform({name:"Real Semantica", adapter_type:"semantica-bridge", endpoint, params:{mode}, secret_env_name:process.env.SEMANTICA_BRIDGE_TOKEN_ENV});
      const variant = comparison.createComparisonVariant(item.id, {platform_id:profile.id,name:"Live integration",version:"1"});
      const health = await checkComparisonConnection(variant.platform_snapshot!);
      if (!health.ok) throw new Error("Bridge is not ready for the selected configuration.");
      const round = comparison.createComparisonRun(item.id, {mode:"live",variant_ids:[variant.id]});
      assert.equal(round.status,"queued");
      await processNextComparison();
      const saved = comparison.getComparisonRun(item.id,round.id);
      const member = saved.members[0];
      assert.equal(saved.status,"completed", "Real generation did not complete; inspect bridge status and configuration.");
      assert.equal(member.metadata?.framework,"Semantica");
      assert.ok(member.metadata.framework_version);
      assert.equal(member.metadata.mode,mode);
      assert.equal(member.metadata.input_hash, round.input_hash);
      assert.equal(member.input_matches,true);
      assert.equal(member.summary.pass,1);
      assert.equal(member.summary.pending,1);
      const model = member.artifacts.find(artifact => artifact.stage === "candidates");
      assert.ok(model && model.source_document_ids.includes(doc.id) && JSON.parse(model.content).classes.length > 0);
      console.log(`PASS REAL Semantica ${mode}: nonempty ontology, matching input receipt, one structural check and one pending human review.`);
    } finally { cases.getCaseDb().close(); }
  } finally { fs.rmSync(root, {recursive:true, force:true}); }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
