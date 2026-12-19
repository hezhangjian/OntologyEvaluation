import type { ReportComparison } from "@ontology-evaluation/api/types";
import { Award } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Badge } from "@/components/ui/PageUi";
import { formatPct, formatSignedPct } from "@/lib/format";

type ComparisonColumn = NonNullable<ReportComparison["reports"]>[number];

interface ReportCompareKpiTableProps {
  cols: readonly ComparisonColumn[];
}

export function ReportCompareKpiTable({ cols }: ReportCompareKpiTableProps) {
  const { t } = useTranslation();

  const hasLatency = cols.some(
    (c) =>
      c.summary?.avgAfterLatencyMs != null ||
      c.summary?.p95AfterLatencyMs != null,
  );
  const avgValues = cols
    .map((c) => c.summary?.avgAfterLatencyMs)
    .filter((v): v is number => typeof v === "number");
  const fastestAvg = avgValues.length > 1 ? Math.min(...avgValues) : null;

  const hasOntologyQuality = cols.some(
    (c) => typeof c.ontologyQualityScore === "number",
  );
  const ontScores = cols
    .map((c) => c.ontologyQualityScore)
    .filter((v): v is number => typeof v === "number");
  const bestOntScore = ontScores.length > 1 ? Math.max(...ontScores) : null;

  return (
    <div className="oe-table-wrap">
      <table className="oe-table rpt-compare-table">
        <thead>
          <tr>
            <th>{t("reports.metricCol")}</th>
            {cols.map((col) => (
              <th key={col.reportId}>
                <div className="oe-inline-row" style={{ gap: 6 }}>
                  <Link
                    className="oe-link-text"
                    style={{ fontSize: 13 }}
                    to={`/reports/${col.reportId}`}
                  >
                    {col.name}
                  </Link>
                  {col.isBaseline && (
                    <Badge tone="info">{t("reports.baselineBadge")}</Badge>
                  )}
                  {col.isBestAfterAccuracy && (
                    <Badge tone="success">
                      <Award size={11} />
                      <span>{t("reports.bestBadge")}</span>
                    </Badge>
                  )}
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="oe-muted">{t("reports.metricPlatform")}</td>
            {cols.map((col) => {
              const src = col.sourceType ?? "evaluation";
              return (
                <td key={col.reportId}>
                  <div style={{ fontWeight: 500 }}>{col.platformName}</div>
                  <div className="oe-muted" style={{ fontSize: 11.5 }}>
                    {t(`reportSources.${src}`)}
                  </div>
                </td>
              );
            })}
          </tr>

          <tr>
            <td className="oe-muted">{t("reports.metricDataset")}</td>
            {cols.map((col) => (
              <td key={col.reportId}>
                {col.datasetName} (
                {t("evaluations.casesUnit", {
                  count: col.summary?.totalQuestions ?? 0,
                })}
                )
              </td>
            ))}
          </tr>

          <tr>
            <td className="oe-muted">{t("reports.metricJudge")}</td>
            {cols.map((col) => (
              <td key={col.reportId}>
                <Badge
                  tone={
                    col.summary?.judgeMode === "llm" ? "success" : "neutral"
                  }
                >
                  {col.summary?.judgeMode === "llm"
                    ? t("reports.judgeModeLlm")
                    : t("reports.judgeModeText")}
                </Badge>
              </td>
            ))}
          </tr>

          <tr>
            <td style={{ fontWeight: 600 }}>{t("reports.metricAfterAcc")}</td>
            {cols.map((col) => {
              const vs = col.afterAccuracyVsBaseline ?? 0;
              const ciLow = col.summary?.afterCiLow;
              const ciHigh = col.summary?.afterCiHigh;
              return (
                <td className="oe-mono" key={col.reportId}>
                  <div
                    className="oe-inline-row"
                    style={{ flexWrap: "wrap", gap: 6 }}
                  >
                    <strong
                      style={{ fontSize: 16, color: "var(--color-accent)" }}
                    >
                      {formatPct(col.summary?.afterAccuracy)}
                    </strong>
                    {!col.isBaseline && (
                      <>
                        <Badge
                          tone={
                            vs > 0 ? "success" : vs < 0 ? "danger" : "neutral"
                          }
                        >
                          vs {t("reports.baselineBadge")} {formatSignedPct(vs)}
                        </Badge>
                        {col.mcnemarPValueVsBaseline != null && (
                          <Badge
                            tone={
                              col.isSignificantVsBaseline ? "info" : "neutral"
                            }
                          >
                            McNemar p=
                            {col.mcnemarPValueVsBaseline < 0.001
                              ? "<0.001"
                              : col.mcnemarPValueVsBaseline.toFixed(3)}
                          </Badge>
                        )}
                      </>
                    )}
                  </div>
                  {ciLow != null && ciHigh != null && (
                    <div
                      className="oe-muted"
                      style={{ fontSize: 11, marginTop: 3 }}
                    >
                      95% CI [{formatPct(ciLow)}–{formatPct(ciHigh)}]
                    </div>
                  )}
                </td>
              );
            })}
          </tr>

          <tr>
            <td className="oe-muted">{t("reports.metricBeforeAcc")}</td>
            {cols.map((col) => {
              const ciLow = col.summary?.beforeCiLow;
              const ciHigh = col.summary?.beforeCiHigh;
              return (
                <td className="oe-mono" key={col.reportId}>
                  <div>{formatPct(col.summary?.beforeAccuracy)}</div>
                  {ciLow != null && ciHigh != null && (
                    <div
                      className="oe-muted"
                      style={{ fontSize: 11, marginTop: 2 }}
                    >
                      95% CI [{formatPct(ciLow)}–{formatPct(ciHigh)}]
                    </div>
                  )}
                </td>
              );
            })}
          </tr>

          <tr>
            <td className="oe-muted">{t("reports.metricUplift")}</td>
            {cols.map((col) => {
              const d = col.summary?.accuracyDelta ?? 0;
              return (
                <td className="oe-mono" key={col.reportId}>
                  <Badge
                    tone={d > 0 ? "success" : d < 0 ? "danger" : "neutral"}
                  >
                    {formatSignedPct(d)}
                  </Badge>
                </td>
              );
            })}
          </tr>

          <tr>
            <td className="oe-muted">{t("reports.metricAfterScore")}</td>
            {cols.map((col) => (
              <td className="oe-mono" key={col.reportId}>
                {formatPct(col.summary?.afterAvgScore)}
              </td>
            ))}
          </tr>

          <tr>
            <td className="oe-muted">{t("reports.metricPassBreakdown")}</td>
            {cols.map((col) => (
              <td className="oe-mono" key={col.reportId}>
                {col.summary?.afterCorrectCount ?? 0} /{" "}
                {col.summary?.afterPartialCount ?? 0} /{" "}
                {col.summary?.afterWrongCount ?? 0}
              </td>
            ))}
          </tr>

          <tr>
            <td className="oe-muted">{t("reports.metricChangeBreakdown")}</td>
            {cols.map((col) => (
              <td className="oe-mono" key={col.reportId}>
                ↑{col.summary?.improvedCount ?? 0} · =
                {col.summary?.unchangedCount ?? 0} · ↓
                {col.summary?.regressedCount ?? 0}
              </td>
            ))}
          </tr>

          {hasLatency && (
            <tr>
              <td className="oe-muted">{t("reports.metricLatency")}</td>
              {cols.map((col) => {
                const avg = col.summary?.avgAfterLatencyMs;
                const p95 = col.summary?.p95AfterLatencyMs;
                const isFastest =
                  fastestAvg !== null &&
                  typeof avg === "number" &&
                  avg === fastestAvg;
                return (
                  <td className="oe-mono" key={col.reportId}>
                    {avg != null || p95 != null ? (
                      <div className="oe-inline-row" style={{ gap: 6 }}>
                        <span>
                          {avg != null ? `${Math.round(avg)}ms` : "—"}
                          {p95 != null ? ` / P95 ${Math.round(p95)}ms` : ""}
                        </span>
                        {isFastest && (
                          <Badge tone="success">
                            {t("reports.fastestBadge")}
                          </Badge>
                        )}
                      </div>
                    ) : (
                      <span className="oe-muted">—</span>
                    )}
                  </td>
                );
              })}
            </tr>
          )}

          {hasOntologyQuality && (
            <tr>
              <td className="oe-muted">{t("reports.metricOntologyQuality")}</td>
              {cols.map((col) => {
                const qScore = col.ontologyQualityScore;
                const isBestOnt =
                  bestOntScore !== null &&
                  typeof qScore === "number" &&
                  qScore === bestOntScore;
                return (
                  <td className="oe-mono" key={col.reportId}>
                    {typeof qScore === "number" ? (
                      <div
                        className="oe-inline-row"
                        style={{ gap: 6, flexWrap: "wrap" }}
                      >
                        <strong>{qScore}/100</strong>
                        <span className="oe-muted" style={{ fontSize: 11.5 }}>
                          {col.ontologyClassCount ?? 0}c ·{" "}
                          {col.ontologyRelationCount ?? 0}r
                        </span>
                        {isBestOnt && (
                          <Badge tone="success">
                            {t("reports.bestOntologyBadge")}
                          </Badge>
                        )}
                      </div>
                    ) : (
                      <span className="oe-muted">—</span>
                    )}
                  </td>
                );
              })}
            </tr>
          )}

          <tr>
            <td style={{ fontWeight: 600 }}>
              {t("reports.metricVsBaselineHead")}
            </td>
            {cols.map((col) => (
              <td key={col.reportId}>
                {col.isBaseline ? (
                  <Badge tone="info">{t("reports.baselineBadge")}</Badge>
                ) : (
                  <div className="oe-inline-row" style={{ gap: 5 }}>
                    <Badge tone="success">
                      {t("reports.vsBetter", {
                        count: col.betterThanBaselineCount ?? 0,
                      })}
                    </Badge>
                    <Badge tone="neutral">
                      {t("reports.vsSame", {
                        count: col.sameAsBaselineCount ?? 0,
                      })}
                    </Badge>
                    <Badge
                      tone={
                        (col.worseThanBaselineCount ?? 0) > 0
                          ? "danger"
                          : "neutral"
                      }
                    >
                      {t("reports.vsWorse", {
                        count: col.worseThanBaselineCount ?? 0,
                      })}
                    </Badge>
                  </div>
                )}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}
