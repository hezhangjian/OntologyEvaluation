import assert from "node:assert/strict";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PlatformConfig } from "ontology-evaluation-server/shared/comparison-types";
import { modeLabel, platformType } from "ontology-evaluation-server/shared/platform-catalog";
import { SchemaInputHint } from "../src/app/cases/[id]/compare/forms";
import { liveInputIssue, liveInputModes, liveRunLabel, supportsLive } from "../src/app/cases/[id]/compare/generation";
import { generationReceipt, memberMode } from "../src/app/cases/[id]/compare/receipt";

const auto: PlatformConfig = {
  id: "auto", platform_id: "auto", name: "Auto-Ontology", adapter_type: "auto-ontology-bridge",
  endpoint: "http://127.0.0.1:8766", model_name: "requested-model", secret_env_name: null,
  params: platformType("auto-ontology-bridge")!.default_params,
};

test("schema generation explicitly requires one JSON and refuses mixed live modes", () => {
  assert.ok(supportsLive(auto));
  assert.ok(!supportsLive({ ...auto, endpoint: null }));
  const modes = liveInputModes([auto, null, undefined]);
  assert.deepEqual([...modes], ["schema_to_terms"]);
  assert.equal(liveRunLabel(modes, false), "生成术语并检查");
  assert.equal(liveRunLabel(modes, true), "生成术语并对比");
  assert.match(modeLabel([...modes][0]), /术语与字段映射/);
  const schema = { filename: "sales-order.JSON" };
  const doc = { filename: "evidence.docx" };
  assert.equal(liveInputIssue(modes, [schema]), "");
  assert.match(liveInputIssue(modes, [doc]), /\.json 表结构/);
  assert.match(liveInputIssue(modes, [schema, doc]), /仅接受 1 份 JSON/);
  assert.match(liveInputIssue(modes, []), /仅接受 1 份 JSON/);
  for (const params of [{}, { mode: "text_to_ontology" }]) {
    const other = { ...auto, adapter_type: "semantica-bridge", params };
    assert.match(liveInputIssue(liveInputModes([auto, other]), [schema]), /分别运行/);
    assert.equal(liveInputIssue(liveInputModes([other]), [schema]), "");
    assert.equal(liveRunLabel(liveInputModes([other]), false), "生成并检查");
  }
  const generic = { ...auto, adapter_type: "benchmark-http", params: {} };
  assert.ok(supportsLive(generic));
  assert.deepEqual([...liveInputModes([generic])], []);
  assert.equal(memberMode({ platform: auto, provenance: "live", metadata: { mode: "text_to_ontology" } }), "schema_to_terms");
  assert.match(renderToStaticMarkup(createElement(SchemaInputHint)), /仅选 1 份.*href="\/api\/examples\/sales-order-schema".*1–16 列.*不调用模型/);
});

test("schema receipt renders upstream provenance and reported aggregate usage only", () => {
  const commit = "0123456789abcdef0123456789abcdef01234567";
  const source = { platform: auto, provenance: "manual" as const, metadata: {
    framework: "AutoOntology", framework_version: "1.2.3", mode: "schema_to_terms", upstream_commit: commit,
    scope: "single_table_terms", entrypoint: "auto_ontology.semantic.term_extractor.extract_term",
    actual_models: ["model-a", "model-b", "model-a", { private: "hidden" }, "sk-never-display"],
    llm_calls: 2, usage: { total_tokens: 15, prompt_tokens: 10, completion_tokens: 5, private: "hidden" },
    usage_complete: true, provider_sdk_version: "2.3.4", model: "requested-model", unrelated: { private: "hidden" },
  } };
  const receipt = generationReceipt(source)!;
  assert.match(receipt.summary, /AutoOntology 1\.2\.3.*术语与字段映射.*回执模型：model-a、model-b/);
  const details = receipt.details.join("\n");
  assert.ok(details.includes(commit));
  assert.match(details, /回执范围：单表元数据.*原生 TableTermsResult.*不是完整语义编译/);
  assert.match(details, /term_extractor\.extract_term/);
  assert.match(details, /提供方 SDK 版本：2\.3\.4/);
  assert.match(details, /模型调用：2 次/);
  assert.match(details, /累计 15 · 输入 10 · 输出 5/);
  assert.doesNotMatch(JSON.stringify(receipt), /hidden|sk-never-display|requested-model/);
  const missing = generationReceipt({ ...source, metadata: { mode: "schema_to_terms", usage: { prompt_tokens: 0 }, usage_complete: false } })!;
  assert.match(missing.summary, /回执模型：未报告/);
  assert.match(missing.details.join("\n"), /总量未报告 · 输入 0（回执不完整）/);
  assert.equal(generationReceipt({ ...source, metadata: undefined }), null);
  const unsafe = generationReceipt({ ...source, metadata: { ...source.metadata,
    framework_version: "curl:token-synthetic", provider_sdk_version: "https://example.invalid/sk-synthetic",
    upstream_commit: "invalid-commit", entrypoint: "arbitrary.path", scope: "single_table_terms_and_column_mappings",
  } })!;
  assert.match(unsafe.details.join("\n"), /连接范围/);
  assert.doesNotMatch(JSON.stringify(unsafe), /回执范围|synthetic|arbitrary|invalid-commit/);
});

test("Semantica text displays synthetic provider token counts without inferring totals or call counts", () => {
  const source = { platform: null, provenance: "live" as const, metadata: {
    framework: "Semantica", framework_version: "0.8.0", mode: "text_to_ontology", actual_model: "fixture/synthetic-model:demo",
    llm_calls: 99, usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 19, api_key: "hidden" },
  } };
  const receipt = generationReceipt(source)!;
  assert.match(receipt.summary, /回执模型：fixture\/synthetic-model:demo/);
  assert.deepEqual(receipt.details, ["提供方回执用量（tokens）：总量 19 · 输入 11 · 输出 7"]);
  const partial = generationReceipt({ ...source, metadata: { ...source.metadata, actual_model: "fixture/sk-synthetic", usage: { prompt_tokens: 0, completion_tokens: -1, total_tokens: "99" } } })!;
  assert.match(partial.summary, /回执模型：未报告/);
  assert.deepEqual(partial.details, ["提供方回执用量（tokens）：总量未报告 · 输入 0"]);
});

test("legacy Semantica graph receipts still say that no model was used", () => {
  const receipt = generationReceipt({ platform: null, provenance: "live", metadata: {
    framework: "Semantica", framework_version: "0.8.0", mode: "graph_to_ontology", actual_model: "synthetic", usage: { total_tokens: 10 },
  } });
  assert.match(receipt!.summary, /Semantica 0\.8\.0.*无需模型，未做文本抽取/);
  assert.deepEqual(receipt!.details, []);
});
