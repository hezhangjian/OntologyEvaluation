import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { ReportComparison } from "@ontology-evaluation/api/types";
import { buildComparisonMarkdown } from "./compare-markdown-export.ts";

describe("compare-markdown-export", () => {
  it("renders scorecard including McNemar p-value, Ontology Structural Quality, latency, and aligned matrix", () => {
    const cmp: ReportComparison = {
      reports: [
        {
          reportId: "r1",
          name: "Baseline v1",
          platformName: "Legacy",
          datasetName: "CRM",
          isBaseline: true,
          ontologyQualityScore: 62,
          ontologyClassCount: 3,
          ontologyRelationCount: 1,
          summary: {
            totalQuestions: 2,
            beforeAccuracy: 0.5,
            afterAccuracy: 0.5,
            accuracyDelta: 0,
            mcnemarPValue: 1,
            isStatisticallySignificant: false,
            avgAfterLatencyMs: 410,
          },
        },
        {
          reportId: "r2",
          name: "Candidate v2",
          platformName: "OntologyPro",
          datasetName: "CRM",
          isBaseline: false,
          afterAccuracyVsBaseline: 0.5,
          betterThanBaselineCount: 1,
          sameAsBaselineCount: 1,
          worseThanBaselineCount: 0,
          ontologyQualityScore: 94,
          ontologyClassCount: 6,
          ontologyRelationCount: 5,
          summary: {
            totalQuestions: 2,
            beforeAccuracy: 0.5,
            afterAccuracy: 1,
            accuracyDelta: 0.5,
            mcnemarPValue: 0.0156,
            isStatisticallySignificant: true,
            avgAfterLatencyMs: 245,
          },
        },
      ],
      rows: [
        {
          index: 1,
          question: "Who placed | O1?",
          answer: "Acme",
          cells: [
            { present: true, afterStatus: "wrong", afterAnswer: "Unknown" },
            { present: true, afterStatus: "correct", afterAnswer: "Acme" },
          ],
        },
      ],
    };

    const md = buildComparisonMarkdown(cmp);
    assert.ok(md.includes("Baseline v1 (Baseline)"));
    assert.ok(md.includes("`p=0.0156` *"));
    assert.ok(md.includes("**94/100** (6 cls · 5 rel)"));
    assert.ok(md.includes("245 ms"));
    assert.ok(md.includes("Who placed \\| O1?"));
    assert.ok(md.includes("[correct] Acme"));
  });
});
