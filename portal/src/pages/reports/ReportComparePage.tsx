import { useEffect, useMemo, useState } from "react";
import {
  compareReports,
  getReport,
  listReports,
} from "@ontology-evaluation/api/client";
import type {
  Report,
  ReportComparison,
} from "@ontology-evaluation/api/types";
import { Copy, Download, GitCompare, Printer, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { usePageBreadcrumbs } from "@/components/app-header/BreadcrumbContext";
import { CompareCapabilityRadar } from "@/components/charts/CompareCapabilityRadar";
import { CompareGroupedBarChart } from "@/components/charts/CompareGroupedBarChart";
import { OntologyDiffModal } from "@/components/ontology/OntologyDiffModal";
import { Badge, ErrorAlert } from "@/components/ui/PageUi";
import { useToast } from "@/context/ToastContext";
import { buildComparisonHtmlDocument } from "@/lib/compare-html-export";
import { buildComparisonMarkdown } from "@/lib/compare-markdown-export";
import { downloadTextFile, extractApiError } from "@/lib/format";
import { ReportCompareKpiTable } from "./ReportCompareKpiTable";
import {
  ReportComparisonMatrix,
  type MatrixFilter,
} from "./ReportComparisonMatrix";
import {
  exportComparisonCsv,
  exportComparisonJson,
  exportComparisonMarkdown,
} from "./ReportExportMenu";
import "./Reports.css";

export function ReportComparePage() {
  const { t } = useTranslation();
  const { pushToast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const breadcrumbs = useMemo(
    () => [
      { label: t("nav.reports"), href: "/reports" },
      { label: t("reports.comparePageTitle") },
    ],
    [t],
  );
  usePageBreadcrumbs(breadcrumbs);

  const selectedIds = useMemo(() => {
    const raw = searchParams.get("ids") ?? "";
    const unique: string[] = [];
    for (const part of raw.split(",")) {
      const id = part.trim();
      if (id && !unique.includes(id)) {
        unique.push(id);
      }
    }
    return unique.slice(0, 6);
  }, [searchParams]);

  const [allReports, setAllReports] = useState<Report[]>([]);
  const [comparison, setComparison] = useState<ReportComparison | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [viewFullStages, setViewFullStages] = useState(false);
  const [matrixFilter, setMatrixFilter] = useState<MatrixFilter>("all");
  const [keyword, setKeyword] = useState("");
  const [ontologyDiffState, setOntologyDiffState] = useState<{
    baseText: string;
    baseFileName: string;
    candidateText: string;
    candidateFileName: string;
  } | null>(null);
  const [loadingOntologies, setLoadingOntologies] = useState(false);

  const handleCompareOntologies = async () => {
    if (selectedIds.length < 2) return;
    setLoadingOntologies(true);
    setError(null);
    try {
      const fullReports = await Promise.all(
        selectedIds.slice(0, 2).map((id) => getReport(id)),
      );
      const base = fullReports[0];
      const cand = fullReports[1];
      if (!base?.ontologyText?.trim() || !cand?.ontologyText?.trim()) {
        setError(t("reports.noOntologyArtifactsToDiff"));
        return;
      }
      setOntologyDiffState({
        baseText: base.ontologyText,
        baseFileName:
          base.ontologyFileName || `${base.name || "baseline"}.ttl`,
        candidateText: cand.ontologyText,
        candidateFileName:
          cand.ontologyFileName || `${cand.name || "candidate"}.ttl`,
      });
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoadingOntologies(false);
    }
  };

  useEffect(() => {
    void listReports({ limit: 200 })
      .then((res) => setAllReports(res.items ?? []))
      .catch(() => {
        // Ignore background picker error
      });
  }, []);

  useEffect(() => {
    if (selectedIds.length < 2) {
      setComparison(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    void compareReports({ reportIds: selectedIds })
      .then((res) => {
        if (active) setComparison(res);
      })
      .catch((err) => {
        if (active) setError(extractApiError(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedIds]);

  const updateIdsInUrl = (nextIds: string[]) => {
    if (nextIds.length === 0) {
      setSearchParams({});
    } else {
      setSearchParams({ ids: nextIds.join(",") });
    }
  };

  const handleAddReport = (id: string) => {
    if (!id || selectedIds.includes(id) || selectedIds.length >= 6) return;
    updateIdsInUrl([...selectedIds, id]);
  };

  const handleRemoveReport = (id: string) => {
    updateIdsInUrl(selectedIds.filter((item) => item !== id));
  };

  const handleSetBaseline = (id: string) => {
    const rest = selectedIds.filter((item) => item !== id);
    updateIdsInUrl([id, ...rest]);
  };

  const availableToAdd = useMemo(
    () => allReports.filter((r) => r.id && !selectedIds.includes(r.id)),
    [allReports, selectedIds],
  );

  const filteredRows = useMemo(() => {
    const rows = comparison?.rows ?? [];
    const q = keyword.trim().toLowerCase();
    return rows.filter((row) => {
      const cells = row.cells ?? [];
      if (matrixFilter === "diff" && !row.hasDifference) return false;
      if (matrixFilter === "all_wrong" && !row.allWrong) return false;
      if (
        matrixFilter === "worse" &&
        !cells.some((c) => c.vsBaseline === "worse")
      ) {
        return false;
      }
      if (
        matrixFilter === "better" &&
        !cells.some((c) => c.vsBaseline === "better")
      ) {
        return false;
      }
      if (!q) return true;
      return (
        (row.question ?? "").toLowerCase().includes(q) ||
        (row.answer ?? "").toLowerCase().includes(q) ||
        cells.some(
          (c) =>
            (c.afterAnswer ?? "").toLowerCase().includes(q) ||
            (c.beforeAnswer ?? "").toLowerCase().includes(q),
        )
      );
    });
  }, [comparison?.rows, keyword, matrixFilter]);

  const cols = comparison?.reports ?? [];
  const agreementStats = useMemo(() => {
    const rows = comparison?.rows ?? [];
    let unanimousPass = 0;
    let disputed = 0;
    let unanimousFail = 0;
    for (const row of rows) {
      if (row.allWrong) {
        unanimousFail += 1;
      } else if (row.hasDifference) {
        disputed += 1;
      } else {
        unanimousPass += 1;
      }
    }
    return {
      total: rows.length,
      unanimousPass,
      disputed,
      unanimousFail,
    };
  }, [comparison?.rows]);

  return (
    <div className="oe-page">
      <div className="oe-page-header">
        <div>
          <h1 className="oe-page-title">{t("reports.comparePageTitle")}</h1>
          <p className="oe-page-subtitle">
            {t("reports.comparePageSubtitle")}
          </p>
        </div>

        {comparison && (
          <div className="oe-header-actions">
            <button
              className="oe-btn oe-btn-sm oe-btn-primary"
              disabled={loadingOntologies}
              onClick={() => void handleCompareOntologies()}
              type="button"
            >
              <GitCompare size={12} />
              <span>
                {loadingOntologies
                  ? t("common.loading")
                  : t("reports.diffOntologiesBtn")}
              </span>
            </button>
            <button
              className="oe-btn oe-btn-sm"
              onClick={async () => {
                const md = buildComparisonMarkdown(
                  comparison,
                  matrixFilter !== "all" || keyword.trim()
                    ? filteredRows
                    : undefined,
                );
                await navigator.clipboard.writeText(md);
                pushToast(t("common.copied"), "success");
              }}
              type="button"
            >
              <Copy size={12} />
              <span>{t("reports.copyComparisonMd")}</span>
            </button>
            <button
              className="oe-btn oe-btn-sm"
              onClick={() =>
                exportComparisonMarkdown(
                  comparison,
                  matrixFilter !== "all" || keyword.trim()
                    ? filteredRows
                    : undefined,
                )
              }
              type="button"
            >
              <Download size={12} />
              <span>{t("reports.exportComparisonMd")}</span>
            </button>
            <button
              className="oe-btn oe-btn-sm"
              onClick={() =>
                exportComparisonCsv(
                  comparison,
                  matrixFilter !== "all" || keyword.trim()
                    ? filteredRows
                    : undefined,
                )
              }
              type="button"
            >
              <Download size={12} />
              <span>{t("reports.exportComparisonCsv")}</span>
            </button>
            <button
              className="oe-btn oe-btn-sm"
              onClick={() =>
                exportComparisonJson(
                  comparison,
                  matrixFilter !== "all" || keyword.trim()
                    ? filteredRows
                    : undefined,
                )
              }
              type="button"
            >
              <Download size={12} />
              <span>{t("reports.exportComparisonJson")}</span>
            </button>
            <button
              className="oe-btn oe-btn-sm"
              onClick={() => {
                const html = buildComparisonHtmlDocument(
                  comparison,
                  matrixFilter !== "all" || keyword.trim()
                    ? filteredRows
                    : undefined,
                );
                downloadTextFile(
                  `ontology-comparison-${cols.length}reports.html`,
                  html,
                  "text/html;charset=utf-8",
                );
              }}
              type="button"
            >
              <Download size={12} />
              <span>{t("reports.exportComparisonHtml")}</span>
            </button>
            <button
              className="oe-btn oe-btn-sm"
              onClick={() => window.print()}
              type="button"
            >
              <Printer size={12} />
              <span>{t("reports.printPdfBtn")}</span>
            </button>
          </div>
        )}
      </div>

      {/* Interactive Report Selector Bar */}
      <section className="oe-card">
        <div className="rpt-compare-picker">
          {selectedIds.map((id, idx) => {
            const meta =
              cols.find((c) => c.reportId === id) ??
              allReports.find((r) => r.id === id);
            const title = meta?.name ?? id;
            const isBaseline = idx === 0;
            return (
              <div
                className={
                  isBaseline
                    ? "rpt-compare-chip is-baseline"
                    : "rpt-compare-chip"
                }
                key={id}
              >
                {isBaseline && (
                  <Badge tone="info">{t("reports.baselineBadge")}</Badge>
                )}
                <Link className="oe-link-text" to={`/reports/${id}`}>
                  {title}
                </Link>
                {!isBaseline && (
                  <button
                    className="oe-link-text"
                    onClick={() => handleSetBaseline(id)}
                    style={{ fontSize: 11.5 }}
                    type="button"
                  >
                    {t("reports.setAsBaselineBtn")}
                  </button>
                )}
                <button
                  aria-label={t("reports.removeFromCompare")}
                  className="oe-btn oe-btn-sm"
                  onClick={() => handleRemoveReport(id)}
                  style={{ height: 22, padding: "0 5px" }}
                  type="button"
                >
                  <X size={12} />
                </button>
              </div>
            );
          })}

          {selectedIds.length < 6 && availableToAdd.length > 0 && (
            <select
              aria-label={t("reports.addCompareReportPlaceholder")}
              className="oe-select"
              onChange={(e) => {
                handleAddReport(e.target.value);
                e.target.value = "";
              }}
              style={{ width: "auto", minWidth: 230, height: 34 }}
              value=""
            >
              <option value="">
                {t("reports.addCompareReportPlaceholder")}
              </option>
              {availableToAdd.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name} — {r.platformName} ({r.datasetName})
                </option>
              ))}
            </select>
          )}
        </div>
      </section>

      <ErrorAlert message={error} onDismiss={() => setError(null)} />

      {selectedIds.length < 2 ? (
        <section className="oe-card">
          <div className="oe-empty">{t("reports.needTwoReports")}</div>
        </section>
      ) : loading && !comparison ? (
        <section className="oe-card">
          <div className="oe-muted">{t("common.loading")}</div>
        </section>
      ) : comparison ? (
        <>
          {!comparison.sameDataset && (
            <div className="rpt-diff-warning">
              {t("reports.diffDatasetWarning")}
            </div>
          )}

          {/* Visual Grouped Bar Chart & Capability Radar */}
          <CompareGroupedBarChart columns={cols} />
          <CompareCapabilityRadar columns={cols} />

          {/* Executive Metric Comparison Table */}
          <section className="oe-card">
            <ReportCompareKpiTable cols={cols} />
          </section>

          {/* Aligned Question-by-Question Cross-Report Matrix */}
          <ReportComparisonMatrix
            agreementStats={agreementStats}
            cols={cols}
            comparison={comparison}
            filteredRows={filteredRows}
            keyword={keyword}
            matrixFilter={matrixFilter}
            onKeywordChange={setKeyword}
            onMatrixFilterChange={setMatrixFilter}
            onViewFullStagesChange={setViewFullStages}
            viewFullStages={viewFullStages}
          />
        </>
      ) : null}

      <OntologyDiffModal
        autoRun
        datasetId=""
        documents={[]}
        initialBaseFileName={ontologyDiffState?.baseFileName}
        initialBaseText={ontologyDiffState?.baseText}
        initialCandidateFileName={ontologyDiffState?.candidateFileName}
        initialCandidateText={ontologyDiffState?.candidateText}
        onClose={() => setOntologyDiffState(null)}
        open={Boolean(ontologyDiffState)}
      />
    </div>
  );
}
