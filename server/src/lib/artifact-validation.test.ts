import assert from "node:assert/strict";
import test from "node:test";
import { artifactContentError, inferArtifactFormat } from "../shared/artifact-validation";

test("JSON validation accepts every JSON value without inventing an ontology schema", () => {
  for (const content of ["null", "true", "42", '"设备"', "[]", "{}", ' \n {"classes": []} \n']) {
    assert.equal(artifactContentError("json", content), null);
  }
  assert.equal(artifactContentError("text", "{malformed"), null);
  assert.equal(artifactContentError("ttl", "@prefix ex: <https://example.org/> ."), null);
});

test("JSON errors never expose content and require explicit BOM removal", () => {
  for (const content of ["", " ", '{"private-source": SYNTHETIC_PRIVATE_CONTENT}', "[1,]", "```json\n{}\n```", "{}{}"] ) {
    const error = artifactContentError("json", content);
    assert.match(error ?? "", /不是有效 JSON/);
    assert.doesNotMatch(error ?? "", /SYNTHETIC_PRIVATE_CONTENT|private-source/);
  }
  assert.match(artifactContentError("json", "\uFEFF{}") ?? "", /BOM/);
  assert.equal(artifactContentError("json", '{"text":"\uFEFF"}'), null);
});

test("format inference covers supported ontology and Markdown suffixes case-insensitively", () => {
  for (const extension of ["ttl", "owl", "nt", "nq", "n3"]) assert.equal(inferArtifactFormat(`model.${extension}`), "ttl");
  for (const name of ["notes.md", "notes.MARKDOWN"]) assert.equal(inferArtifactFormat(name), "markdown");
  assert.equal(inferArtifactFormat("model.JSON"), "json");
  for (const name of ["json", "model.csv", "model.yaml", "file", "model.json.txt", "model.json/final"]) assert.equal(inferArtifactFormat(name), "text");
});
