import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { OntologyAnalysis } from "@ontology-evaluation/api/types";
import { buildOntologySpecHtml } from "./ontology-html-export.ts";

describe("ontology-html-export", () => {
  it("renders self-contained HTML ontology spec with KPIs, diagnostics, tables, Turtle/Mermaid appendix, and XSS escaping", () => {
    const analysis: OntologyAnalysis = {
      format: "turtle",
      summary: {
        qualityScore: 91,
        classCount: 2,
        relationCount: 1,
        propertyCount: 3,
        orphanClassCount: 0,
        documentationCoverage: 1,
      },
      nodes: [
        {
          id: "Customer",
          label: "Customer <VIP>",
          kind: "class",
          propertyCount: 2,
          description: 'Primary "buyer" & account',
        },
        {
          id: "Order",
          label: "Sales Order",
          kind: "class",
          parentId: "Customer",
          propertyCount: 1,
          description: "Commercial order",
        },
      ],
      edges: [
        {
          source: "Order",
          target: "Customer",
          label: "placedBy",
          kind: "relation",
        },
      ],
      issues: [
        {
          code: "sample_info",
          severity: "info",
          message: "Consider adding <script>alert(1)</script> check",
        },
      ],
    };

    const html = buildOntologySpecHtml(analysis, 'CRM "V2" Spec');
    assert.ok(html.startsWith("<!doctype html>"));
    assert.ok(html.includes("<title>CRM &quot;V2&quot; Spec</title>"));
    assert.ok(html.includes("91/100"));
    assert.ok(html.includes("100%"));
    assert.ok(html.includes("Customer &lt;VIP&gt;"));
    assert.ok(html.includes("Primary &quot;buyer&quot; &amp; account"));
    assert.equal(html.includes("<script>alert(1)</script>"), false);
    assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert.ok(html.includes("Appendix A — Canonical W3C Turtle"));
    assert.ok(html.includes("Appendix B — Mermaid Class Diagram"));
  });
});
