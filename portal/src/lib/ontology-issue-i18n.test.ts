import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { localizeOntologyIssue } from "./ontology-issue-i18n.ts";

describe("ontology-issue-i18n", () => {
  it("localizes all 9 structural and SHACL diagnostic codes into Chinese while preserving English", () => {
    const cases = [
      {
        code: "empty_ontology",
        message: "No ontology classes or tables detected.",
        expectZh: "未检测到",
      },
      {
        code: "cyclic_hierarchy",
        message: "Cyclic rdfs:subClassOf inheritance detected in class hierarchy.",
        expectZh: "循环依赖",
      },
      {
        code: "orphan_class",
        message: "Entity 'LegacyNote' has no relations, hierarchy links, or instances.",
        target: "LegacyNote",
        expectZh: "LegacyNote",
      },
      {
        code: "low_documentation",
        message: "Only 25% of classes/tables carry explicit labels or descriptions.",
        expectZh: "25%",
      },
      {
        code: "disconnected_components",
        message: "Graph is split into 3 disconnected components.",
        expectZh: "3 个互不连通",
      },
      {
        code: "missing_domain_or_range",
        message: "Object property 'placedBy' is missing rdfs:domain and rdfs:range.",
        expectZh: "rdfs:domain 与 rdfs:range",
      },
      {
        code: "self_loop_relation",
        message: "Object property 'reportsTo' connects a class to itself (reflexive relation).",
        expectZh: "reportsTo",
      },
      {
        code: "duplicate_label",
        message: "Multiple classes share the same label (OrderA, OrderB), which can cause entity ambiguity.",
        expectZh: "OrderA, OrderB",
      },
      {
        code: "deep_hierarchy",
        message: "Class inheritance depth is 8 levels (> 6), which may increase multi-hop reasoning complexity.",
        expectZh: "8 层",
      },
    ];

    for (const c of cases) {
      assert.equal(localizeOntologyIssue(c, "en-US"), c.message);
      const zh = localizeOntologyIssue(c, "zh-CN");
      assert.notEqual(zh, c.message);
      assert.ok(zh.includes(c.expectZh), `Expected '${zh}' to include '${c.expectZh}'`);
    }
  });

  it("falls back cleanly to original message for unknown codes", () => {
    assert.equal(
      localizeOntologyIssue({ code: "unknown_rule", message: "Raw warning" }, "zh-CN"),
      "Raw warning",
    );
  });
});
