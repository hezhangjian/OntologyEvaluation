import { useMemo } from "react";
import type { ReportItemComparison } from "@ontology-evaluation/api/types";
import { AlertOctagon, Database, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/PageUi";
import {
  classifyFailureBucket,
  summarizeFailureBuckets,
  type FailureBucketId,
} from "@/lib/failure-diagnostics";

const BUCKET_TONES: Record<
  FailureBucketId,
  "danger" | "warning" | "info" | "neutral"
> = {
  regression: "danger",
  empty_or_refusal: "warning",
  numeric_mismatch: "danger",
  negation_reversal: "danger",
  partial_coverage: "info",
  wrong_entity: "warning",
};

export function FailureDiagnosticsPanel({
  items,
  activeBucket,
  onSelectBucket,
  onCreateFailureDataset,
  creatingDataset,
}: {
  items: readonly ReportItemComparison[];
  activeBucket: FailureBucketId | null;
  onSelectBucket: (bucket: FailureBucketId | null) => void;
  onCreateFailureDataset?: (qaPairIds?: string[]) => void;
  creatingDataset?: boolean;
}) {
  const { t } = useTranslation();
  const buckets = useMemo(() => summarizeFailureBuckets(items), [items]);

  if (buckets.length === 0) return null;

  const totalFailing = buckets.reduce((acc, b) => acc + b.count, 0);
  const targetItems = activeBucket
    ? items.filter((item) => classifyFailureBucket(item) === activeBucket)
    : items.filter((item) => (item.afterStatus ?? "wrong") !== "correct");
  const targetQaPairIds = targetItems
    .map((item) => item.qaPairId)
    .filter((id): id is string => Boolean(id));

  return (
    <section className="oe-card">
      <div
        className="oe-card-header"
        style={{ marginBottom: 10, flexWrap: "wrap", gap: 8 }}
      >
        <div className="oe-inline-row" style={{ gap: 8 }}>
          <AlertOctagon size={15} />
          <h2 className="oe-card-title">
            {t("reports.failureDiagnosticsTitle")}
          </h2>
          <Badge tone="warning">
            {totalFailing} {t("reports.failingCasesUnit")}
          </Badge>
        </div>
        <div className="oe-inline-row" style={{ gap: 6 }}>
          {activeBucket && (
            <button
              className="oe-btn oe-btn-sm"
              onClick={() => onSelectBucket(null)}
              type="button"
            >
              <X size={12} />
              <span>{t("reports.clearBucketFilter")}</span>
            </button>
          )}
          {onCreateFailureDataset && targetItems.length > 0 && (
            <button
              className="oe-btn oe-btn-sm"
              disabled={creatingDataset}
              onClick={() =>
                onCreateFailureDataset(
                  activeBucket && targetQaPairIds.length > 0
                    ? targetQaPairIds
                    : undefined,
                )
              }
              type="button"
            >
              <Database size={12} />
              <span>
                {creatingDataset
                  ? t("common.loading")
                  : t("reports.createFailureDatasetBtn", {
                      count: targetItems.length,
                    })}
              </span>
            </button>
          )}
        </div>
      </div>

      <p className="oe-muted" style={{ fontSize: 12.5, margin: "0 0 10px" }}>
        {t("reports.failureDiagnosticsHint")}
      </p>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {buckets.map((entry) => {
          const tone = BUCKET_TONES[entry.bucket];
          const isActive = activeBucket === entry.bucket;
          const pct = Math.round(entry.share * 100);
          return (
            <button
              key={entry.bucket}
              onClick={() => onSelectBucket(isActive ? null : entry.bucket)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "6px 11px",
                borderRadius: 8,
                border: isActive
                  ? "1.5px solid var(--color-accent)"
                  : "1px solid var(--border-subtle)",
                background: isActive
                  ? "var(--surface-control-active)"
                  : "var(--surface-sidebar)",
                color: "var(--text-primary)",
                cursor: "pointer",
                fontSize: 12.5,
              }}
              type="button"
            >
              <Badge tone={tone}>{entry.count}</Badge>
              <span style={{ fontWeight: isActive ? 600 : 500 }}>
                {t(`reports.failureBucket.${entry.bucket}`)}
              </span>
              <span className="oe-mono oe-muted" style={{ fontSize: 11.5 }}>
                {pct}%
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
