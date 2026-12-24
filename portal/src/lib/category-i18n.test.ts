import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { localizeDimensionLabel } from "./category-i18n.ts";

describe("category-i18n", () => {
  it("localizes built-in benchmark categories and difficulties into EN and ZH", () => {
    assert.equal(localizeDimensionLabel("cross_table_join", "en-US"), "Cross-Table Join");
    assert.equal(localizeDimensionLabel("cross_table_join", "zh-CN"), "跨表关联查询");
    assert.equal(localizeDimensionLabel("ontology_hierarchy", "zh"), "本体层级继承");
    assert.equal(localizeDimensionLabel("aggregation", "en"), "Aggregation");
    assert.equal(localizeDimensionLabel("hard", "zh-CN"), "困难");
    assert.equal(localizeDimensionLabel("easy", "en-US"), "Easy");
  });

  it("preserves custom user-defined categories verbatim and handles empty input", () => {
    assert.equal(localizeDimensionLabel("Custom-AML-Rule", "zh-CN"), "Custom-AML-Rule");
    assert.equal(localizeDimensionLabel("  ", "en-US"), "");
    assert.equal(localizeDimensionLabel(null, "zh-CN"), "");
  });
});
