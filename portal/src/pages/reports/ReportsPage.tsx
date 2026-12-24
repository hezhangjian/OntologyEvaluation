import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
} from "react";
import {
  deleteReport,
  exportReport,
  exportReports,
  listReports,
} from "@ontology-evaluation/api/client";
import type { ImportReportsResp, Report } from "@ontology-evaluation/api/types";
import {
  Columns3,
  Database,
  Download,
  FileArchive,
  FileCheck,
  Search,
  Server,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { Select, type SelectOption } from "@/components/select/Select";
import { formatTimestamp } from "@/pages/datasets/dataset-utils";
import { ReportImportModal } from "./ReportImportModal";
import {
  buildReportComparePath,
  buildReportExportFileName,
  buildReportsArchiveFileName,
  extractReportApiError,
  serializeReportSnapshotJson,
  triggerBlobDownload,
} from "./report-utils";
import "./ReportsPage.css";

export function ReportsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  const [items, setItems] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [keyword, setKeyword] = useState("");
  const [platformFilter, setPlatformFilter] = useState("");
  const [datasetFilter, setDatasetFilter] = useState("");

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [exportingSingleId, setExportingSingleId] = useState<string | null>(
    null,
  );
  const [exportingBatch, setExportingBatch] = useState(false);
  const [importOpen, setImportOpen] = useState(false);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await listReports({ limit: 200 });
      const loadedItems = page.items ?? [];
      setItems(loadedItems);
      const validIds = new Set(
        loadedItems
          .map((item) => item.id)
          .filter((id): id is string => Boolean(id)),
      );
      setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
    } catch (err) {
      setError(extractReportApiError(err, t("reports.loadError")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const platformOptions = useMemo<readonly SelectOption[]>(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      if (item.platformId && item.platformName) {
        map.set(item.platformId, item.platformName);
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
      if (item.datasetId && item.datasetName) {
        map.set(item.datasetId, item.datasetName);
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

  const filteredItems = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    return items.filter((item) => {
      if (platformFilter && item.platformId !== platformFilter) {
        return false;
      }
      if (datasetFilter && item.datasetId !== datasetFilter) {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = [
        item.name ?? "",
        item.evaluationName ?? "",
        item.platformName ?? "",
        item.datasetName ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [datasetFilter, items, keyword, platformFilter]);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const visibleReportIds = useMemo(
    () =>
      filteredItems
        .map((item) => item.id)
        .filter((id): id is string => Boolean(id)),
    [filteredItems],
  );

  const allVisibleSelected =
    visibleReportIds.length > 0 &&
    visibleReportIds.every((id) => selectedIdSet.has(id));
  const someVisibleSelected =
    !allVisibleSelected &&
    visibleReportIds.some((id) => selectedIdSet.has(id));

  const hasActiveFilters = Boolean(
    keyword.trim() || platformFilter || datasetFilter,
  );

  const toggleSelectOne = (reportId: string) => {
    setSelectedIds((prev) =>
      prev.includes(reportId)
        ? prev.filter((id) => id !== reportId)
        : [...prev, reportId],
    );
  };

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleReportIds);
      setSelectedIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedIds((prev) => {
        const merged = new Set(prev);
        for (const id of visibleReportIds) {
          merged.add(id);
        }
        return Array.from(merged);
      });
    }
  };

  const handleExportOne = async (report: Report) => {
    if (!report.id || exportingSingleId) {
      return;
    }
    setExportingSingleId(report.id);
    setError(null);
    try {
      const snapshot = await exportReport(report.id);
      const blob = new Blob([serializeReportSnapshotJson(snapshot)], {
        type: "application/json;charset=utf-8",
      });
      triggerBlobDownload(buildReportExportFileName(report), blob);
    } catch (err) {
      setError(extractReportApiError(err, t("reports.exportError")));
    } finally {
      setExportingSingleId(null);
    }
  };

  const handleExportSelectedZip = async () => {
    if (selectedIds.length === 0 || exportingBatch) {
      return;
    }
    setExportingBatch(true);
    setError(null);
    try {
      const zipBlob = await exportReports({ reportIds: selectedIds });
      triggerBlobDownload(buildReportsArchiveFileName(), zipBlob);
    } catch (err) {
      setError(extractReportApiError(err, t("reports.exportError")));
    } finally {
      setExportingBatch(false);
    }
  };

  const handleImported = async (result: ImportReportsResp) => {
    setImportOpen(false);
    const count = result.importedCount ?? result.items?.length ?? 0;
    setNotice(t("reports.importSuccess", { count }));
    await loadReports();
  };

  const handleDelete = async (report: Report) => {
    if (
      !report.id ||
      !window.confirm(
        t("reports.deleteConfirm", { name: report.name ?? report.id }),
      )
    ) {
      return;
    }

    setError(null);
    setNotice(null);
    try {
      await deleteReport(report.id);
      await loadReports();
    } catch (err) {
      setError(extractReportApiError(err, t("reports.deleteError")));
    }
  };

  const clearFilters = () => {
    setKeyword("");
    setPlatformFilter("");
    setDatasetFilter("");
  };

  const handleRowKeyDown = (
    event: KeyboardEvent<HTMLTableRowElement>,
    reportId?: string,
  ) => {
    if (!reportId || event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      navigate(`/reports/${reportId}`);
    }
  };

  return (
    <div className="reports-page">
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
              onChange={(event) => setKeyword(event.target.value)}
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
          {selectedIds.length > 0 ? (
            <>
              <span className="reports-selected-summary">
                {t("reports.selectedCount", { count: selectedIds.length })}
              </span>
              <button
                className="reports-btn reports-btn-secondary"
                onClick={() => setSelectedIds([])}
                type="button"
              >
                {t("reports.clearSelection")}
              </button>
              <button
                className="reports-btn reports-btn-secondary"
                disabled={selectedIds.length < 2}
                onClick={() => navigate(buildReportComparePath(selectedIds))}
                title={
                  selectedIds.length < 2
                    ? t("reports.compareSelectAtLeastTwo")
                    : undefined
                }
                type="button"
              >
                <Columns3 aria-hidden="true" size={14} />
                <span>
                  {t("reports.compareSelected", { count: selectedIds.length })}
                </span>
              </button>
              <button
                className="reports-btn reports-btn-secondary"
                disabled={exportingBatch}
                onClick={() => void handleExportSelectedZip()}
                type="button"
              >
                <FileArchive aria-hidden="true" size={14} />
                <span>
                  {exportingBatch
                    ? t("reports.exporting")
                    : t("reports.exportSelectedZip", {
                        count: selectedIds.length,
                      })}
                </span>
              </button>
            </>
          ) : (
            !loading && (
              <span className="reports-count">
                {t("reports.count", { count: filteredItems.length })}
              </span>
            )
          )}

          <button
            className="reports-btn reports-btn-primary"
            onClick={() => {
              setNotice(null);
              setImportOpen(true);
            }}
            type="button"
          >
            <Upload aria-hidden="true" size={14} />
            <span>{t("reports.importAction")}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="reports-notice" role="status">
          <span>{notice}</span>
          <button
            aria-label={t("reports.dismissNotice")}
            className="reports-icon-btn"
            onClick={() => setNotice(null)}
            type="button"
          >
            <X aria-hidden="true" size={14} />
          </button>
        </div>
      )}

      {error && (
        <div className="reports-error" role="alert">
          <span>{error}</span>
          <button
            className="reports-btn reports-btn-secondary"
            onClick={() => void loadReports()}
            type="button"
          >
            {t("reports.retry")}
          </button>
        </div>
      )}

      {loading ? (
        <div className="reports-state">{t("reports.loading")}</div>
      ) : items.length === 0 ? (
        <div className="reports-empty">
          <FileCheck aria-hidden="true" size={20} />
          <span>{t("reports.empty")}</span>
          <button
            className="reports-btn reports-btn-secondary"
            onClick={() => setImportOpen(true)}
            type="button"
          >
            <Upload aria-hidden="true" size={14} />
            <span>{t("reports.importAction")}</span>
          </button>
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
        <div className="reports-table-wrap">
          <table className="reports-table">
            <thead>
              <tr>
                <th className="is-select">
                  <input
                    aria-label={t("reports.selectAll")}
                    checked={allVisibleSelected}
                    className="reports-checkbox"
                    onChange={toggleSelectAllVisible}
                    ref={(el) => {
                      if (el) {
                        el.indeterminate = someVisibleSelected;
                      }
                    }}
                    type="checkbox"
                  />
                </th>
                <th>{t("reports.colName")}</th>
                <th>{t("reports.colPlatform")}</th>
                <th>{t("reports.colDataset")}</th>
                <th className="is-created">{t("reports.colCreatedAt")}</th>
                <th className="is-actions">{t("reports.colActions")}</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map((report) => {
                const isSelected = Boolean(
                  report.id && selectedIdSet.has(report.id),
                );
                return (
                  <tr
                    className={`reports-row${isSelected ? " is-selected" : ""}`}
                    key={report.id}
                    onClick={() => {
                      if (report.id) {
                        navigate(`/reports/${report.id}`);
                      }
                    }}
                    onKeyDown={(event) => handleRowKeyDown(event, report.id)}
                    tabIndex={0}
                  >
                    <td
                      className="is-select"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {report.id && (
                        <input
                          aria-label={t("reports.selectReport", {
                            name: report.name ?? report.id,
                          })}
                          checked={isSelected}
                          className="reports-checkbox"
                          onChange={() => toggleSelectOne(report.id!)}
                          type="checkbox"
                        />
                      )}
                    </td>

                    <td>
                      <div className="reports-name-cell">
                        <span className="reports-row-icon">
                          <FileCheck aria-hidden="true" size={14} />
                        </span>
                        <div className="reports-name-meta">
                          <Link
                            className="reports-name"
                            onClick={(event) => event.stopPropagation()}
                            title={report.name}
                            to={`/reports/${report.id}`}
                          >
                            {report.name}
                          </Link>
                          {report.evaluationName && (
                            <span
                              className="reports-sub"
                              title={report.evaluationName}
                            >
                              {report.evaluationName}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>

                    <td>
                      <div className="reports-platform-cell">
                        <span className="reports-platform-pill">
                          <Server aria-hidden="true" size={12} />
                          <span>{report.platformName}</span>
                        </span>
                        {report.connectorId && (
                          <span className="reports-connector-tag">
                            {report.connectorId}
                          </span>
                        )}
                      </div>
                    </td>

                    <td>
                      <span className="reports-dataset-name">
                        <Database aria-hidden="true" size={13} />
                        <span>{report.datasetName}</span>
                      </span>
                    </td>

                    <td className="is-created">
                      <span className="reports-cell-muted">
                        {formatTimestamp(report.createdAt, i18n.language)}
                      </span>
                    </td>

                    <td
                      className="is-actions"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <div className="reports-row-actions">
                        <button
                          aria-label={t("reports.exportJsonAction")}
                          className="reports-icon-btn"
                          disabled={exportingSingleId === report.id}
                          onClick={() => void handleExportOne(report)}
                          title={t("reports.exportJsonAction")}
                          type="button"
                        >
                          <Download aria-hidden="true" size={14} />
                        </button>
                        <button
                          aria-label={t("reports.deleteAction")}
                          className="reports-icon-btn is-danger"
                          onClick={() => void handleDelete(report)}
                          title={t("reports.deleteAction")}
                          type="button"
                        >
                          <Trash2 aria-hidden="true" size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ReportImportModal
        onClose={() => setImportOpen(false)}
        onImported={(result) => void handleImported(result)}
        open={importOpen}
      />
    </div>
  );
}
