import type { Report } from "@ontology-evaluation/api/types";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/PageUi";
import { computeJudgeAuditMetrics } from "@/lib/audit-metrics";
import { localizeDimensionLabel } from "@/lib/category-i18n";
import { difficultyI18nKey } from "@/lib/connector-badge";
import { formatPct, formatSignedPct } from "@/lib/format";
import type { ReportQuestionFilter } from "./ReportSummarySection";

interface ReportBreakdownCardsProps {
  report: Report;
  activeCategory?: string | null;
  activeDifficulty?: string | null;
  onSelectCategory?: (category: string | null) => void;
  onSelectDifficulty?: (difficulty: string | null) => void;
  onSelectFilter: (filter: ReportQuestionFilter) => void;
}

export function ReportBreakdownCards({
  report,
  activeCategory,
  activeDifficulty,
  onSelectCategory,
  onSelectDifficulty,
  onSelectFilter,
}: ReportBreakdownCardsProps) {
  const { t, i18n } = useTranslation();
  const s = report.summary;
  const audit = computeJudgeAuditMetrics(report.items ?? []);

  const timedItems = (report.items ?? []).filter(
    (i) => typeof i.afterLatencyMs === "number" && i.afterLatencyMs >= 0,
  );
  const slowest = [...timedItems]
    .sort((a, b) => (b.afterLatencyMs ?? 0) - (a.afterLatencyMs ?? 0))
    .slice(0, 3);
  const maxMs = Math.max(1, slowest[0]?.afterLatencyMs ?? 1);
  const showLatency =
    timedItems.length > 0 ||
    s?.avgAfterLatencyMs != null ||
    s?.p95AfterLatencyMs != null;

  const showAudit =
    audit.humanReviewedCount > 0 ||
    audit.fallbackCount > 0 ||
    Boolean(audit.primaryJudgeModel);

  return (
    <>
      {((s?.categoryBreakdown?.length ?? 0) > 0 ||
        (s?.difficultyBreakdown?.length ?? 0) > 0) && (
        <div
          className="oe-grid-3"
          style={{
            gridTemplateColumns:
              (s?.categoryBreakdown?.length ?? 0) > 0 &&
              (s?.difficultyBreakdown?.length ?? 0) > 0
                ? "repeat(auto-fit, minmax(340px, 1fr))"
                : "1fr",
          }}
        >
          {(s?.categoryBreakdown?.length ?? 0) > 0 && (
            <section className="oe-card">
              <h2 className="oe-card-title" style={{ marginBottom: 12 }}>
                {t("reports.categoryBreakdownTitle")}
              </h2>
              <div className="oe-form-grid" style={{ gap: 8 }}>
                {(s?.categoryBreakdown ?? []).map((dim) => {
                  const label = dim.label ?? "";
                  const isActive = activeCategory === label;
                  return (
                    <button
                      aria-pressed={isActive}
                      key={label}
                      onClick={() =>
                        onSelectCategory?.(isActive ? null : label)
                      }
                      style={{
                        display: "block",
                        width: "100%",
                        textAlign: "left",
                        padding: "6px 8px",
                        borderRadius: 8,
                        border: isActive
                          ? "1px solid var(--color-accent)"
                          : "1px solid transparent",
                        background: isActive
                          ? "var(--color-accent-soft)"
                          : "transparent",
                        cursor: onSelectCategory ? "pointer" : "default",
                        color: "inherit",
                      }}
                      title={t("reports.clickToFilterHint")}
                      type="button"
                    >
                      <div
                        className="oe-inline-row"
                        style={{
                          justifyContent: "space-between",
                          fontSize: 12.5,
                          marginBottom: 4,
                        }}
                      >
                        <span>
                          <strong>
                            {localizeDimensionLabel(label, i18n.language)}
                          </strong>{" "}
                          <span className="oe-muted">({dim.total})</span>
                        </span>
                        <span className="oe-mono">
                          {formatPct(dim.beforeAccuracy)} →{" "}
                          <strong style={{ color: "var(--color-accent)" }}>
                            {formatPct(dim.afterAccuracy)}
                          </strong>{" "}
                          <span
                            style={{
                              color:
                                (dim.accuracyDelta ?? 0) > 0
                                  ? "var(--color-success)"
                                  : (dim.accuracyDelta ?? 0) < 0
                                    ? "var(--color-danger)"
                                    : "var(--text-muted)",
                            }}
                          >
                            ({formatSignedPct(dim.accuracyDelta)})
                          </span>
                        </span>
                      </div>
                      <div className="oe-progress-track">
                        <div
                          className="oe-progress-fill"
                          style={{
                            width: `${Math.round((dim.afterAccuracy ?? 0) * 100)}%`,
                            background: "var(--color-accent)",
                          }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {(s?.difficultyBreakdown?.length ?? 0) > 0 && (
            <section className="oe-card">
              <h2 className="oe-card-title" style={{ marginBottom: 12 }}>
                {t("reports.difficultyBreakdownTitle")}
              </h2>
              <div className="oe-form-grid" style={{ gap: 8 }}>
                {(s?.difficultyBreakdown ?? []).map((dim) => {
                  const label = dim.label ?? "";
                  const isActive = activeDifficulty === label;
                  return (
                    <button
                      aria-pressed={isActive}
                      key={label}
                      onClick={() =>
                        onSelectDifficulty?.(isActive ? null : label)
                      }
                      style={{
                        display: "block",
                        width: "100%",
                        textAlign: "left",
                        padding: "6px 8px",
                        borderRadius: 8,
                        border: isActive
                          ? "1px solid var(--color-accent)"
                          : "1px solid transparent",
                        background: isActive
                          ? "var(--color-accent-soft)"
                          : "transparent",
                        cursor: onSelectDifficulty ? "pointer" : "default",
                        color: "inherit",
                      }}
                      title={t("reports.clickToFilterHint")}
                      type="button"
                    >
                      <div
                        className="oe-inline-row"
                        style={{
                          justifyContent: "space-between",
                          fontSize: 12.5,
                          marginBottom: 4,
                        }}
                      >
                        <span>
                          <strong>{t(difficultyI18nKey(label))}</strong>{" "}
                          <span className="oe-muted">({dim.total})</span>
                        </span>
                        <span className="oe-mono">
                          {formatPct(dim.beforeAccuracy)} →{" "}
                          <strong style={{ color: "var(--color-accent)" }}>
                            {formatPct(dim.afterAccuracy)}
                          </strong>{" "}
                          <span
                            style={{
                              color:
                                (dim.accuracyDelta ?? 0) > 0
                                  ? "var(--color-success)"
                                  : (dim.accuracyDelta ?? 0) < 0
                                    ? "var(--color-danger)"
                                    : "var(--text-muted)",
                            }}
                          >
                            ({formatSignedPct(dim.accuracyDelta)})
                          </span>
                        </span>
                      </div>
                      <div className="oe-progress-track">
                        <div
                          className="oe-progress-fill"
                          style={{
                            width: `${Math.round((dim.afterAccuracy ?? 0) * 100)}%`,
                            background:
                              label === "hard"
                                ? "var(--color-danger-bar)"
                                : label === "medium"
                                  ? "var(--color-warning-bar)"
                                  : "var(--color-success-bar)",
                          }}
                        />
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {showAudit && (
        <section className="oe-card">
          <div
            className="oe-inline-row"
            style={{
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 10,
            }}
          >
            <div
              className="oe-inline-row"
              style={{ gap: 8, flexWrap: "wrap" }}
            >
              <span className="oe-label" style={{ fontSize: 13 }}>
                {t("reports.auditQualityTitle")}
              </span>
              {audit.primaryJudgeModel && (
                <Badge tone="info">
                  {t("reports.judgeModelLabel")}: {audit.primaryJudgeModel}
                </Badge>
              )}
              <Badge tone={audit.auditHealthTone}>
                {t("reports.humanReviewedCount")}: {audit.humanReviewedCount}/
                {audit.total} ({formatPct(audit.humanReviewRate)})
              </Badge>
              {audit.annotatedCount > 0 && (
                <Badge tone="neutral">
                  {t("reports.annotatedCount")}: {audit.annotatedCount}
                </Badge>
              )}
              {audit.fallbackCount > 0 && (
                <Badge tone="warning">
                  {t("reports.fallbackCount")}: {audit.fallbackCount} (
                  {formatPct(audit.fallbackRate)})
                </Badge>
              )}
            </div>
            <div className="oe-inline-row" style={{ gap: 10 }}>
              {audit.humanReviewedCount > 0 && (
                <button
                  className="oe-link-text"
                  onClick={() => onSelectFilter("human_reviewed")}
                  type="button"
                >
                  {t("reports.filterHumanReviewed")} →
                </button>
              )}
              {audit.fallbackCount > 0 && (
                <button
                  className="oe-link-text"
                  onClick={() => onSelectFilter("fallback")}
                  type="button"
                >
                  {t("reports.filterFallback")} →
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {showLatency && (
        <section className="oe-card">
          <div
            className="oe-card-header"
            style={{ marginBottom: 10, flexWrap: "wrap", gap: 8 }}
          >
            <h2 className="oe-card-title">
              {t("reports.latencyTelemetryTitle")}
            </h2>
            <div className="oe-inline-row" style={{ gap: 6 }}>
              {s?.avgBeforeLatencyMs != null && (
                <Badge tone="neutral">
                  {t("reports.beforeLabel")} Avg:{" "}
                  {Math.round(s.avgBeforeLatencyMs)}ms
                </Badge>
              )}
              {s?.avgAfterLatencyMs != null && (
                <Badge tone="info">
                  {t("reports.afterLabel")} Avg:{" "}
                  {Math.round(s.avgAfterLatencyMs)}ms
                </Badge>
              )}
              {s?.p95AfterLatencyMs != null && (
                <Badge tone="warning">
                  P95: {Math.round(s.p95AfterLatencyMs)}ms
                </Badge>
              )}
            </div>
          </div>
          {slowest.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div className="oe-muted" style={{ fontSize: 12 }}>
                {t("reports.slowestCasesLabel")}
              </div>
              {slowest.map((item, idx) => {
                const ms = Math.round(item.afterLatencyMs ?? 0);
                const pct = Math.max(4, Math.round((ms / maxMs) * 100));
                return (
                  <div key={item.qaPairId ?? `slow-${idx}`}>
                    <div
                      className="oe-inline-row"
                      style={{
                        justifyContent: "space-between",
                        fontSize: 12.5,
                        flexWrap: "nowrap",
                      }}
                    >
                      <span
                        style={{
                          minWidth: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                        title={item.question}
                      >
                        #{item.index ?? idx + 1} {item.question}
                      </span>
                      <span
                        className="oe-mono"
                        style={{ flexShrink: 0, fontWeight: 600 }}
                      >
                        {ms}ms
                      </span>
                    </div>
                    <div className="oe-progress-track">
                      <div
                        className="oe-progress-fill"
                        style={{
                          width: `${pct}%`,
                          background: "var(--color-accent)",
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </>
  );
}
