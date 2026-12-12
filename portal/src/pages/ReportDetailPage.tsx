import { useEffect, useMemo, useState } from "react";
import { getReport, regradeReport } from "@ontology-evaluation/api/client";
import type { Report } from "@ontology-evaluation/api/types";
import { ChevronDown, ChevronRight, Download, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import {
  Badge,
  changeBadgeTone,
  ErrorAlert,
  matchBadgeTone,
} from "@/components/ui/PageUi";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import {
  downloadTextFile,
  escapeCsvCell,
  extractApiError,
  formatBytes,
  formatDateTime,
  formatPct,
  formatSignedPct,
} from "@/lib/format";

type RowFilter = "all" | "improved" | "regressed" | "wrong_after";

export function ReportDetailPage() {
  const { reportId = "" } = useParams();
  const { t } = useTranslation();

  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<RowFilter>("all");
  const [regrading, setRegrading] = useState(false);
  const [expandedReasons, setExpandedReasons] = useState<Record<string, boolean>>(
    {},
  );

  useBreadcrumbs([
    { label: t("nav.reports"), href: "/reports" },
    { label: report?.name || reportId },
  ]);

  useEffect(() => {
    if (!reportId) return;
    let active = true;
    setLoading(true);
    void getReport(reportId)
      .then(data => {
        if (active) setReport(data);
      })
      .catch(err => {
        if (active) setError(extractApiError(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [reportId]);

  const items = useMemo(() => report?.items ?? [], [report]);
  const filteredItems = useMemo(() => {
    if (filter === "improved") {
      return items.filter(i => i.change === "improved");
    }
    if (filter === "regressed") {
      return items.filter(i => i.change === "regressed");
    }
    if (filter === "wrong_after") {
      return items.filter(i => i.afterStatus !== "correct");
    }
    return items;
  }, [filter, items]);

  const handleExportMarkdown = () => {
    if (!report) return;
    const s = report.summary;
    const lines: string[] = [
      `# ${report.name} — 建模前 vs 建模后评测报告`,
      "",
      `- **被测平台**: ${report.platformName} (${report.integrationMode})`,
      `- **数据集**: ${report.datasetName}`,
      `- **源文件**: ${(report.sourceFiles ?? []).map(f => f.filename).join(", ") || "—"}`,
      `- **更新时间**: ${formatDateTime(report.updatedAt)}`,
      "",
      "## 核心对比结果",
      "",
      "| 阶段 | 准确率 | 答对题数 | 部分匹配 | 错误题数 | 平均得分 |",
      "| --- | --- | --- | --- | --- | --- |",
      `| 建模前 (Before Modeling) | ${formatPct(s?.beforeAccuracy)} | ${s?.beforeCorrectCount ?? 0}/${s?.totalQuestions ?? 0} | ${s?.beforePartialCount ?? 0} | ${s?.beforeWrongCount ?? 0} | ${formatPct(s?.beforeAvgScore)} |`,
      `| 建模后 (After Modeling) | ${formatPct(s?.afterAccuracy)} | ${s?.afterCorrectCount ?? 0}/${s?.totalQuestions ?? 0} | ${s?.afterPartialCount ?? 0} | ${s?.afterWrongCount ?? 0} | ${formatPct(s?.afterAvgScore)} |`,
      `| **建模增益 (Δ)** | **${formatSignedPct(s?.accuracyDelta)}** | ↑提升 ${s?.improvedCount ?? 0} | =持平 ${s?.unchangedCount ?? 0} | ↓退化 ${s?.regressedCount ?? 0} | **${formatSignedPct(s?.scoreDelta)}** |`,
      "",
      "## 逐题「建模前 vs 建模后」对照",
      "",
      "| # | 问题 | 标准答案 | 建模前回答 | 建模前判定 | 建模后回答 | 建模后判定 | 变化 |",
      "| --- | --- | --- | --- | --- | --- | --- | --- |",
      ...items.map(item =>
        [
          item.index,
          (item.question ?? "").replace(/\|/g, "\\|"),
          (item.expectedAnswer ?? "").replace(/\|/g, "\\|"),
          (item.beforeAnswer || "—").replace(/\|/g, "\\|"),
          item.beforeStatus,
          (item.afterAnswer || "—").replace(/\|/g, "\\|"),
          item.afterStatus,
          item.change,
        ].join(" | "),
      ).map(row => `| ${row} |`),
    ];
    downloadTextFile(
      `${report.name || "report"}-before-after.md`,
      lines.join("\n"),
      "text/markdown;charset=utf-8",
    );
  };

  const handleExportCsv = () => {
    if (!report) return;
    const header =
      "index,question,expectedAnswer,beforeAnswer,beforeStatus,afterAnswer,afterStatus,change";
    const rows = items.map(item =>
      [
        String(item.index ?? ""),
        escapeCsvCell(item.question ?? ""),
        escapeCsvCell(item.expectedAnswer ?? ""),
        escapeCsvCell(item.beforeAnswer ?? ""),
        item.beforeStatus ?? "",
        escapeCsvCell(item.afterAnswer ?? ""),
        item.afterStatus ?? "",
        item.change ?? "",
      ].join(","),
    );
    downloadTextFile(
      `${report.name || "report"}-before-after.csv`,
      [header, ...rows].join("\n"),
      "text/csv;charset=utf-8",
    );
  };

  const handleExportJson = () => {
    if (!report) return;
    downloadTextFile(
      `${report.name || "report"}-before-after.json`,
      JSON.stringify(report, null, 2),
      "application/json;charset=utf-8",
    );
  };

  const handleRegrade = async () => {
    if (!reportId || regrading) return;
    setRegrading(true);
    setError(null);
    try {
      const updated = await regradeReport(reportId);
      setReport(updated);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setRegrading(false);
    }
  };

  const toggleReason = (key: string) => {
    setExpandedReasons(prev => ({ ...prev, [key]: !prev[key] }));
  };

  if (loading) {
    return (
      <div className="oe-page">
        <div className="oe-muted">{t("common.loading")}</div>
      </div>
    );
  }

  if (!report) {
    return (
      <div className="oe-page">
        <ErrorAlert message={error ?? "Report not found"} />
      </div>
    );
  }

  const s = report.summary;
  const total = s?.totalQuestions ?? 0;
  const delta = s?.accuracyDelta ?? 0;
  const wrongAfterCount = items.filter(i => i.afterStatus !== "correct").length;

  return (
    <div className="oe-page">
      <div className="oe-page-header">
        <div>
          <div className="oe-inline-row" style={{ marginBottom: 6 }}>
            <h1 className="oe-page-title">{report.name}</h1>
            <Badge tone="info">
              {t(`modes.${report.integrationMode ?? "http_sync"}`)}
            </Badge>
            <Badge tone={s?.judgeMode === "llm" ? "success" : "neutral"}>
              {s?.judgeMode === "llm"
                ? t("reports.judgeModeLlm")
                : t("reports.judgeModeText")}
            </Badge>
          </div>
          <p className="oe-page-subtitle">
            {t("nav.platforms")}: <strong>{report.platformName}</strong> ·{" "}
            {t("nav.datasets")}:{" "}
            <Link className="oe-link-text" to={`/datasets/${report.datasetId}`}>
              {report.datasetName}
            </Link>{" "}
            ·{" "}
            <Link
              className="oe-link-text"
              to={`/evaluations/${report.evaluationId}`}
            >
              {t("nav.evaluations")}
            </Link>{" "}
            · {formatDateTime(report.updatedAt)}
          </p>
        </div>

        <div className="oe-header-actions">
          <button
            className="oe-btn oe-btn-sm oe-btn-primary"
            disabled={regrading}
            onClick={() => void handleRegrade()}
            type="button"
          >
            <RefreshCw size={12} />
            <span>
              {regrading ? t("reports.regrading") : t("reports.regradeBtn")}
            </span>
          </button>
          <button
            className="oe-btn oe-btn-sm"
            onClick={handleExportMarkdown}
            type="button"
          >
            <Download size={12} />
            <span>{t("reports.exportMd")}</span>
          </button>
          <button
            className="oe-btn oe-btn-sm"
            onClick={handleExportCsv}
            type="button"
          >
            <Download size={12} />
            <span>{t("reports.exportCsv")}</span>
          </button>
          <button
            className="oe-btn oe-btn-sm"
            onClick={handleExportJson}
            type="button"
          >
            <Download size={12} />
            <span>{t("reports.exportJson")}</span>
          </button>
        </div>
      </div>

      <ErrorAlert message={error} onDismiss={() => setError(null)} />

      {/* 3 Core Cards: Before Modeling vs After Modeling vs Modeling Uplift */}
      <div className="oe-grid-3">
        <div className="oe-stat-card">
          <span className="oe-stat-label">{t("reports.beforeCardTitle")}</span>
          <span className="oe-stat-value">
            {formatPct(s?.beforeAccuracy)}
          </span>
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
          </span>
        </div>

        <div className="oe-stat-card">
          <span className="oe-stat-label">{t("reports.afterCardTitle")}</span>
          <span className="oe-stat-value" style={{ color: "#2563eb" }}>
            {formatPct(s?.afterAccuracy)}
          </span>
          <div className="oe-progress-track">
            <div
              className="oe-progress-fill"
              style={{
                width: `${Math.round((s?.afterAccuracy ?? 0) * 100)}%`,
                background: "#2563eb",
              }}
            />
          </div>
          <span className="oe-stat-sub">
            {t("reports.correctRatio", {
              correct: s?.afterCorrectCount ?? 0,
              total,
            })}{" "}
            · {t("reports.avgScoreLabel")} {formatPct(s?.afterAvgScore)}
          </span>
        </div>

        <div className="oe-stat-card">
          <span className="oe-stat-label">{t("reports.upliftCardTitle")}</span>
          <span
            className="oe-stat-value"
            style={{
              color:
                delta > 0 ? "#16a34a" : delta < 0 ? "#dc2626" : undefined,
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
          </div>
        </div>
      </div>

      {/* Input Source Files & Optional Modeling Summary */}
      {((report.sourceFiles ?? []).length > 0 || report.modelingSummary) && (
        <section className="oe-card">
          {(report.sourceFiles ?? []).length > 0 && (
            <div style={{ marginBottom: report.modelingSummary ? 10 : 0 }}>
              <span className="oe-label" style={{ marginRight: 8 }}>
                {t("reports.sourceFilesLabel")}:
              </span>
              <span className="oe-inline-row" style={{ display: "inline-flex" }}>
                {(report.sourceFiles ?? []).map(f => (
                  <Badge key={f.id}>
                    {f.filename} ({formatBytes(f.sizeBytes)})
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

      {/* Question-by-Question Before vs After Comparison Table */}
      <section className="oe-card">
        <div className="oe-tabs">
          <button
            className={filter === "all" ? "oe-tab is-active" : "oe-tab"}
            onClick={() => setFilter("all")}
            type="button"
          >
            {t("reports.filterAll")} ({items.length})
          </button>
          <button
            className={filter === "improved" ? "oe-tab is-active" : "oe-tab"}
            onClick={() => setFilter("improved")}
            type="button"
          >
            {t("reports.filterImproved")} ({s?.improvedCount ?? 0})
          </button>
          <button
            className={filter === "regressed" ? "oe-tab is-active" : "oe-tab"}
            onClick={() => setFilter("regressed")}
            type="button"
          >
            {t("reports.filterRegressed")} ({s?.regressedCount ?? 0})
          </button>
          <button
            className={filter === "wrong_after" ? "oe-tab is-active" : "oe-tab"}
            onClick={() => setFilter("wrong_after")}
            type="button"
          >
            {t("reports.filterWrongAfter")} ({wrongAfterCount})
          </button>
        </div>

        <div className="oe-table-wrap">
          <table className="oe-table">
            <thead>
              <tr>
                <th style={{ width: 42 }}>#</th>
                <th style={{ width: "30%" }}>{t("reports.colQuestion")}</th>
                <th style={{ width: "28%" }}>{t("reports.colBefore")}</th>
                <th style={{ width: "28%" }}>{t("reports.colAfter")}</th>
                <th style={{ width: 96 }}>{t("reports.colChange")}</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map(item => {
                const rowKey = String(item.questionId || item.index);
                const bStatus = item.beforeStatus ?? "wrong";
                const aStatus = item.afterStatus ?? "wrong";
                const ch = item.change ?? "unchanged";
                const hasReason = Boolean(item.beforeReason || item.afterReason);
                const isExpanded = Boolean(expandedReasons[rowKey]);
                return (
                  <tr key={rowKey}>
                    <td className="oe-mono oe-muted">{item.index}</td>
                    <td>
                      <div style={{ fontWeight: 500, marginBottom: 4 }}>
                        {item.question}
                      </div>
                      <div className="oe-muted" style={{ fontSize: 12 }}>
                        {t("datasets.expectedCol")}:{" "}
                        <span style={{ color: "var(--text-primary)" }}>
                          {item.expectedAnswer}
                        </span>
                      </div>
                      {(hasReason || item.judgeFallback) && (
                        <div
                          className="oe-inline-row"
                          style={{ marginTop: 6, gap: 6 }}
                        >
                          {item.judgeFallback && (
                            <Badge tone="warning">
                              {t("reports.judgeFallbackBadge")}
                            </Badge>
                          )}
                          {hasReason && (
                            <button
                              className="oe-btn oe-btn-sm"
                              onClick={() => toggleReason(rowKey)}
                              type="button"
                            >
                              {isExpanded ? (
                                <ChevronDown size={12} />
                              ) : (
                                <ChevronRight size={12} />
                              )}
                              <span>{t("reports.judgeReason")}</span>
                            </button>
                          )}
                          {item.judgeModel && (
                            <span
                              className="oe-muted oe-mono"
                              style={{ fontSize: 11 }}
                            >
                              {item.judgeModel}
                            </span>
                          )}
                        </div>
                      )}
                      {hasReason && isExpanded && (
                        <div
                          style={{
                            marginTop: 8,
                            padding: "8px 10px",
                            borderRadius: 6,
                            background: "var(--surface-control-track)",
                            fontSize: 12,
                            lineHeight: 1.5,
                          }}
                        >
                          {item.beforeReason && (
                            <div>
                              <strong>{t("reports.colBefore")}: </strong>
                              <span>{item.beforeReason}</span>
                            </div>
                          )}
                          {item.afterReason && (
                            <div style={{ marginTop: item.beforeReason ? 4 : 0 }}>
                              <strong>{t("reports.colAfter")}: </strong>
                              <span>{item.afterReason}</span>
                            </div>
                          )}
                        </div>
                      )}
                    </td>
                    <td>
                      <div style={{ marginBottom: 5 }}>
                        <Badge tone={matchBadgeTone(bStatus)}>
                          {t(`match.${bStatus}`)}
                        </Badge>
                      </div>
                      <div className={item.beforeAnswer ? "" : "oe-muted"}>
                        {item.beforeAnswer || t("reports.emptyAnswer")}
                      </div>
                    </td>
                    <td>
                      <div style={{ marginBottom: 5 }}>
                        <Badge tone={matchBadgeTone(aStatus)}>
                          {t(`match.${aStatus}`)}
                        </Badge>
                      </div>
                      <div className={item.afterAnswer ? "" : "oe-muted"}>
                        {item.afterAnswer || t("reports.emptyAnswer")}
                      </div>
                    </td>
                    <td>
                      <Badge tone={changeBadgeTone(ch)}>
                        {t(`change.${ch}`)}
                      </Badge>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
