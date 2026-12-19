import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  detectDuplicateQuestions,
  normalizeQuestionForDedup,
} from "./question-duplicates.ts";

describe("question-duplicates", () => {
  it("normalizes whitespace, case, and trailing punctuation", () => {
    assert.equal(
      normalizeQuestionForDedup("  What is   Order O101's amount??? "),
      "what is order o101's amount",
    );
    assert.equal(
      normalizeQuestionForDedup("客户C02的信用等级是什么？"),
      "客户c02的信用等级是什么",
    );
  });

  it("identifies duplicate clusters and isolates redundant extra copies", () => {
    const res = detectDuplicateQuestions([
      { id: "q1", question: "What is the credit rating of C02?" },
      { id: "q2", question: "what is the credit rating of c02" },
      { id: "q3", question: "Which supplier delivers P01?" },
      { id: "q4", question: "What is the   credit rating of C02???" },
    ]);

    assert.equal(res.groupCount, 1);
    assert.deepEqual([...res.duplicateIds].sort(), ["q1", "q2", "q4"]);
    assert.deepEqual(res.extraDuplicateIds, ["q2", "q4"]);
  });

  it("returns empty sets when all questions are unique", () => {
    const res = detectDuplicateQuestions([
      { id: "q1", question: "Question A?" },
      { id: "q2", question: "Question B?" },
    ]);
    assert.equal(res.groupCount, 0);
    assert.equal(res.duplicateIds.size, 0);
    assert.equal(res.extraDuplicateIds.length, 0);
  });
});
