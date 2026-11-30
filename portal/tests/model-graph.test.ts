import assert from "node:assert/strict";
import test from "node:test";
import { diffGraphs, parseGraph, PREVIEW_LIMIT } from "../src/features/model-graph/parse";

function graph(value: unknown) {
  const result = parseGraph(JSON.stringify(value), "json");
  assert.ok(result.graph, result.message);
  return result.graph;
}

test("preserve the table and NVIDIA terms as distinct layers and map only actual fields", () => {
  const columns = ["order_id", "customer_id", "order_date", "delivery_date", "total_amount"];
  const table = graph({ table: { name: "sales_orders", description: "Order export", columns: columns.map((name, i) => ({ name, data_type: i === 0 ? "integer" : "text", description: `${name} description` })) } });
  const terms = graph({ terms: [{ name: "Sales Order", description: "An order placed by a customer", synonyms: [], attributes: ["Sales Order ID", "Customer ID", "Order Date", "Delivery Date", "Total Order Amount"].map((display_name, i) => ({ display_name, source_column: columns[i] })) }], fallback_reason: null });
  assert.equal(table.layer, "table");
  assert.equal(table.nodes[1].paths[0], "$.table.columns[0]");
  assert.equal(table.nodes[1].type, "integer");
  assert.equal(table.edges.length, 5);
  assert.equal(terms.layer, "terms");
  assert.equal(terms.edges.length, 5);
  assert.deepEqual(terms.nodes.map(n => n.name), ["Sales Order", "Sales Order ID", "Customer ID", "Order Date", "Delivery Date", "Total Order Amount"]);
  assert.equal(terms.nodes.find(n => n.name === "Delivery Date")?.fields.source_column, "delivery_date");
  assert.equal(terms.facts.fallback_reason, null);
  assert.equal(diffGraphs(table, terms), null);
});

test("entity IDs and references are exact and directional, not display names", () => {
  const devices = [{ id: "device-1", type: "Device", name: "Pump A", properties: { serial: "SYNTHETIC-A" } }, { id: "repair-1", type: "RepairRecord", name: "Pump A" }];
  const relationships = [{ source: "repair-1", target: "device-1", type: "repairsDevice" }, { source: "repair-1", target: "Device-1", type: "other" }];
  const entity = graph({ entities: devices, relationships });
  assert.equal(entity.nodes[0].name, entity.nodes[1].name);
  assert.notEqual(entity.nodes[0].id, entity.nodes[1].id);
  assert.deepEqual([entity.edges[0].from, entity.edges[0].to, entity.edges[0].path], [entity.nodes[1].id, entity.nodes[0].id, "$.relationships[0]"]);
  assert.equal(entity.nodes[2].unresolved, true);
  assert.equal(entity.nodes[2].name, "Device-1");
  assert.deepEqual(diffGraphs(entity, graph({ entities: devices.toReversed(), relationships: relationships.toReversed() })), []);
  assert.match(parseGraph('{"entities":[{"name":"Pump A"}]}', "json").message!, /entities\[0\]\.id/);
  assert.match(parseGraph('{"entities":[{"id":"same"},{"id":"same"}]}', "json").message!, /重复标识/);
});

test("ontology revisions diff exact directed edges and non-topological facts separately", () => {
  const classes = ["Device", "RepairRecord"];
  const relationship = { name: "repairsDevice", domain: "RepairRecord", range: "Device" };
  const initial = graph({ classes, relationships: [], cause_status: "candidate" });
  const revised = graph({ classes, relationships: [relationship], cause_status: "candidate" });
  assert.deepEqual(diffGraphs(initial, revised), [{ kind: "新增", category: "关系", label: "RepairRecord —repairsDevice→ Device" }]);
  assert.deepEqual(diffGraphs(revised, initial), [{ kind: "移除", category: "关系", label: "RepairRecord —repairsDevice→ Device" }]);
  const sole = graph({ classes, relationships: [{ ...relationship, range: ["Device"], domain: ["RepairRecord"] }], cause_status: "soleRootCause", evidence: "incident" });
  assert.deepEqual(diffGraphs(revised, sole), [{ kind: "变更", category: "模型信息", label: "cause_status" }, { kind: "新增", category: "模型信息", label: "evidence" }]);
  assert.deepEqual(sole.facts, { cause_status: "soleRootCause", evidence: "incident" });
  assert.deepEqual(diffGraphs(revised, graph({ classes, relationships: [{ ...relationship, domain: "Device", range: "RepairRecord" }], cause_status: "candidate" })), [{ kind: "变更", category: "关系", label: "Device —repairsDevice→ RepairRecord" }]);
});

