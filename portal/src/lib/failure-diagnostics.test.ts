import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  classifyFailureBucket,
  summarizeFailureBuckets,
} from "./failure-diagnostics.ts";

describe("failure-diagnostics", () => {
  it("classifies passing items as null and prioritizes regression", () => {
    assert.equal(
      classifyFailureBucket({
        answer: "East Region",
        afterAnswer: "East Region",
        afterStatus: "correct",
        change: "improved",
      }),
      null,
    );
    assert.equal(
      classifyFailureBucket({
        answer: "128500",
        afterAnswer: "99000",
        afterStatus: "wrong",
        change: "regressed",
      }),
      "regression",
    );
  });

  it("classifies empty/refusal, numeric mismatch, negation reversal, partial coverage, and wrong entity", () => {
    assert.equal(
      classifyFailureBucket({
        answer: "SUP-02",
        afterAnswer: "Unable to answer from available records.",
        afterStatus: "wrong",
        change: "unchanged",
      }),
      "empty_or_refusal",
    );
    assert.equal(
      classifyFailureBucket({
        answer: "Total is $148,500",
        afterAnswer: "Total is $120,000",
        afterStatus: "wrong",
        change: "unchanged",
      }),
      "numeric_mismatch",
    );
    assert.equal(
      classifyFailureBucket({
        answer: "No active delay on line X200",
        afterAnswer: "Active delay detected on line X200",
        afterStatus: "wrong",
        change: "unchanged",
      }),
      "negation_reversal",
    );
    assert.equal(
      classifyFailureBucket({
        answer: "East Region, 128500",
        afterAnswer: "East Region",
        afterStatus: "partial",
        change: "unchanged",
      }),
      "partial_coverage",
    );
    assert.equal(
      classifyFailureBucket({
        answer: "Acme Corp",
        afterAnswer: "Global Logistics Inc.",
        afterStatus: "wrong",
        change: "unchanged",
      }),
      "wrong_entity",
    );
  });

  it("summarizes buckets sorted by descending frequency", () => {
    const summary = summarizeFailureBuckets([
      {
        answer: "100",
        afterAnswer: "200",
        afterStatus: "wrong",
        change: "unchanged",
      },
      {
        answer: "50",
        afterAnswer: "60",
        afterStatus: "wrong",
        change: "unchanged",
      },
      {
        answer: "Acme",
        afterAnswer: "",
        afterStatus: "wrong",
        change: "unchanged",
      },
      {
        answer: "Done",
        afterAnswer: "Done",
        afterStatus: "correct",
        change: "improved",
      },
    ]);
    assert.equal(summary.length, 2);
    assert.equal(summary[0]!.bucket, "numeric_mismatch");
    assert.equal(summary[0]!.count, 2);
    assert.equal(summary[1]!.bucket, "empty_or_refusal");
    assert.equal(summary[1]!.count, 1);
  });
});
