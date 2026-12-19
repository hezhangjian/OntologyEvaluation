import type { Report } from "@ontology-evaluation/api/types";
import { AlertTriangle, CheckCircle2, Network } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/PageUi";
import { formatBytes, formatPct, formatSignedPct } from "@/lib/format";
import { localizeGateReason } from "@/lib/gate-reason-i18n";
import { ReportBreakdownCards } from "./ReportBreakdownCards";

export type ReportQuestionFilter =
  | "all"
  | "improved"
  | "regressed"
  | "wrong_after"
  | "correct_after"
  | "fallback"
  | "human_reviewed";

export interface ReportTransitions {
  solved: number;
  keptPass: number;
  partialGain: number;
  unresolved: number;
  regressed: number;
}

interface ReportSummarySectionProps {
  report: Report;
  total: number;
  transitions: ReportTransitions;
  activeCategory?: string | null;
  activeDifficulty?: string | null;
  onSelectCategory?: (category: string | null) => void;
  onSelectDifficulty?: (difficulty: string | null) => void;
  onSelectFilter: (filter: ReportQuestionFilter) => void;
  onInspectOntology?: () => void;
}

export function ReportSummarySection({
  report,
  total,
  transitions,
  activeCategory,
  activeDifficulty,
  onSelectCategory,
  onSelectDifficulty,
  onSelectFilter,
  onInspectOntology,
}: ReportSummarySectionProps) {
  const { t } = useTranslation();
  const s = report.summary;
  const items = report.items ?? [];
  const delta = s?.accuracyDelta ?? 0;

  return (
    <>
      {/* 3 Core Cards: Before Modeling vs After Modeling vs Modeling Uplift */}
      <div className="oe-grid-3">
        <div className="oe-stat-card">
          <span className="oe-stat-label">{t("reports.beforeCardTitle")}</span>
          <span className="oe-stat-value">{formatPct(s?.beforeAccuracy)}</span>
          <div className="oe-progress-track">
            <div
              className="oe-progress-fill"
              style={{
                width: `${Math.round((s?.beforeAccuracy ?? 0) * 100)}%`,
                background: "#64748b",
              }}
            />
          </div>
          <span className="oe-stat-sub">
            {t("reports.correctRatio", {
              correct: s?.beforeCorrectCount ?? 0,
              total,
            })}{" "}
            · {t("reports.avgScoreLabel")} {formatPct(s?.beforeAvgScore)}
            {s?.beforeCiLow != null && s?.beforeCiHigh != null && total > 0 && (
              <>
                {" "}
                · 95% CI [{formatPct(s.beforeCiLow)}–{formatPct(s.beforeCiHigh)}
                ]
              </>
            )}
          </span>
        </div>

        <div className="oe-stat-card">
          <span className="oe-stat-label">{t("reports.afterCardTitle")}</span>
          <span
            className="oe-stat-value"
            style={{ color: "var(--color-accent)" }}
          >
            {formatPct(s?.afterAccuracy)}
          </span>
          <div className="oe-progress-track">
            <div
              className="oe-progress-fill"
              style={{
                width: `${Math.round((s?.afterAccuracy ?? 0) * 100)}%`,
                background: "var(--color-accent)",
              }}
            />
          </div>
          <span className="oe-stat-sub">
            {t("reports.correctRatio", {
              correct: s?.afterCorrectCount ?? 0,
              total,
            })}{" "}
            · {t("reports.avgScoreLabel")} {formatPct(s?.afterAvgScore)}
            {s?.afterCiLow != null && s?.afterCiHigh != null && total > 0 && (
              <>
                {" "}
                · 95% CI [{formatPct(s.afterCiLow)}–{formatPct(s.afterCiHigh)}]
              </>
            )}
          </span>
        </div>

        <div className="oe-stat-card">
          <span className="oe-stat-label">{t("reports.upliftCardTitle")}</span>
          <span
            className="oe-stat-value"
            style={{
              color:
                delta > 0
                  ? "var(--color-success)"
                  : delta < 0
                    ? "var(--color-danger)"
                    : undefined,
            }}
          >
            {formatSignedPct(delta)}
          </span>
          <div className="oe-inline-row" style={{ marginTop: 6 }}>
            <Badge tone="success">
              {t("change.improved")} {s?.improvedCount ?? 0}
            </Badge>
            <Badge tone="neutral">
              {t("change.unchanged")} {s?.unchangedCount ?? 0}
            </Badge>
            <Badge tone={(s?.regressedCount ?? 0) > 0 ? "danger" : "neutral"}>
              {t("change.regressed")} {s?.regressedCount ?? 0}
            </Badge>
            {s?.mcnemarPValue != null && (
              <Badge tone={s.isStatisticallySignificant ? "info" : "neutral"}>
                McNemar p=
                {s.mcnemarPValue < 0.001
                  ? "<0.001"
                  : s.mcnemarPValue.toFixed(3)}
                {s.isStatisticallySignificant ? " *" : ""}
              </Badge>
            )}
          </div>
          {(s?.avgBeforeLatencyMs != null || s?.avgAfterLatencyMs != null) && (
            <span className="oe-stat-sub" style={{ marginTop: 4 }}>
              {t("reports.latencyShort")}:{" "}
              {s?.avgBeforeLatencyMs != null ? `${s.avgBeforeLatencyMs}ms` : "—"}{" "}
              → {s?.avgAfterLatencyMs != null ? `${s.avgAfterLatencyMs}ms` : "—"}
              {s?.p95AfterLatencyMs != null
                ? ` (P95 ${s.p95AfterLatencyMs}ms)`
                : ""}
            </span>
          )}
        </div>
      </div>

      {/* CI Quality Gate Evaluation Breakdown */}
      {report.gateResult?.configured && (
        <section
          className="oe-card"
          style={{
            borderColor: report.gateResult.passed
              ? "var(--color-success)"
              : "var(--color-danger)",
          }}
        >
          <div
            className="oe-inline-row"
            style={{
              justifyContent: "space-between",
              flexWrap: "wrap",
              gap: 8,
            }}
          >
            <div className="oe-inline-row" style={{ gap: 8 }}>
              {report.gateResult.passed ? (
                <CheckCircle2 aria-hidden="true" color="#16a34a" size={16} />
              ) : (
                <AlertTriangle aria-hidden="true" color="#dc2626" size={16} />
              )}
              <strong style={{ fontSize: 13.5 }}>
                {t("reports.qualityGateEvaluation")}
              </strong>
              <Badge tone={report.gateResult.passed ? "success" : "danger"}>
                {report.gateResult.passed
                  ? t("evaluations.gatePass")
                  : t("evaluations.gateFail")}
              </Badge>
            </div>
            <div className="oe-inline-row" style={{ gap: 6, flexWrap: "wrap" }}>
              {report.qualityGate?.minAfterAccuracy != null && (
                <Badge>
                  {t("reports.afterLabel")} ≥{" "}
                  {formatPct(report.qualityGate.minAfterAccuracy)}
                </Badge>
              )}
              {report.qualityGate?.minUplift != null && (
                <Badge>
                  {t("evaluations.upliftCol")} ≥{" "}
                  {formatSignedPct(report.qualityGate.minUplift)}
                </Badge>
              )}
              {report.qualityGate?.maxRegressions != null && (
                <Badge>
                  {t("change.regressed")} ≤ {report.qualityGate.maxRegressions}
                </Badge>
              )}
              {report.qualityGate?.minOntologyQualityScore != null && (
                <Badge>
                  {t("reports.metricOntologyQuality")} ≥{" "}
                  {report.qualityGate.minOntologyQualityScore}/100
                </Badge>
              )}
            </div>
          </div>
          {!report.gateResult.passed &&
            (report.gateResult.reasons?.length ?? 0) > 0 && (
              <ul
                style={{
                  margin: "8px 0 0",
                  paddingLeft: 20,
                  listStyle: "disc",
                  fontSize: 12.5,
                  color: "var(--color-danger)",
                  lineHeight: 1.55,
                }}
              >
                {report.gateResult.reasons!.map((reason, idx) => (
                  <li key={idx}>{localizeGateReason(reason, t)}</li>
                ))}
              </ul>
            )}
        </section>
      )}

      {/* Outcome Transition Distribution Strip */}
      {items.length > 0 && (
        <section className="oe-card">
          <h2 className="oe-card-title">{t("reports.transitionTitle")}</h2>
          <div className="rpt-transition-track">
            {transitions.solved > 0 && (
              <div
                className="rpt-transition-seg"
                onClick={() => onSelectFilter("improved")}
                style={{
                  width: `${(transitions.solved / items.length) * 100}%`,
                  background: "#16a34a",
                  cursor: "pointer",
                }}
                title={`${t("reports.transSolved")}: ${transitions.solved}`}
              />
            )}
            {transitions.keptPass > 0 && (
              <div
                className="rpt-transition-seg"
                onClick={() => onSelectFilter("correct_after")}
                style={{
                  width: `${(transitions.keptPass / items.length) * 100}%`,
                  background: "#2563eb",
                  cursor: "pointer",
                }}
                title={`${t("reports.transKeptPass")}: ${transitions.keptPass}`}
              />
            )}
            {transitions.partialGain > 0 && (
              <div
                className="rpt-transition-seg"
                onClick={() => onSelectFilter("improved")}
                style={{
                  width: `${(transitions.partialGain / items.length) * 100}%`,
                  background: "#d97706",
                  cursor: "pointer",
                }}
                title={`${t("reports.transPartialGain")}: ${transitions.partialGain}`}
              />
            )}
            {transitions.unresolved > 0 && (
              <div
                className="rpt-transition-seg"
                onClick={() => onSelectFilter("wrong_after")}
                style={{
                  width: `${(transitions.unresolved / items.length) * 100}%`,
                  background: "#94a3b8",
                  cursor: "pointer",
                }}
                title={`${t("reports.transUnresolved")}: ${transitions.unresolved}`}
              />
            )}
            {transitions.regressed > 0 && (
              <div
                className="rpt-transition-seg"
                onClick={() => onSelectFilter("regressed")}
                style={{
                  width: `${(transitions.regressed / items.length) * 100}%`,
                  background: "#dc2626",
                  cursor: "pointer",
                }}
                title={`${t("reports.transRegressed")}: ${transitions.regressed}`}
              />
            )}
          </div>

          <div className="rpt-transition-legend">
            <span className="rpt-legend-item">
              <span
                className="rpt-legend-dot"
                style={{ background: "#16a34a" }}
              />
              <span>
                {t("reports.transSolved")}:{" "}
                <strong>{transitions.solved}</strong>
              </span>
            </span>
            <span className="rpt-legend-item">
              <span
                className="rpt-legend-dot"
                style={{ background: "#2563eb" }}
              />
              <span>
                {t("reports.transKeptPass")}:{" "}
                <strong>{transitions.keptPass}</strong>
              </span>
            </span>
            {transitions.partialGain > 0 && (
              <span className="rpt-legend-item">
                <span
                  className="rpt-legend-dot"
                  style={{ background: "#d97706" }}
                />
                <span>
                  {t("reports.transPartialGain")}:{" "}
                  <strong>{transitions.partialGain}</strong>
                </span>
              </span>
            )}
            <span className="rpt-legend-item">
              <span
                className="rpt-legend-dot"
                style={{ background: "#94a3b8" }}
              />
              <span>
                {t("reports.transUnresolved")}:{" "}
                <strong>{transitions.unresolved}</strong>
              </span>
            </span>
            {transitions.regressed > 0 && (
              <span className="rpt-legend-item">
                <span
                  className="rpt-legend-dot"
                  style={{ background: "#dc2626" }}
                />
                <span>
                  {t("reports.transRegressed")}:{" "}
                  <strong>{transitions.regressed}</strong>
                </span>
              </span>
            )}
          </div>
        </section>
      )}

      {/* Category & Difficulty Breakdown */}
      <ReportBreakdownCards
        activeCategory={activeCategory}
        activeDifficulty={activeDifficulty}
        onSelectCategory={onSelectCategory}
        onSelectDifficulty={onSelectDifficulty}
        onSelectFilter={onSelectFilter}
        report={report}
      />

      {/* Input Source Documents, Tags, Notes & Optional Modeling Summary */}
      {((report.sourceDocuments ?? []).length > 0 ||
        report.modelingSummary ||
        (report.tags ?? []).length > 0 ||
        report.notes) && (
        <section className="oe-card">
          {(report.tags ?? []).length > 0 && (
            <div style={{ marginBottom: 10 }}>
              <span className="oe-label" style={{ marginRight: 8 }}>
                {t("datasets.tagsLabel")}:
              </span>
              <span
                className="oe-inline-row"
                style={{ display: "inline-flex" }}
              >
                {(report.tags ?? []).map((tag) => (
                  <Badge key={tag} tone="info">
                    {tag}
                  </Badge>
                ))}
              </span>
            </div>
          )}
          {report.notes && (
            <div style={{ marginBottom: 10 }}>
              <span className="oe-label" style={{ marginRight: 8 }}>
                {t("reports.notesLabel")}:
              </span>
              <span style={{ fontSize: 13, whiteSpace: "pre-wrap" }}>
                {report.notes}
              </span>
            </div>
          )}
          {(report.sourceDocuments ?? []).length > 0 && (
            <div style={{ marginBottom: report.modelingSummary ? 10 : 0 }}>
              <span className="oe-label" style={{ marginRight: 8 }}>
                {t("reports.sourceFilesLabel")}:
              </span>
              <span
                className="oe-inline-row"
                style={{ display: "inline-flex" }}
              >
                {(report.sourceDocuments ?? []).map((doc, idx) => (
                  <Badge key={doc.id ?? `${doc.fileName}-${idx}`}>
                    {doc.fileName}
                    {doc.sizeBytes ? ` (${formatBytes(doc.sizeBytes)})` : ""}
                  </Badge>
                ))}
              </span>
            </div>
          )}
          {report.modelingSummary && (
            <div>
              <span className="oe-label" style={{ marginRight: 8 }}>
                {t("reports.modelingSummaryLabel")}:
              </span>
              <span className="oe-muted" style={{ fontSize: 13 }}>
                {report.modelingSummary}
              </span>
            </div>
          )}
        </section>
      )}

      {report.ontologyQuality && (
        <section className="oe-card">
          <div className="oe-card-header" style={{ flexWrap: "wrap", gap: 8 }}>
            <div className="oe-inline-row" style={{ gap: 8 }}>
              <h2 className="oe-card-title">
                {t("reports.ontologyQualityTitle")}
              </h2>
              <Badge
                tone={
                  (report.ontologyQuality.qualityScore ?? 0) >= 80
                    ? "success"
                    : (report.ontologyQuality.qualityScore ?? 0) >= 50
                      ? "warning"
                      : "danger"
                }
              >
                {report.ontologyQuality.qualityScore ?? 0}/100
              </Badge>
              {report.ontologyFileName && (
                <span className="oe-muted oe-mono" style={{ fontSize: 12 }}>
                  {report.ontologyFileName}
                </span>
              )}
            </div>
            {onInspectOntology && (
              <div className="oe-inline-row" style={{ gap: 6 }}>
                <button
                  className="oe-btn oe-btn-sm"
                  onClick={onInspectOntology}
                  type="button"
                >
                  <Network aria-hidden="true" size={12} />
                  <span>{t("ontology.inspectGraph")}</span>
                </button>
              </div>
            )}
          </div>

          <div className="oe-grid-4">
            <div className="oe-stat-card">
              <span className="oe-stat-label">{t("ontology.classes")}</span>
              <span className="oe-stat-value">
                {report.ontologyQuality.classCount ?? 0}
              </span>
            </div>
            <div className="oe-stat-card">
              <span className="oe-stat-label">{t("ontology.relations")}</span>
              <span className="oe-stat-value">
                {report.ontologyQuality.relationCount ?? 0}
              </span>
            </div>
            <div className="oe-stat-card">
              <span className="oe-stat-label">{t("ontology.docCoverage")}</span>
              <span className="oe-stat-value">
                {Math.round(
                  (report.ontologyQuality.documentationCoverage ?? 0) * 100,
                )}
                %
              </span>
            </div>
            <div className="oe-stat-card">
              <span className="oe-stat-label">{t("ontology.orphans")}</span>
              <span
                className="oe-stat-value"
                style={{
                  color:
                    (report.ontologyQuality.orphanClassCount ?? 0) > 0
                      ? "var(--color-warning)"
                      : "var(--color-success)",
                }}
              >
                {report.ontologyQuality.orphanClassCount ?? 0}
              </span>
            </div>
          </div>
        </section>
      )}
    </>
  );
}
