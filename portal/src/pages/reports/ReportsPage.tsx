import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from "react";
import {
  ApiError,
  deleteReport,
  listReports,
} from "@ontology-evaluation/api/client";
import type { Report } from "@ontology-evaluation/api/types";
import { Database, FileCheck, Search, Server, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { Select, type SelectOption } from "@/components/select/Select";
import { formatTimestamp } from "@/pages/datasets/dataset-utils";
import "./ReportsPage.css";

function extractReportApiError(error: unknown, fallback: string): string {
  if (
    error instanceof ApiError &&
    error.data &&
    typeof error.data === "object" &&
    "message" in error.data &&
    typeof error.data.message === "string"
  ) {
    return error.data.message;
  }
  return fallback;
}

export function ReportsPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  const [items, setItems] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState("");
  const [platformFilter, setPlatformFilter] = useState("");
  const [datasetFilter, setDatasetFilter] = useState("");

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await listReports({ limit: 200 });
      setItems(page.items ?? []);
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

  const hasActiveFilters = Boolean(
    keyword.trim() || platformFilter || datasetFilter,
  );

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

        <span className="reports-count">
          {!loading ? t("reports.count", { count: filteredItems.length }) : ""}
        </span>
      </div>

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
                <th>{t("reports.colName")}</th>
                <th>{t("reports.colPlatform")}</th>
                <th>{t("reports.colDataset")}</th>
                <th className="is-created">{t("reports.colCreatedAt")}</th>
                <th className="is-actions">{t("reports.colActions")}</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map((report) => (
                <tr
                  className="reports-row"
                  key={report.id}
                  onClick={() => {
                    if (report.id) {
                      navigate(`/reports/${report.id}`);
                    }
                  }}
                  onKeyDown={(event) => handleRowKeyDown(event, report.id)}
                  tabIndex={0}
                >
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
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
