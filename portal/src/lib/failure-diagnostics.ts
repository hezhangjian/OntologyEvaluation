import type { ReportItemComparison } from "@ontology-evaluation/api/types";

export type FailureBucketId =
  | "regression"
  | "empty_or_refusal"
  | "numeric_mismatch"
  | "negation_reversal"
  | "partial_coverage"
  | "wrong_entity";

export interface FailureBucketSummary {
  bucket: FailureBucketId;
  count: number;
  share: number;
}

const REFUSAL_PATTERNS = [
  /^$/,
  /\b(unknown|n\/a|none|not found|cannot determine|no data|unable to answer|insufficient|unavailable)\b/i,
  /(无法确定|无法回答|未知|未找到|暂无数据|没有相关信息|不明确)/,
];

const NEGATION_PATTERN =
  /\b(no|not|never|none|neither|without|false|cannot|can't|won't|isn't|aren't|doesn't|didn't)\b|(不是|没有|无法|否|无|未|不能|并非)/i;

function extractNormalizedNumbers(text: string): string[] {
  const matches = text.match(/-?\d[\d,]*(?:\.\d+)?/g) ?? [];
  return matches.map((raw) => {
    const cleaned = raw.replace(/,/g, "");
    const num = Number(cleaned);
    return Number.isFinite(num) ? String(num) : cleaned;
  });
}

/**
 * Classifies a non-correct (or regressed) report item into a single root-cause failure bucket.
 * Returns null for items that passed cleanly after modeling without regression.
 */
export function classifyFailureBucket(
  item: Pick<
    ReportItemComparison,
    "answer" | "afterAnswer" | "afterStatus" | "change"
  >,
): FailureBucketId | null {
  if (item.change === "regressed") {
    return "regression";
  }
  if (item.afterStatus === "correct") {
    return null;
  }

  const after = (item.afterAnswer ?? "").trim();
  const expected = (item.answer ?? "").trim();

  if (!after || REFUSAL_PATTERNS.some((re) => re.test(after))) {
    return "empty_or_refusal";
  }

  const expectedNums = extractNormalizedNumbers(expected);
  const actualNums = extractNormalizedNumbers(after);
  if (expectedNums.length > 0 && actualNums.length > 0) {
    const actualSet = new Set(actualNums);
    const missingExpectedNum = expectedNums.some((n) => !actualSet.has(n));
    if (missingExpectedNum) {
      return "numeric_mismatch";
    }
  }

  const expectedNeg = NEGATION_PATTERN.test(expected);
  const actualNeg = NEGATION_PATTERN.test(after);
  if (expectedNeg !== actualNeg) {
    return "negation_reversal";
  }

  if (item.afterStatus === "partial") {
    return "partial_coverage";
  }

  return "wrong_entity";
}

/**
 * Aggregates failure root-cause counts across all items in a report, sorted by descending frequency.
 */
export function summarizeFailureBuckets(
  items: readonly ReportItemComparison[],
): FailureBucketSummary[] {
  const counts = new Map<FailureBucketId, number>();
  let totalFailures = 0;

  for (const item of items) {
    const bucket = classifyFailureBucket(item);
    if (!bucket) continue;
    counts.set(bucket, (counts.get(bucket) ?? 0) + 1);
    totalFailures += 1;
  }

  if (totalFailures === 0) return [];

  return [...counts.entries()]
    .map(([bucket, count]) => ({
      bucket,
      count,
      share: Number((count / totalFailures).toFixed(4)),
    }))
    .sort((a, b) => b.count - a.count || a.bucket.localeCompare(b.bucket));
}
