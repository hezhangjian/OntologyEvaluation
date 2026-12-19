import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { Report } from "@ontology-evaluation/api/types";
import { buildReportPrMarkdown } from "./report-markdown-export.ts";

describe("report-markdown-export", () => {
  it("renders KPI table, Wilson CI, McNemar p-value, Quality Gate, Ontology Quality, and prioritized failures", () => {
    const report: Report = {
      id: "rpt_demo",
      name: "Sales Benchmark v2",
      platformName: "OntologyEngine Pro",
      datasetName: "Sales Orders",
      tags: ["nightly", "release-rc1"],
      ontologyFileName: "sales-model.ttl",
      ontologyQuality: {
        qualityScore: 88,
        classCount: 6,
        relationCount: 7,
        propertyCount: 14,
        orphanClassCount: 0,
        documentationCoverage: 0.85,
      },
      gateResult: {
        configured: true,
        passed: false,
        reasons: ["After accuracy 75.0% is below threshold 80.0%."],
      },
      summary: {
        totalQuestions: 4,
        beforeCorrectCount: 2,
        afterCorrectCount: 3,
        beforeAccuracy: 0.5,
        afterAccuracy: 0.75,
        accuracyDelta: 0.25,
        beforeCiLow: 0.15,
        beforeCiHigh: 0.85,
        afterCiLow: 0.3,
        afterCiHigh: 0.954,
        mcnemarPValue: 0.0312,
        isStatisticallySignificant: true,
        improvedCount: 2,
        regressedCount: 1,
        judgeMode: "llm",
        avgBeforeLatencyMs: 320,
        avgAfterLatencyMs: 280,
      },
      items: [
        {
          index: 1,
          question: "What is Q1 | revenue?",
          answer: "12000",
          beforeAnswer: "12000",
          afterAnswer: "9500\nUSD",
          beforeStatus: "correct",
          afterStatus: "wrong",
          change: "regressed",
          judgeModel: "gpt-4.1",
        },
        {
          index: 2,
          question: "Who is top customer?",
          answer: "Acme",
          beforeAnswer: "Unknown",
          afterAnswer: "Acme",
          beforeStatus: "wrong",
          afterStatus: "correct",
          change: "improved",
        },
      ],
    };

    const md = buildReportPrMarkdown(report);
    assert.ok(md.includes("## OntologyEvaluation Report: Sales Benchmark v2"));
    assert.ok(md.includes("**Platform:** OntologyEngine Pro"));
    assert.ok(md.includes("**Judge:** LLM (gpt-4.1)"));
    assert.ok(md.includes("`#nightly` `#release-rc1`"));
    assert.ok(md.includes("> **CI Quality Gate:** FAILED"));
    assert.ok(
      md.includes("After accuracy 75.0% is below threshold 80.0%."),
    );
    assert.ok(md.includes("95% CI: 30.0%–95.4%"));
    assert.ok(md.includes("`p = 0.0312` (statistically significant)"));
    assert.ok(md.includes("**Quality Score:** **88/100** (`sales-model.ttl`)"));
    assert.ok(md.includes("85.0% docs"));
    assert.ok(md.includes("What is Q1 \\| revenue?"));
    assert.ok(md.includes("9500 USD"));
    assert.ok(md.includes("`regression`"));
  });

  it("omits optional sections cleanly on a minimal passing report", () => {
    const minimal: Report = {
      id: "rpt_min",
      name: "Minimal Pass",
      platformName: "Baseline",
      datasetName: "Mini",
      summary: {
        totalQuestions: 1,
        beforeCorrectCount: 1,
        afterCorrectCount: 1,
        beforeAccuracy: 1,
        afterAccuracy: 1,
        accuracyDelta: 0,
        improvedCount: 0,
        regressedCount: 0,
        judgeMode: "text",
      },
      items: [
        {
          index: 1,
          question: "Ping?",
          answer: "Pong",
          beforeAnswer: "Pong",
          afterAnswer: "Pong",
          beforeStatus: "correct",
          afterStatus: "correct",
          change: "unchanged",
        },
      ],
    };

    const md = buildReportPrMarkdown(minimal);
    assert.ok(md.includes("## OntologyEvaluation Report: Minimal Pass"));
    assert.equal(md.includes("CI Quality Gate"), false);
    assert.equal(md.includes("Generated Ontology Structural Quality"), false);
    assert.equal(md.includes("Priority Issues"), false);
  });
});