test("Semantica graph mode preserves Repairrecord, the unresolved RepairRecord and data ranges", () => {
  const classes = [{ name: "Device", uri: "urn:Device", label: "Device", comment: "Class representing device entities" }, { name: "Repairrecord", uri: "urn:Repairrecord", metadata: { inferred_from: "RepairRecord" } }];
  const properties = [{ name: "repairsDevice", type: "object", domain: ["RepairRecord"], range: ["Device"] }, { name: "name", type: "data", domain: ["Device", "Repairrecord"], range: "xsd:string" }];
  const g = graph({ classes, properties });
  const unresolved = g.nodes.find(n => n.name === "RepairRecord");
  assert.equal(unresolved?.unresolved, true);
  assert.deepEqual(unresolved.paths, ["$.properties[0].domain"]);
  assert.equal(g.edges[0].from, unresolved.id);
  assert.equal(g.nodes.find(n => n.name === "Repairrecord")?.unresolved, undefined);
  const data = g.nodes.find(n => n.name === "name");
  assert.equal(data?.type, "数据属性");
  assert.deepEqual(data.fields.range, ["xsd:string"]);
  assert.equal(g.edges.filter(edge => edge.to === data.id).length, 2);
  assert.ok(!g.nodes.some(n => n.name === "xsd:string"));
  assert.deepEqual(diffGraphs(g, graph({ classes, properties: [properties[0], { ...properties[1], domain: ["Repairrecord", "Device", "Device"], range: ["xsd:string"] }] })), []);
});

test("Semantica text mode distinguishes inheritance, relation spelling and set membership", () => {
  const classes = [{ name: "Device", uri: "urn:Device" }, { name: "Pump", uri: "urn:Pump", parent: "Device" }, { name: "MaintenanceRecord", uri: "urn:MaintenanceRecord" }, { name: "Factory" }];
  const properties = [{ name: "repairedDevice", type: "object", domain: "MaintenanceRecord", range: "urn:Device" }, { name: "appliesTo", type: "object", domain: ["MaintenanceRecord", "Factory"], range: ["Device", "Pump"] }];
  const g = graph({ classes, properties });
  const [device, pump, record] = g.nodes;
  assert.ok(g.edges.some(e => e.from === pump.id && e.to === device.id && e.label === "继承" && e.path === "$.classes[1].parent"));
  assert.ok(g.edges.some(e => e.from === record.id && e.to === device.id && e.label === "repairedDevice"));
  const prop = g.nodes.find(n => n.name === "appliesTo");
  assert.ok(prop);
  assert.equal(prop.type, "对象属性");
  assert.equal(g.edges.filter(e => e.to === prop.id).length, 2);
  assert.equal(g.edges.filter(e => e.from === prop.id).length, 2);
  assert.equal(g.edges.filter(e => e.label === "appliesTo").length, 0, "Do not invent Cartesian business relationships");
});

test("ambiguous exact class references are diagnostics; duplicate stable URIs are invalid", () => {
  const classes = [{ name: "Device", uri: "urn:one" }, { name: "Device", uri: "urn:two" }, "RepairRecord"] as const;
  const g = graph({ classes, relationships: [{ name: "r", domain: "RepairRecord", range: "Device" }, { name: "s", domain: "RepairRecord", range: "urn:one" }] });
  assert.equal(g.nodes.find(n => n.unresolved)?.type, "引用不唯一");
  assert.equal(g.edges[1].to, g.nodes[0].id);
  assert.match(parseGraph(JSON.stringify({ classes: [classes[0], { ...classes[1], uri: "urn:one" }] }), "json").message!, /重复标识/);
});

test("malformed, unsupported and oversized data fail with a raw or download fallback", () => {
  for (const [raw, format, problem] of [
    ["{", "json", /不是有效/], ['{"unknown":["Pump A"]}', "json", /未识别/],
    ["Pump A and Repair record", "markdown", /文字/], ["@prefix : <urn:demo> .", "ttl", /不支持/],
    ['{"classes":[],"properties":[{"name":"wrong","type":"data","domain":[],"range":"xsd:string"}]}', "json", /domain/],
    [JSON.stringify({ classes: Array.from({ length: 81 }, (_, i) => `Class ${i}`) }), "json", /节点超过/],
    [`{"classes":["A"],"deep":${"[".repeat(35)}1${"]".repeat(35)}}`, "json", /嵌套过深/],
  ] as const) {
    const result = parseGraph(raw, format);
    assert.equal(result.graph, undefined);
    assert.equal(result.raw, raw);
    assert.match(result.message!, problem);
  }
  const large = parseGraph("维".repeat(PREVIEW_LIMIT / 2), "text");
  assert.match(large.message!, /超过/);
  assert.equal(large.raw, undefined);
});
