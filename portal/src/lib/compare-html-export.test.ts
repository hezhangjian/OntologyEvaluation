import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { buildComparisonHtmlDocument } from "./compare-html-export.ts";

describe("compare-html-export", () => {
  it("renders KPI matrix, Wilson CI, McNemar p-value, latency row, agreement bar, and XSS-safe question rows", () => {
    const html = buildComparisonHtmlDocument({
      reports: [
        {
          reportId: "r1",
          name: "Baseline <v1>",
          platformName: "GraphRAG",
          isBaseline: true,
          ontologyQualityScore: 52,
          ontologyClassCount: 3,
          ontologyRelationCount: 1,
          summary: {
            beforeAccuracy: 0.25,
            afterAccuracy: 0.5,
            accuracyDelta: 0.25,
            afterCiLow: 0.15,
            afterCiHigh: 0.85,
            avgAfterLatencyMs: 420,
            p95AfterLatencyMs: 610,
          },
        },
        {
          reportId: "r2",
          name: "Candidate v2",
          platformName: "DataArts",
          isBestAfterAccuracy: true,
          mcnemarPValueVsBaseline: 0.03125,
          isSignificantVsBaseline: true,
          ontologyQualityScore: 94,
          ontologyClassCount: 5,
          ontologyRelationCount: 4,
          summary: {
            beforeAccuracy: 0.25,
            afterAccuracy: 1.0,
            accuracyDelta: 0.75,
            afterCiLow: 0.65,
            afterCiHigh: 1.0,
            avgAfterLatencyMs: 145,
            p95AfterLatencyMs: 210,
          },
        },
      ],
      rows: [
        {
          index: 1,
          question: "Which <entity> has highest spend?",
          answer: "Acme Corp",
          hasDifference: true,
          allWrong: false,
          cells: [
            {
              reportId: "r1",
              present: true,
              afterStatus: "wrong",
              afterAnswer: "Unknown",
            },
            {
              reportId: "r2",
              present: true,
              afterStatus: "correct",
              afterAnswer: "Acme Corp",
              vsBaseline: "better",
            },
          ],
        },
      ],
    });

    assert.ok(html.includes("Baseline &lt;v1&gt;"));
    assert.ok(html.includes("Which &lt;entity&gt; has highest spend?"));
    assert.ok(html.includes("Expected: Acme Corp"));
    assert.ok(html.includes("McNemar p=0.031"));
    assert.ok(html.includes("145ms / P95 210ms"));
    assert.ok(html.includes("Ontology Quality"));
    assert.ok(html.includes("94/100"));
    assert.ok(html.includes("Best Schema"));
    assert.ok(html.includes("Disputed: <strong>1</strong>"));
    assert.ok(html.includes("↑ better"));
  });
});
