import assert from "node:assert/strict";
import test from "node:test";
import { checkedAt, platforms, rows, type PlatformId } from "../src/features/platform-comparison/catalog";
import { comparisonMarkdown, defaultFilters, demoCasePath, readFilters, togglePlatform, visibleRows, writeFilters } from "../src/features/platform-comparison/comparison";

test("comparison URL validates platform count, identifiers and filters", () => {
  const params = new URLSearchParams({ platforms: "protege,garbage,protege,semantica", group: "标准与验证", q: "OWL", diff: "1", demo_case: "test-1" });
  const filters = readFilters(params);
  assert.deepEqual(filters, { ids: ["semantica", "protege"], group: "标准与验证", search: "OWL", differences: true });
  assert.deepEqual(readFilters(writeFilters(filters, params)), filters);
  assert.equal(writeFilters(defaultFilters, params).toString(), "demo_case=test-1");
  assert.deepEqual(readFilters(new URLSearchParams("platforms=self,self&group=invalid&diff=true")), defaultFilters);
  assert.equal(readFilters(new URLSearchParams({ q: "x".repeat(121) })).search.length, 120);
  assert.equal(demoCasePath(params.get("demo_case")), "/cases/test-1/compare?view=results");
  for (const bad of ["//example.com", "x%2Fxx", "../x", "x?new=1", "x\n", "x".repeat(65)]) assert.equal(demoCasePath(bad), undefined);
});

test("platform selection supports two through five platforms and follows catalog order", () => {
  assert.equal(defaultFilters.ids.length, 5);
  assert.ok(defaultFilters.ids.includes("auto-ontology"));
  const four = togglePlatform(defaultFilters.ids, "auto-ontology");
  const three = togglePlatform(four, "semantica");
  const two = togglePlatform(three, "foundry");
  assert.deepEqual(two, ["self", "protege"]);
  assert.deepEqual(togglePlatform(two, "self"), two);
  assert.deepEqual(togglePlatform(two, "semantica"), ["self", "semantica", "protege"]);
  assert.deepEqual(togglePlatform(four, "auto-ontology"), defaultFilters.ids);
});

test("five-platform comparison survives URL round-trip and exports pinned NVIDIA evidence", () => {
  const ids = [...defaultFilters.ids].reverse().concat("self");
  const params = new URLSearchParams({ platforms: ids.join(",") + ",invalid", demo_case: "test-1" });
  assert.deepEqual(readFilters(params), defaultFilters);
  assert.deepEqual(readFilters(writeFilters(readFilters(params), params)), defaultFilters);
  const subset = { ...defaultFilters, ids: ["self", "auto-ontology"] satisfies PlatformId[] };
  assert.deepEqual(readFilters(writeFilters(subset, params)), subset);
  const report = comparisonMarkdown(defaultFilters);
  assert.equal(rows.length, 11);
  assert.ok(report.includes(`- 平台：${platforms.map(platform => platform.name).join("、")}`));
  assert.match(report, /Auto-Ontology.*仅接入单表术语与字段映射/);
  assert.match(report, /NVIDIA\/auto-ontology\/blob\/db106c3b76111bf8f588a67f0611fb942bdcabdd\/auto_ontology\/semantic\/term_extractor\.py/);
  assert.equal(rows.find(row => row.id === "owl-rdf")?.cells["auto-ontology"].status, "unknown");
});

test("explicit legacy four-platform links restore and export exactly those four platforms", () => {
  const params = new URLSearchParams("platforms=protege,foundry,semantica,self");
  const filters = readFilters(params);
  assert.deepEqual(filters.ids, ["self", "semantica", "foundry", "protege"]);
  assert.deepEqual(readFilters(writeFilters(filters, params)), filters);
  const report = comparisonMarkdown(filters);
  assert.match(report, /^# 本体平台功能对比/);
  assert.doesNotMatch(report, /Auto-Ontology/);
});

test("difference filter keeps distinct documented capabilities but not two unknowns", () => {
  const shown = visibleRows({ ...defaultFilters, ids: ["semantica", "protege"], differences: true });
  assert.ok(shown.some(row => row.id === "owl-rdf"));
  assert.ok(!shown.some(row => row.id === "table-mapping"));
  assert.ok(rows.every(row => row.cells.self.status === "unknown"));
});

test("search considers selected platform details and combines with category", () => {
  const filters = { ...defaultFilters, ids: ["semantica", "protege"] as const, group: "查询与业务使用", search: "ｍａｎｃｈｅｓｔｅｒ ＯＷＬ" };
  assert.deepEqual(visibleRows({ ...filters, ids: [...filters.ids] }).map(row => row.id), ["query"]);
  assert.deepEqual(visibleRows({ ...filters, ids: ["self", "semantica"] }), []);
  assert.deepEqual(visibleRows({ ...filters, ids: [...filters.ids], group: "资料与建模" }), []);
});

test("Markdown includes only selected platforms, visible details, and cited sources", () => {
  const report = comparisonMarkdown({ ...defaultFilters, ids: ["self", "foundry"], group: "资料与建模", search: "流水线", differences: true });
  assert.ok(report.includes(checkedAt));
  assert.match(report, /文档核查，尚未同条件实测/);
  assert.match(report, /显示功能：1 项/);
  assert.match(report, /需配套条件 · AIP 流水线抽取：.*管理员授予 AIP 能力权限/);
  assert.match(report, /待补充自研平台版本/);
  assert.match(report, /pipeline-builder-llm/);
  assert.doesNotMatch(report, /Protégé|Semantica|创建对象类型|OWL/);
  const empty = comparisonMarkdown({ ...defaultFilters, search: "<img>" });
  assert.match(empty, /显示功能：0 项/);
  assert.match(empty, /没有符合当前筛选条件的功能/);
  assert.doesNotMatch(empty, /## 证据来源|<img>/);
});
