import { useCallback, useEffect, useMemo, useState } from "react";
import {
  batchDeleteReports,
  deleteReport,
  exportReportBundle,
  listDatasets,
  listReports,
  updateReport,
} from "@ontology-evaluation/api/client";
import type {
  Dataset,
  Report,
  ReportSourceType,
} from "@ontology-evaluation/api/types";
import { FileCheck, GitCompare, Search, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate, useSearchParams } from "react-router";
import { Select, type SelectOption } from "@/components/select/Select";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { ErrorAlert } from "@/components/ui/PageUi";
import { useToast } from "@/context/ToastContext";
import { downloadTextFile, extractApiError } from "@/lib/format";
import { ImportReportModal } from "./ImportReportModal";
import { ReportsSelectionBar } from "./ReportsSelectionBar";
import { ReportsTable } from "./ReportsTable";
import "./ReportsPage.css";
import "./Reports.css";

type SourceFilter = "all" | ReportSourceType;
type GateFilter = "all" | "passed" | "failed";
type ReportSortKey = "latest" | "afterAcc" | "uplift";

export function ReportsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { pushToast } = useToast();

  const [items, setItems] = useState<Report[]>([]);
  const [totalReports, setTotalReports] = useState(0);
  const [pageSize, setPageSize] = useState(20);
  const [pageOffset, setPageOffset] = useState(0);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Report | null>(null);
  const [batchDeleteOpen, setBatchDeleteOpen] = useState(false);
  const [deletingBatch, setDeletingBatch] = useState(false);
  const [batchTagText, setBatchTagText] = useState("");
  const [applyingBatchTag, setApplyingBatchTag] = useState(false);

  const [keyword, setKeyword] = useState(() => searchParams.get("q") ?? "");
  const [platformFilter, setPlatformFilter] = useState("");
  const [datasetFilter, setDatasetFilter] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");
  const [gateFilter, setGateFilter] = useState<GateFilter>("all");
  const [tagFilter, setTagFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<ReportSortKey>("latest");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exportingBundle, setExportingBundle] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const load = useCallback(
    async (offset = pageOffset, limit = pageSize, q = keyword) => {
      setLoading(true);
      try {
        const [rptRes, dsRes] = await Promise.all([
          listReports({
            limit,
            offset,
            ...(q.trim() ? { q: q.trim() } : {}),
          }),
          listDatasets({ limit: 200 }),
        ]);
        setItems(rptRes.items ?? []);
        setTotalReports(rptRes.total ?? rptRes.items?.length ?? 0);
        setDatasets(dsRes.items ?? []);
        setError(null);
      } catch (err) {
        setError(extractApiError(err));
      } finally {
        setLoading(false);
      }
    },
    [keyword, pageOffset, pageSize],
  );

  useEffect(() => {
    void load(pageOffset, pageSize, keyword);
  }, [load, pageOffset, pageSize, keyword]);

  const platformOptions = useMemo<readonly SelectOption[]>(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      const id = item.platformId || item.platformName;
      if (id && item.platformName) {
        map.set(id, item.platformName);
      }
    }
    return [
      { label: t("reports.allPlatforms"), muted: true, value: "" },
      ...Array.from(map.entries()).map(([value, label]) => ({
        label,
        value,
      })),
    ];
  }, [items, t]);

  const datasetOptions = useMemo<readonly SelectOption[]>(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      const id = item.datasetId || item.datasetName;
      if (id && item.datasetName) {
        map.set(id, item.datasetName);
      }
    }
    return [
      { label: t("reports.allDatasets"), muted: true, value: "" },
      ...Array.from(map.entries()).map(([value, label]) => ({
        label,
        value,
      })),
    ];
  }, [items, t]);

  const tagCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of items) {
      for (const tg of r.tags ?? []) {
        const clean = tg.trim();
        if (clean) map.set(clean, (map.get(clean) ?? 0) + 1);
      }
    }
    return [...map.entries()].sort(
      (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
    );
  }, [items]);

  const hasAnyGate = useMemo(
    () => items.some((r) => r.gateResult?.configured),
    [items],
  );

  const filteredItems = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    const list = items.filter((r) => {
      const platKey = r.platformId || r.platformName || "";
      if (platformFilter && platKey !== platformFilter) {
        return false;
      }
      const dsKey = r.datasetId || r.datasetName || "";
      if (datasetFilter && dsKey !== datasetFilter) {
        return false;
      }
      const src = r.sourceType ?? "evaluation";
      if (sourceFilter !== "all" && src !== sourceFilter) return false;
      if (
        gateFilter === "passed" &&
        !(r.gateResult?.configured && r.gateResult.passed)
      ) {
        return false;
      }
      if (
        gateFilter === "failed" &&
        !(r.gateResult?.configured && !r.gateResult.passed)
      ) {
        return false;
      }
      if (tagFilter !== "all" && !(r.tags ?? []).includes(tagFilter)) {
        return false;
      }
      if (!q) return true;
      return (
        (r.name ?? "").toLowerCase().includes(q) ||
        (r.platformName ?? "").toLowerCase().includes(q) ||
        (r.datasetName ?? "").toLowerCase().includes(q) ||
        (r.tags ?? []).some((tg) => tg.toLowerCase().includes(q))
      );
    });

    return [...list].sort((a, b) => {
      if (sortBy === "afterAcc") {
        return (
          (b.summary?.afterAccuracy ?? 0) - (a.summary?.afterAccuracy ?? 0)
        );
      }
      if (sortBy === "uplift") {
        return (
          (b.summary?.accuracyDelta ?? 0) - (a.summary?.accuracyDelta ?? 0)
        );
      }
      return (b.updatedAt ?? "").localeCompare(a.updatedAt ?? "");
    });
  }, [
    datasetFilter,
    gateFilter,
    items,
    keyword,
    platformFilter,
    sortBy,
    sourceFilter,
    tagFilter,
  ]);

  const hasActiveFilters = Boolean(
    keyword.trim() ||
      platformFilter ||
      datasetFilter ||
      sourceFilter !== "all" ||
      gateFilter !== "all" ||
      tagFilter !== "all",
  );

  const clearFilters = () => {
    setKeyword("");
    setPlatformFilter("");
    setDatasetFilter("");
    setSourceFilter("all");
    setGateFilter("all");
    setTagFilter("all");
    setPageOffset(0);
  };

  const toggleSelect = (reportId: string) => {
    setSelectedIds((prev) =>
      prev.includes(reportId)
        ? prev.filter((id) => id !== reportId)
        : [...prev, reportId],
    );
  };

  const handleSelectSameDataset = () => {
    if (selectedIds.length === 0) return;
    const first = items.find((r) => r.id === selectedIds[0]);
    if (!first) return;
    const matching = filteredItems
      .filter(
        (r) =>
          r.id &&
          ((first.datasetId &&
            first.datasetId !== "ds_imported" &&
            first.datasetId !== "ds_adhoc" &&
            r.datasetId === first.datasetId) ||
            r.datasetName === first.datasetName),
      )
      .slice(0, 6)
      .map((r) => r.id!);
    setSelectedIds(matching);
  };

  const handleGoCompare = (ids = selectedIds) => {
    const targetIds = ids.slice(0, 6);
    if (targetIds.length < 2) {
      if (filteredItems.length >= 2) {
        const autoPair = filteredItems
          .slice(0, 2)
          .map((r) => r.id!)
          .filter(Boolean);
        navigate(
          `/reports/compare?ids=${encodeURIComponent(autoPair.join(","))}`,
        );
      } else {
        navigate("/reports/compare");
      }
      return;
    }
    navigate(`/reports/compare?ids=${encodeURIComponent(targetIds.join(","))}`);
  };

  const handleBatchExport = async () => {
    if (selectedIds.length === 0 || exportingBundle) return;
    setExportingBundle(true);
    setError(null);
    try {
      const bundle = await exportReportBundle({
        reportIds: selectedIds.slice(0, 50),
      });
      downloadTextFile(
        `ontology-evaluation-reports-${bundle.reportCount ?? selectedIds.length}.bundle.json`,
        JSON.stringify(bundle, null, 2),
        "application/json;charset=utf-8",
      );
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setExportingBundle(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget?.id) return;
    try {
      await deleteReport(deleteTarget.id);
      setSelectedIds((prev) => prev.filter((id) => id !== deleteTarget.id));
      setDeleteTarget(null);
      pushToast(t("common.deleted"), "success");
      await load();
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  const confirmBatchDelete = async () => {
    if (selectedIds.length === 0 || deletingBatch) return;
    setDeletingBatch(true);
    setError(null);
    try {
      const res = await batchDeleteReports({ reportIds: selectedIds });
      setBatchDeleteOpen(false);
      setSelectedIds([]);
      pushToast(`${res.deletedCount ?? 0} ${t("common.deleted")}`, "success");
      await load(0, pageSize, keyword);
      setPageOffset(0);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setDeletingBatch(false);
    }
  };

  const handleBatchAddTag = async () => {
    const cleanTag = batchTagText.trim().replace(/^#+/, "");
    if (!cleanTag || selectedIds.length === 0 || applyingBatchTag) return;
    setApplyingBatchTag(true);
    setError(null);
    try {
      await Promise.all(
        selectedIds.map(async (id) => {
          const found = items.find((r) => r.id === id);
          const merged = Array.from(
            new Set([...(found?.tags ?? []), cleanTag]),
          ).slice(0, 12);
          await updateReport(id, { tags: merged });
        }),
      );
      setBatchTagText("");
      pushToast(
        t("reports.batchTagAppliedToast", {
          count: selectedIds.length,
          tag: cleanTag,
        }),
        "success",
      );
      await load(pageOffset, pageSize, keyword);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setApplyingBatchTag(false);
    }
  };

  const handleImported = (imported: Report[]) => {
    setImportOpen(false);
    if (imported.length === 1 && imported[0]?.id) {
      navigate(`/reports/${imported[0].id}`);
      return;
    }
    void load();
  };

  return (
    <div className="reports-page">
      <ErrorAlert message={error} />

      <ReportsSelectionBar
        applyingBatchTag={applyingBatchTag}
        batchTagText={batchTagText}
        deletingBatch={deletingBatch}
        exportingBundle={exportingBundle}
        items={items}
        onBatchAddTag={() => void handleBatchAddTag()}
        onBatchExport={() => void handleBatchExport()}
        onBatchTagTextChange={setBatchTagText}
        onClearSelection={() => setSelectedIds([])}
        onGoCompare={handleGoCompare}
        onOpenBatchDelete={() => setBatchDeleteOpen(true)}
        onSelectSameDataset={handleSelectSameDataset}
        selectedIds={selectedIds}
      />

      <div className="reports-toolbar">
        <div className="reports-toolbar-left">
          <div className="reports-search">
            <Search
              aria-hidden="true"
              className="reports-search-icon"
              size={14}
            />
            <input
              aria-label={t("reports.searchPlaceholder")}
              className="reports-search-input"
              onChange={(event) => {
                setKeyword(event.target.value);
                setPageOffset(0);
              }}
              placeholder={t("reports.searchPlaceholder")}
              type="search"
              value={keyword}
            />
          </div>

          <div className="reports-filter-select">
            <Select
              id="reports-platform-filter"
              onChange={setPlatformFilter}
              options={platformOptions}
              value={platformFilter}
            />
          </div>

          <div className="reports-filter-select">
            <Select
              id="reports-dataset-filter"
              onChange={setDatasetFilter}
              options={datasetOptions}
              value={datasetFilter}
            />
          </div>

          <select
            aria-label={t("reports.sourceCol")}
            className="oe-select"
            onChange={(e) => setSourceFilter(e.target.value as SourceFilter)}
            style={{ width: "auto", height: 36, padding: "0 10px" }}
            value={sourceFilter}
          >
            <option value="all">{t("reports.sourceFilterAll")}</option>
            <option value="evaluation">{t("reportSources.evaluation")}</option>
            <option value="imported">{t("reportSources.imported")}</option>
            <option value="mcp">{t("reportSources.mcp")}</option>
          </select>

          {hasAnyGate && (
            <select
              aria-label={t("evaluations.qualityGateTitle")}
              className="oe-select"
              onChange={(e) => setGateFilter(e.target.value as GateFilter)}
              style={{ width: "auto", height: 36, padding: "0 10px" }}
              value={gateFilter}
            >
              <option value="all">{t("reports.gateFilterAll")}</option>
              <option value="passed">{t("evaluations.gatePass")}</option>
              <option value="failed">{t("evaluations.gateFail")}</option>
            </select>
          )}

          <select
            aria-label={t("reports.sortAriaLabel")}
            className="oe-select"
            onChange={(e) => setSortBy(e.target.value as ReportSortKey)}
            style={{ width: "auto", height: 36, padding: "0 10px" }}
            value={sortBy}
          >
            <option value="latest">{t("reports.sortLatest")}</option>
            <option value="afterAcc">{t("reports.sortAfterAcc")}</option>
            <option value="uplift">{t("reports.sortUplift")}</option>
          </select>

          {hasActiveFilters && (
            <button
              className="reports-btn reports-btn-secondary"
              onClick={clearFilters}
              type="button"
            >
              {t("reports.clearFilters")}
            </button>
          )}
        </div>

        <div className="reports-toolbar-right">
          <span className="reports-count">
            {t("reports.count", { count: filteredItems.length })}
          </span>
          {items.length >= 2 && (
            <button
              className="reports-btn reports-btn-secondary"
              onClick={() => handleGoCompare()}
              type="button"
            >
              <GitCompare aria-hidden="true" size={14} />
              <span>
                {selectedIds.length >= 2
                  ? t("reports.compareWithCountBtn", {
                      count: Math.min(6, selectedIds.length),
                    })
                  : t("reports.compareBtn")}
              </span>
            </button>
          )}
          <button
            className="reports-btn reports-btn-primary"
            onClick={() => setImportOpen(true)}
            type="button"
          >
            <Upload aria-hidden="true" size={14} />
            <span>{t("reports.importBtn")}</span>
          </button>
        </div>
      </div>

      {tagCounts.length > 0 && (
        <div className="oe-inline-row" style={{ flexWrap: "wrap", gap: 6 }}>
          <button
            className={
              tagFilter === "all"
                ? "oe-btn oe-btn-sm oe-btn-primary"
                : "oe-btn oe-btn-sm"
            }
            onClick={() => setTagFilter("all")}
            type="button"
          >
            # {t("reports.sourceFilterAll")}
          </button>
          {tagCounts.map(([tg, cnt]) => (
            <button
              className={
                tagFilter === tg
                  ? "oe-btn oe-btn-sm oe-btn-primary"
                  : "oe-btn oe-btn-sm"
              }
              key={tg}
              onClick={() => setTagFilter(tagFilter === tg ? "all" : tg)}
              type="button"
            >
              #{tg} ({cnt})
            </button>
          ))}
        </div>
      )}

      {loading ? (
        <div className="reports-empty">
          <span>{t("common.loading")}</span>
        </div>
      ) : items.length === 0 ? (
        <div className="reports-empty">
          <FileCheck aria-hidden="true" size={20} />
          <span>{t("reports.empty")}</span>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="reports-empty">
          <span>{t("reports.filterEmpty")}</span>
          {hasActiveFilters && (
            <button
              className="reports-btn reports-btn-secondary"
              onClick={clearFilters}
              type="button"
            >
              {t("reports.clearFilters")}
            </button>
          )}
        </div>
      ) : (
        <ReportsTable
          filteredItems={filteredItems}
          onRequestDelete={setDeleteTarget}
          onToggleSelect={toggleSelect}
          onToggleSelectAllVisible={() => {
            const visibleIds = filteredItems
              .map((r) => r.id)
              .filter((id): id is string => Boolean(id));
            const allChecked =
              visibleIds.length > 0 &&
              visibleIds.every((id) => selectedIds.includes(id));
            if (allChecked) {
              const visSet = new Set(visibleIds);
              setSelectedIds((prev) => prev.filter((id) => !visSet.has(id)));
            } else {
              setSelectedIds((prev) =>
                Array.from(new Set([...prev, ...visibleIds])),
              );
            }
          }}
          selectedIds={selectedIds}
          totalItemCount={items.length}
        />
      )}

      {totalReports > 0 && (
        <div
          className="oe-inline-row"
          style={{
            justifyContent: "space-between",
            paddingTop: 12,
            borderTop: "1px solid var(--border-subtle)",
          }}
        >
          <span className="oe-muted" style={{ fontSize: 12.5 }}>
            {pageOffset + 1}–{Math.min(pageOffset + items.length, totalReports)}{" "}
            / {totalReports}
          </span>
          <div className="oe-inline-row">
            <select
              aria-label={t("common.pageSizeLabel")}
              className="oe-select"
              onChange={(e) => {
                setPageSize(Number(e.target.value) || 20);
                setPageOffset(0);
              }}
              style={{ width: "auto", height: 30, padding: "0 8px" }}
              value={pageSize}
            >
              <option value={20}>{t("common.perPage", { count: 20 })}</option>
              <option value={50}>{t("common.perPage", { count: 50 })}</option>
              <option value={100}>{t("common.perPage", { count: 100 })}</option>
            </select>
            <button
              className="oe-btn oe-btn-sm"
              disabled={pageOffset === 0 || loading}
              onClick={() =>
                setPageOffset((prev) => Math.max(0, prev - pageSize))
              }
              type="button"
            >
              {t("common.prevPage")}
            </button>
            <button
              className="oe-btn oe-btn-sm"
              disabled={pageOffset + pageSize >= totalReports || loading}
              onClick={() => setPageOffset((prev) => prev + pageSize)}
              type="button"
            >
              {t("common.nextPage")}
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        message={t("reports.deleteConfirm", { name: deleteTarget?.name ?? "" })}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
        open={Boolean(deleteTarget)}
        title={t("reports.deleteAction")}
      />

      <ConfirmDialog
        message={t("reports.batchDeleteConfirm", { count: selectedIds.length })}
        onCancel={() => setBatchDeleteOpen(false)}
        onConfirm={confirmBatchDelete}
        open={batchDeleteOpen}
        title={t("common.delete")}
      />

      <ImportReportModal
        datasets={datasets}
        onClose={() => setImportOpen(false)}
        onImported={handleImported}
        open={importOpen}
      />
    </div>
  );
}
