import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { computeJudgeAuditMetrics } from "./audit-metrics.ts";

describe("audit-metrics", () => {
  it("computes human review rate, fallback rate, annotations, and primary judge model", () => {
    const res = computeJudgeAuditMetrics([
      {
        judgeModel: "gpt-4o",
        humanReviewed: true,
        reviewNote: "Verified exact number",
      },
      { judgeModel: "gpt-4o", humanReviewed: false, judgeFallback: false },
      { judgeModel: "gpt-4o-mini", judgeFallback: true },
      { judgeModel: "gpt-4o", humanReviewed: true, reviewNote: "" },
    ]);

    assert.equal(res.total, 4);
    assert.equal(res.humanReviewedCount, 2);
    assert.equal(res.humanReviewRate, 0.5);
    assert.equal(res.fallbackCount, 1);
    assert.equal(res.fallbackRate, 0.25);
    assert.equal(res.annotatedCount, 1);
    assert.equal(res.primaryJudgeModel, "gpt-4o");
    assert.equal(res.auditHealthTone, "warning");
  });

  it("reports success tone when human reviews exist with zero judge fallbacks", () => {
    const res = computeJudgeAuditMetrics([
      { judgeModel: "claude-3-5-sonnet", humanReviewed: true },
      { judgeModel: "claude-3-5-sonnet", humanReviewed: false },
    ]);
    assert.equal(res.auditHealthTone, "success");
    assert.equal(res.fallbackCount, 0);
  });
});
