import assert from "node:assert/strict";
import test from "node:test";
import { validateGenerationMode } from "./comparison-input";
import type { PlatformConfig } from "../shared/comparison-types";

const auto: PlatformConfig = {id: "synthetic", platform_id: "synthetic", name: "AutoOntology", adapter_type: "auto-ontology-bridge", endpoint: "http://127.0.0.1:8766", model_name: "fixture-model", secret_env_name: null, params: {mode: "schema_to_terms", provider: "openai"}};
const schema = {table: {name: "sales_orders", description: "Synthetic sales orders for contract testing", columns: [{name: "order_id", data_type: "integer", description: "Order identifier"}]}};
const document = (value: unknown, filename = "schema.json") => ({filename, text: JSON.stringify(value)});

test("single-table preflight accepts optional descriptions and preserves all original input", () => {
  const source = {table: {...schema.table, columns: [{name: "order_id", data_type: " integer "}, {name: "ORDER_ID", data_type: "text", description: ""}]}};
  const documents = [document(source)];
  const before = structuredClone(documents);
  validateGenerationMode([auto], documents);
  assert.deepEqual(documents, before);
});

test("schema preflight rejects malformed, multiple, oversized or ambiguous inputs without truncating them", () => {
  const invalid: Array<[{filename: string; text: string}[], RegExp]> = [
    [[{filename: "broken.json", text: "{broken"}], /JSON 格式错误/],
    [[{filename: "bom.json", text: "\uFEFF" + JSON.stringify(schema)}], /BOM/],
    [[document(schema, "schema.txt")], /JSON 文件/],
    [[], /仅接受 1 份/],
    [[document(schema), document(schema, "second.json")], /仅接受 1 份/],
    [[document({table: {...schema.table, columns: Array.from({length: 17}, (_, index) => ({name: `column_${index}`, data_type: "text"}))}})], /1 至 16 列/],
    [[document({table: {...schema.table, columns: []}})], /1 至 16 列/],
    [[document({table: {...schema.table, columns: [{name: "order_id", data_type: "int"}, {name: "order_id", data_type: "text"}]}})], /列名重复/],
    ...[" order_id", "order_id ", "\torder_id", "order_id\n"].map(name => [[document({table: {...schema.table, columns: [{name, data_type: "integer"}]}})], /字段名不能包含首尾空白/] as [{filename: string; text: string}[], RegExp]),
    [[document({table: {...schema.table, description: " "}})], /table.description.*非空/],
    [[document({table: {...schema.table, columns: [{name: "id", data_type: " "}]}})], /data_type.*非空/],
    [[document({table: {...schema.table, columns: [{name: "id", data_type: "int", description: null}]}})], /description.*文本/],
    [[document({...schema, relationships: []})], /不支持的字段/],
    [[document({table: {...schema.table, rows: []}})], /不支持的字段/],
    [[document({table: {...schema.table, columns: [{name: "id", data_type: "int", score: 1}]}})], /不支持的字段/],
    [[document({table: {...schema.table, name: "x".repeat(201)}})], /最多 200/],
    [[document({table: {...schema.table, description: "x".repeat(10001)}})], /最多 10000/],
    [[document({table: {...schema.table, columns: [{name: "id", data_type: "x".repeat(101)}]}})], /最多 100/],
    [[document({table: {...schema.table, columns: [{name: "id", data_type: "text", description: "x".repeat(4001)}]}})], /最多 4000/],
  ];
  for (const [documents, message] of invalid) {
    const before = structuredClone(documents);
    assert.throws(() => validateGenerationMode([auto], documents), message);
    assert.deepEqual(documents, before);
  }
});

test("schema, graph and text tasks cannot run in one comparison", () => {
  for (const mode of ["graph_to_ontology", "text_to_ontology"]) {
    const semantica = {...auto, adapter_type: "semantica-bridge", params: {mode}};
    assert.throws(() => validateGenerationMode([auto, semantica], [document(schema)]), /不同任务/);
  }
  const generic = {...auto, adapter_type: "benchmark-http", params: {}};
  validateGenerationMode([generic], [{filename: "notes.txt", text: "Legacy generic protocol input"}]);
});


test("schema preflight rejects duplicate JSON keys at each nesting level, including escaped equivalent names", () => {
  const serialized = JSON.stringify(schema);
  const duplicates = [
    `{"table":${JSON.stringify(schema.table)},"table":${JSON.stringify(schema.table)}}`,
    serialized.replace('"name":"sales_orders"', '"name":"old","name":"sales_orders"'),
    serialized.replace('"name":"order_id"', '"name":"old","name":"order_id"'),
    serialized.replace('"name":"sales_orders"', '"name":"old","na\\u006de":"sales_orders"'),
    serialized.replace('"data_type":"integer"', '"data_type":"old","data_\\u0074ype":"integer"'),
  ];
  for (const text of duplicates) {
    assert.doesNotThrow(() => JSON.parse(text));
    const documents = [{filename: "duplicate.json", text}];
    assert.throws(() => validateGenerationMode([auto], documents), /重复字段名/);
    assert.equal(documents[0].text, text);
  }
  assert.throws(() => validateGenerationMode([auto], [{filename: "broken.json", text: '{"name":"first","name":}'}]), /JSON 格式错误/);
});

test("JSON key scanning keeps separate objects and ignores structural characters inside escaped strings", () => {
  const source = {table: {...schema.table,
    description: 'A string containing "name":"value", {}, [], a backslash \\ and a quote \\".',
    columns: [
      {name: "id", data_type: "integer", description: 'Text with ":", "name", and {nested:["brackets"]}.'},
      {name: "label", data_type: "text", description: "Same field names are allowed in another object."},
    ],
  }};
  const documents = [document(source)];
  validateGenerationMode([auto], documents);
  assert.deepEqual(JSON.parse(documents[0].text), source);
});
