export interface AuditMetricItem {
  humanReviewed?: boolean;
  judgeFallback?: boolean;
  judgeModel?: string | null;
  reviewNote?: string | null;
}

export interface JudgeAuditMetrics {
  total: number;
  humanReviewedCount: number;
  humanReviewRate: number;
  fallbackCount: number;
  fallbackRate: number;
  annotatedCount: number;
  primaryJudgeModel: string | null;
  auditHealthTone: "success" | "warning" | "info";
}

export function computeJudgeAuditMetrics(
  items: readonly AuditMetricItem[],
): JudgeAuditMetrics {
  const total = items.length;
  let humanReviewedCount = 0;
  let fallbackCount = 0;
  let annotatedCount = 0;
  const modelCounts = new Map<string, number>();

  for (const item of items) {
    if (item.humanReviewed) humanReviewedCount += 1;
    if (item.judgeFallback) fallbackCount += 1;
    if (item.reviewNote && item.reviewNote.trim().length > 0) {
      annotatedCount += 1;
    }
    const model = item.judgeModel?.trim();
    if (model) {
      modelCounts.set(model, (modelCounts.get(model) ?? 0) + 1);
    }
  }

  let primaryJudgeModel: string | null = null;
  let maxModelCount = 0;
  for (const [model, count] of modelCounts.entries()) {
    if (count > maxModelCount) {
      maxModelCount = count;
      primaryJudgeModel = model;
    }
  }

  const denom = Math.max(1, total);
  const humanReviewRate = Number((humanReviewedCount / denom).toFixed(4));
  const fallbackRate = Number((fallbackCount / denom).toFixed(4));

  const auditHealthTone: JudgeAuditMetrics["auditHealthTone"] =
    fallbackCount > 0 && fallbackRate >= 0.1
      ? "warning"
      : humanReviewedCount > 0 && fallbackCount === 0
        ? "success"
        : "info";

  return {
    total,
    humanReviewedCount,
    humanReviewRate,
    fallbackCount,
    fallbackRate,
    annotatedCount,
    primaryJudgeModel,
    auditHealthTone,
  };
}
