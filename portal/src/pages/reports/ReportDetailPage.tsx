import { useEffect, useMemo, useState } from "react";
import {
  createFailureDatasetFromReport,
  getReport,
  listReports,
  regradeReport,
  updateReport,
  updateReportItemReview,
} from "@ontology-evaluation/api/client";
import type {
  Report,
  ReportItemComparison,
  UpdateReportItemReviewReq,
  UpdateReportReq,
} from "@ontology-evaluation/api/types";
import {
  GitCompare,
  Network,
  Pencil,
  RefreshCw,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { usePageBreadcrumbs } from "@/components/app-header/BreadcrumbContext";
import { OntologyGraphModal } from "@/components/ontology/OntologyGraphModal";
import { Badge, ErrorAlert } from "@/components/ui/PageUi";
import { useToast } from "@/context/ToastContext";
import { localizeDimensionLabel } from "@/lib/category-i18n";
import { difficultyI18nKey } from "@/lib/connector-badge";
import {
  classifyFailureBucket,
  type FailureBucketId,
} from "@/lib/failure-diagnostics";
import {
  downloadTextFile,
  escapeCsvCell,
  extractApiError,
  formatDateTime,
} from "@/lib/format";
import { buildReportPrMarkdown } from "@/lib/report-markdown-export";
import { FailureDiagnosticsPanel } from "./FailureDiagnosticsPanel";
import { ReportExportMenu } from "./ReportExportMenu";
import { ReportNotesModal } from "./ReportNotesModal";
import { ReportQuestionTable } from "./ReportQuestionTable";
import { ReportReviewModal } from "./ReportReviewModal";
import {
  ReportSummarySection,
  type ReportQuestionFilter,
} from "./ReportSummarySection";
import "./Reports.css";

type RowFilter = ReportQuestionFilter;

export function ReportDetailPage() {
  const { reportId = "" } = useParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { pushToast } = useToast();

  const [report, setReport] = useState<Report | null>(null);
  const [peerReports, setPeerReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [regrading, setRegrading] = useState(false);
  const [creatingFailureDataset, setCreatingFailureDataset] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<RowFilter>("all");
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [difficultyFilter, setDifficultyFilter] = useState<string | null>(null);
  const [failureBucket, setFailureBucket] = useState<FailureBucketId | null>(
    null,
  );
  const [keyword, setKeyword] = useState("");
  const [expandedReasons, setExpandedReasons] = useState<
    Record<string, boolean>
  >({});
  const [reviewingItem, setReviewingItem] =
    useState<ReportItemComparison | null>(null);
  const [savingReview, setSavingReview] = useState(false);
  const [notesModalOpen, setNotesModalOpen] = useState(false);
  const [ontologyModalOpen, setOntologyModalOpen] = useState(false);
  const [savingNotes, setSavingNotes] = useState(false);
  const [showDiff, setShowDiff] = useState(false);

  const breadcrumbs = useMemo(
    () => [
      { label: t("nav.reports"), href: "/reports" },
      { label: report?.name || reportId },
    ],
    [report?.name, reportId, t],
  );
  usePageBreadcrumbs(breadcrumbs);

  useEffect(() => {
    if (!reportId) return;
    let active = true;
    setLoading(true);
    void Promise.all([
      getReport(reportId),
      listReports({ limit: 100 }),
    ])
      .then(([data, page]) => {
        if (!active) return;
        setReport(data);
        setPeerReports(
          (page.items ?? []).filter((item) => item.id && item.id !== reportId),
        );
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
  }, [reportId]);

  const items = useMemo(() => report?.items ?? [], [report]);

  const transitions = useMemo(() => {
    let solved = 0;
    let keptPass = 0;
    let partialGain = 0;
    let unresolved = 0;
    let regressed = 0;

    for (const item of items) {
      const b = item.beforeStatus ?? "wrong";
      const a = item.afterStatus ?? "wrong";
      const ch = item.change ?? "unchanged";
      if (ch === "regressed") {
        regressed += 1;
      } else if (b !== "correct" && a === "correct") {
        solved += 1;
      } else if (b === "correct" && a === "correct") {
        keptPass += 1;
      } else if (b === "wrong" && a === "partial") {
        partialGain += 1;
      } else {
        unresolved += 1;
      }
    }
    return { solved, keptPass, partialGain, unresolved, regressed };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return items.filter((i) => {
      if (
        categoryFilter &&
        (i.category || "uncategorized") !== categoryFilter
      ) {
        return false;
      }
      if (
        difficultyFilter &&
        (i.difficulty || "unspecified") !== difficultyFilter
      ) {
        return false;
      }
      if (failureBucket && classifyFailureBucket(i) !== failureBucket) {
        return false;
      }
      if (filter === "improved" && i.change !== "improved") return false;
      if (filter === "regressed" && i.change !== "regressed") return false;
      if (filter === "wrong_after" && i.afterStatus === "correct") return false;
      if (filter === "correct_after" && i.afterStatus !== "correct") {
        return false;
      }
      if (filter === "fallback" && !i.judgeFallback) return false;
      if (filter === "human_reviewed" && !i.humanReviewed) return false;
      if (!q) return true;
      return (
        (i.question ?? "").toLowerCase().includes(q) ||
        (i.answer ?? "").toLowerCase().includes(q) ||
        (i.beforeAnswer ?? "").toLowerCase().includes(q) ||
        (i.afterAnswer ?? "").toLowerCase().includes(q) ||
        (i.category ?? "").toLowerCase().includes(q) ||
        (i.reviewNote ?? "").toLowerCase().includes(q)
      );
    });
  }, [
    categoryFilter,
    difficultyFilter,
    failureBucket,
    filter,
    items,
    keyword,
  ]);

  const handleCompareWithPeers = () => {
    if (!report?.id) return;
    const sameDsPeer = peerReports.find(
      (p) =>
        (report.datasetId &&
          report.datasetId !== "ds_imported" &&
          report.datasetId !== "ds_adhoc" &&
          p.datasetId === report.datasetId) ||
        p.datasetName === report.datasetName,
    );
    const chosenPeer = sameDsPeer ?? peerReports[0];
    if (chosenPeer?.id) {
      navigate(
        `/reports/compare?ids=${encodeURIComponent(`${report.id},${chosenPeer.id}`)}`,
      );
    } else {
      navigate(`/reports/compare?ids=${encodeURIComponent(report.id)}`);
    }
  };

  const handleRegrade = async (onlyFallback = false) => {
    if (!report?.id || regrading) return;
    setRegrading(true);
    setError(null);
    try {
      const updated = await regradeReport(report.id, {
        onlyFallback,
        preserveHumanReviewed: true,
      });
      setReport(updated);
      pushToast(t("reports.regradeDone"), "success");
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setRegrading(false);
    }
  };

  const handleSaveReview = async (payload: UpdateReportItemReviewReq) => {
    if (!report?.id || !reviewingItem) return;
    const qKey = reviewingItem.qaPairId || String(reviewingItem.index ?? "");
    if (!qKey) return;
    setSavingReview(true);
    setError(null);
    try {
      const updated = await updateReportItemReview(report.id, qKey, payload);
      setReport(updated);
      setReviewingItem(null);
      pushToast(t("reports.reviewSaved"), "success");
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSavingReview(false);
    }
  };

  const handleSaveNotes = async (payload: UpdateReportReq) => {
    if (!report?.id) return;
    setSavingNotes(true);
    setError(null);
    try {
      const updated = await updateReport(report.id, payload);
      setReport(updated);
      setNotesModalOpen(false);
      pushToast(t("common.saved"), "success");
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSavingNotes(false);
    }
  };

  const toggleReason = (key: string) => {
    setExpandedReasons((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleExportFilteredCsv = () => {
    if (!report || filteredItems.length === 0) return;
    const header =
      "index,question,answer,beforeStatus,beforeAnswer,afterStatus,afterAnswer,change,failureBucket,afterReason";
    const rows = filteredItems.map((item) =>
      [
        String(item.index ?? ""),
        escapeCsvCell(item.question ?? ""),
        escapeCsvCell(item.answer ?? ""),
        escapeCsvCell(item.beforeStatus ?? ""),
        escapeCsvCell(item.beforeAnswer ?? ""),
        escapeCsvCell(item.afterStatus ?? ""),
        escapeCsvCell(item.afterAnswer ?? ""),
        escapeCsvCell(item.change ?? ""),
        escapeCsvCell(classifyFailureBucket(item) ?? ""),
        escapeCsvCell(item.afterReason ?? ""),
      ].join(","),
    );
    const suffix = failureBucket || filter;
    downloadTextFile(
      `${(report.name || reportId).replace(/\s+/g, "-")}-${suffix}-cases.csv`,
      `\uFEFF${[header, ...rows].join("\n")}`,
      "text/csv;charset=utf-8",
    );
    pushToast(
      t("reports.exportedFilteredToast", { count: filteredItems.length }),
      "success",
    );
  };

  const handleCopyBugTicket = async (item: ReportItemComparison) => {
    if (!report) return;
    const bucket = classifyFailureBucket(item) ?? "none";
    const md = [
      `### Evaluation Failure: #${item.index ?? "?"} (${bucket})`,
      `- **Report**: ${report.name} (\`${report.id}\`)`,
      `- **Platform**: ${report.platformName ?? "—"} · **Dataset**: ${report.datasetName ?? "—"}`,
      `- **Question**: ${item.question ?? ""}`,
      `- **Expected Answer**: ${item.answer ?? ""}`,
      `- **Before Modeling** (${item.beforeStatus ?? "wrong"}): ${item.beforeAnswer || "(empty)"}`,
      `- **After Modeling** (${item.afterStatus ?? "wrong"}): ${item.afterAnswer || "(empty)"}`,
      ...(item.afterReason ? [`- **Judge Reason**: ${item.afterReason}`] : []),
    ].join("\n");
    try {
      await navigator.clipboard.writeText(md);
      pushToast(t("reports.bugTicketCopied"), "success");
    } catch {
      setError("Failed to copy to clipboard.");
    }
  };

  const handleCopyPrSummary = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(buildReportPrMarkdown(report));
      pushToast(t("reports.prMarkdownCopied"), "success");
    } catch {
      setError("Failed to copy to clipboard.");
    }
  };

  const handleCreateFailureDataset = async (qaPairIds?: string[]) => {
    if (!reportId) return;
    setCreatingFailureDataset(true);
    setError(null);
    try {
      const created = await createFailureDatasetFromReport(reportId, {
        mode: "failed_after",
        qaPairIds,
        includeSourceDocuments: true,
      });
      pushToast(
        t("reports.failureDatasetCreated", {
          name: created.name ?? "",
          count: created.qaPairCount ?? 0,
        }),
        "success",
      );
      if (created.id) {
        navigate(`/datasets/${created.id}`);
      }
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setCreatingFailureDataset(false);
    }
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
  const total = s?.totalQuestions ?? items.length;
  const wrongAfterCount = items.filter(
    (i) => i.afterStatus !== "correct",
  ).length;
  const correctAfterCount = items.length - wrongAfterCount;
  const fallbackCount = items.filter((i) => i.judgeFallback).length;
  const humanReviewedCount = items.filter((i) => i.humanReviewed).length;
  const src = report.sourceType ?? "evaluation";
  const hasRealDataset =
    Boolean(report.datasetId) &&
    report.datasetId !== "ds_imported" &&
    report.datasetId !== "ds_adhoc";

  return (
    <div className="oe-page">
      <div className="oe-page-header">
        <div>
          <div className="oe-inline-row" style={{ marginBottom: 6 }}>
            <h1 className="oe-page-title">{report.name}</h1>
            <Badge
              tone={
                src === "imported"
                  ? "warning"
                  : src === "mcp"
                    ? "info"
                    : "neutral"
              }
            >
              {t(`reportSources.${src}`)}
            </Badge>
            <Badge tone={s?.judgeMode === "llm" ? "success" : "neutral"}>
              {s?.judgeMode === "llm"
                ? t("reports.judgeModeLlm")
                : t("reports.judgeModeText")}
            </Badge>
            {report.gateResult?.configured && (
              <Badge tone={report.gateResult.passed ? "success" : "danger"}>
                {report.gateResult.passed
                  ? t("evaluations.gatePass")
                  : t("evaluations.gateFail")}
              </Badge>
            )}
          </div>
          <p className="oe-page-subtitle">
            {t("nav.platforms")}: <strong>{report.platformName}</strong> ·{" "}
            {t("nav.datasets")}:{" "}
            {hasRealDataset ? (
              <Link
                className="oe-link-text"
                to={`/datasets/${report.datasetId}`}
              >
                {report.datasetName}
              </Link>
            ) : (
              <strong>{report.datasetName}</strong>
            )}{" "}
            · {formatDateTime(report.updatedAt)}
          </p>
        </div>

        <div className="oe-header-actions">
          {report.ontologyText && (
            <button
              className="oe-btn oe-btn-primary"
              onClick={() => setOntologyModalOpen(true)}
              type="button"
            >
              <Network aria-hidden="true" size={14} />
              <span>{t("ontology.inspectGraph")}</span>
            </button>
          )}
          <button
            className="oe-btn"
            onClick={() => setNotesModalOpen(true)}
            type="button"
          >
            <Pencil aria-hidden="true" size={14} />
            <span>{t("reports.editMetaBtn")}</span>
          </button>
          <button
            className="oe-btn"
            disabled={regrading}
            onClick={() => void handleRegrade(false)}
            type="button"
          >
            <RefreshCw aria-hidden="true" size={14} />
            <span>
              {regrading ? t("reports.regrading") : t("reports.regradeBtn")}
            </span>
          </button>
          {fallbackCount > 0 && (
            <button
              className="oe-btn"
              disabled={regrading}
              onClick={() => void handleRegrade(true)}
              type="button"
            >
              <RefreshCw aria-hidden="true" size={14} />
              <span>
                {t("reports.regradeFallbacksBtn")} ({fallbackCount})
              </span>
            </button>
          )}
          {peerReports.length > 0 && (
            <button
              className="oe-btn"
              onClick={handleCompareWithPeers}
              type="button"
            >
              <GitCompare size={14} />
              <span>{t("reports.compareOtherBtn")}</span>
            </button>
          )}
          {report.id && (
            <ReportExportMenu
              onCopyPrSummary={() => void handleCopyPrSummary()}
              reportId={report.id}
            />
          )}
        </div>
      </div>

      <ErrorAlert message={error} onDismiss={() => setError(null)} />

      <ReportSummarySection
        activeCategory={categoryFilter}
        activeDifficulty={difficultyFilter}
        onInspectOntology={() => setOntologyModalOpen(true)}
        onSelectCategory={setCategoryFilter}
        onSelectDifficulty={setDifficultyFilter}
        onSelectFilter={(next) => {
          setFailureBucket(null);
          setFilter(next);
        }}
        report={report}
        total={total}
        transitions={transitions}
      />

      {(categoryFilter || difficultyFilter) && (
        <div
          className="oe-inline-row"
          style={{
            gap: 8,
            flexWrap: "wrap",
            padding: "8px 12px",
            borderRadius: 10,
            border: "1px solid var(--color-accent)",
            background: "var(--color-accent-soft)",
            fontSize: 12.5,
          }}
        >
          <span>{t("reports.activeDimensionFilter")}</span>
          {categoryFilter && (
            <Badge tone="info">
              {t("datasets.categoryLabel")}:{" "}
              {localizeDimensionLabel(categoryFilter, i18n.language)}
            </Badge>
          )}
          {difficultyFilter && (
            <Badge tone="info">
              {t("datasets.difficultyLabel")}:{" "}
              {t(difficultyI18nKey(difficultyFilter))}
            </Badge>
          )}
          <button
            className="oe-btn oe-btn-sm"
            onClick={() => {
              setCategoryFilter(null);
              setDifficultyFilter(null);
            }}
            style={{ marginLeft: "auto" }}
            type="button"
          >
            {t("common.clear")}
          </button>
        </div>
      )}

      <FailureDiagnosticsPanel
        activeBucket={failureBucket}
        creatingDataset={creatingFailureDataset}
        items={items}
        onCreateFailureDataset={(qaPairIds) =>
          void handleCreateFailureDataset(qaPairIds)
        }
        onSelectBucket={(bucket) => {
          setFailureBucket(bucket);
          if (bucket) setFilter("all");
        }}
      />

      {/* Question-by-Question Before vs After Comparison Table */}
      <ReportQuestionTable
        correctAfterCount={correctAfterCount}
        expandedReasons={expandedReasons}
        failureBucket={failureBucket}
        fallbackCount={fallbackCount}
        filter={filter}
        filteredItems={filteredItems}
        humanReviewedCount={humanReviewedCount}
        improvedCount={s?.improvedCount ?? 0}
        items={items}
        keyword={keyword}
        onAuditItem={setReviewingItem}
        onChangeFilter={setFilter}
        onChangeKeyword={setKeyword}
        onCopyBugTicket={(item) => void handleCopyBugTicket(item)}
        onExportFilteredCsv={handleExportFilteredCsv}
        onToggleDiff={setShowDiff}
        onToggleReason={toggleReason}
        regressedCount={s?.regressedCount ?? 0}
        showDiff={showDiff}
        wrongAfterCount={wrongAfterCount}
      />

      <ReportReviewModal
        item={reviewingItem}
        onClose={() => setReviewingItem(null)}
        onSave={handleSaveReview}
        saving={savingReview}
      />

      <ReportNotesModal
        onClose={() => setNotesModalOpen(false)}
        onSave={handleSaveNotes}
        open={notesModalOpen}
        report={report}
        saving={savingNotes}
      />

      <OntologyGraphModal
        fileName={report.ontologyFileName || "generated-ontology.ttl"}
        inlineContent={report.ontologyText ?? null}
        onClose={() => setOntologyModalOpen(false)}
        open={ontologyModalOpen}
      />
    </div>
  );
}
