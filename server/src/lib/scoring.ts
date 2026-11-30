import type { Grade } from "./db";

/**
 * Lightweight expected-answer comparison for MVP.
 * Exact / containment after normalize; otherwise pending_human for NL answers.
 */
export function gradeAnswer(
  expected: string | null | undefined,
  actual: string | null | undefined,
): { grade: Grade; notes: string } {
  if (!actual || !actual.trim()) {
    return { grade: "unanswered", notes: "No answer returned" };
  }
  if (!expected || !expected.trim()) {
    return { grade: "pending_human", notes: "No expected answer configured" };
  }

  const e = normalize(expected);
  const a = normalize(actual);

  if (e === a) {
    return { grade: "correct", notes: "Exact match after normalize" };
  }

  const eTokens = tokenize(e);
  const aTokens = tokenize(a);
  if (eTokens.length === 0) {
    return { grade: "pending_human", notes: "Expected answer empty after tokenize" };
  }

  const hit = eTokens.filter((t) => aTokens.includes(t)).length;
  const ratio = hit / eTokens.length;

  if (ratio >= 0.85) {
    return { grade: "correct", notes: `Token coverage ${(ratio * 100).toFixed(0)}%` };
  }
  if (ratio >= 0.45) {
    return { grade: "partial", notes: `Token coverage ${(ratio * 100).toFixed(0)}%` };
  }
  if (ratio > 0) {
    return { grade: "wrong", notes: `Token coverage ${(ratio * 100).toFixed(0)}%` };
  }

  return { grade: "pending_human", notes: "No shared tokens; needs human review" };
}

function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[，。；、,.!?;:()（）\[\]【】"'“”‘’]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenize(s: string): string[] {
  return s
    .split(" ")
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}
