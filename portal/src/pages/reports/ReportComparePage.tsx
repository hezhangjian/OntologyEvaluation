import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, getReport, listReports } from "@ontology-evaluation/api/client";
import type { Report } from "@ontology-evaluation/api/types";
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Clock,
  Columns3,
  Database,
  Server,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router";
import { usePageBreadcrumbs } from "@/components/app-header/BreadcrumbContext";
import { Select, type SelectOption } from "@/components/select/Select";
import { formatTimestamp } from "@/pages/datasets/dataset-utils";
import {
  areRowValuesDifferent,
  extractReportApiError,
  moveArrayItem,
  parseCompareReportIds,
} from "./report-utils";
import "./ReportsPage.css";

interface CompareAttributeRow {
  readonly key: string;
  readonly label: string;
  readonly trackDiff?: boolean;
  readonly getComparableValue: (report: Report) => string;
  readonly renderCell: (report: Report) => ReactNode;
}

export function ReportComparePage() {
  const { t, i18n } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();

  const breadcrumbs = useMemo(
    () => [
      { label: t("nav.reports"), href: "/reports" },
      { label: t("reports.compareBreadcrumb") },
    ],
    [t],
  );
  usePageBreadcrumbs(breadcrumbs);

  const compareIds = useMemo(
    () => parseCompareReportIds(searchParams.get("ids")),
    [searchParams],
  );

  const [reportMap, setReportMap] = useState<ReadonlyMap<string, Report>>(
    () => new Map(),
  );
  const [missingIds, setMissingIds] = useState<string[]>([]);
  const [catalog, setCatalog] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const updateCompareIds = useCallback(
    (nextIds: readonly string[]) => {
      const cleaned = parseCompareReportIds(nextIds.join(","));
      if (cleaned.length === 0) {
        setSearchParams({}, { replace: true });
      } else {
        setSearchParams({ ids: cleaned.join(",") }, { replace: true });
      }
    },
    [setSearchParams],
  );

  const loadComparisonData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [catalogPage, ...fetchedResults] = await Promise.all([
        listReports({ limit: 200 }),
        ...compareIds.map(async (id) => {
          try {
            const report = await getReport(id);
            return { id, report, missing: false as const };
          } catch (err) {
            if (err instanceof ApiError && err.status === 404) {
              return { id, report: null, missing: true as const };
            }
            throw err;
          }
        }),
      ]);

      const nextCatalog = catalogPage.items ?? [];
      const nextMap = new Map<string, Report>();
      for (const item of nextCatalog) {
        if (item.id) {
          nextMap.set(item.id, item);
        }
      }

      const nextMissing: string[] = [];
      for (const entry of fetchedResults) {
        if (entry.missing) {
          nextMissing.push(entry.id);
        } else if (entry.report?.id) {
          nextMap.set(entry.report.id, entry.report);
        }
      }

      setCatalog(nextCatalog);
      setReportMap(nextMap);
      setMissingIds(nextMissing);
    } catch (err) {
      setError(extractReportApiError(err, t("reports.compareLoadError")));
    } finally {
      setLoading(false);
    }
  }, [compareIds, t]);

  useEffect(() => {
    void loadComparisonData();
  }, [loadComparisonData]);

  const columns = useMemo<Report[]>(() => {
    const resolved: Report[] = [];
    for (const id of compareIds) {
      const found = reportMap.get(id);
      if (found) {
        resolved.push(found);
      }
    }
    return resolved;
  }, [compareIds, reportMap]);

  const compareIdSet = useMemo(() => new Set(compareIds), [compareIds]);

  const addReportOptions = useMemo<readonly SelectOption[]>(() => {
    const available = catalog.filter(
      (item): item is Report & { id: string } =>
        Boolean(item.id) && !compareIdSet.has(item.id!),
    );
    return [
      {
        label:
          available.length > 0
            ? t("reports.compareAddPlaceholder")
            : t("reports.compareNoMoreReports"),
        muted: true,
        value: "",
      },
      ...available.map((item) => ({
        label: `${item.name ?? item.id} (${item.platformName ?? "-"})`,
        value: item.id,
      })),
    ];
  }, [catalog, compareIdSet, t]);

  const hasAvailableToAdd = addReportOptions.length > 1;

  const handleAddColumn = (reportId: string) => {
    if (!reportId) return;
    updateCompareIds([...compareIds, reportId]);
  };

  const handleRemoveColumn = (reportId: string) => {
    updateCompareIds(compareIds.filter((id) => id !== reportId));
  };

  const handleMoveColumn = (reportId: string, delta: -1 | 1) => {
    const activeIds = columns
      .map((col) => col.id)
      .filter((id): id is string => Boolean(id));
    const currentIndex = activeIds.indexOf(reportId);
    if (currentIndex < 0) return;
    const reordered = moveArrayItem(activeIds, currentIndex, currentIndex + delta);
    updateCompareIds(reordered);
  };

  const attributeRows = useMemo<readonly CompareAttributeRow[]>(
    () => [
      {
        key: "platform",
        label: t("reports.platformLabel"),
        getComparableValue: (report) =>
          `${report.platformId ?? ""}::${report.platformName ?? ""}`,
        renderCell: (report) => (
          <Link className="report-compare-link" to="/platforms">
            <Server aria-hidden="true" size={14} />
            <span>{report.platformName || "—"}</span>
          </Link>
        ),
      },
      {
        key: "connector",
        label: t("reports.connectorLabel"),
        getComparableValue: (report) => report.connectorId ?? "",
        renderCell: (report) =>
          report.connectorId ? (
            <span className="reports-connector-tag">{report.connectorId}</span>
          ) : (
            <span className="reports-cell-muted">—</span>
          ),
      },
      {
        key: "dataset",
        label: t("reports.datasetLabel"),
        getComparableValue: (report) =>
          `${report.datasetId ?? ""}::${report.datasetName ?? ""}`,
        renderCell: (report) =>
          report.datasetId ? (
            <Link
              className="report-compare-link"
              to={`/datasets/${report.datasetId}`}
            >
              <Database aria-hidden="true" size={14} />
              <span>{report.datasetName || report.datasetId}</span>
            </Link>
          ) : (
            <span>{report.datasetName || "—"}</span>
          ),
      },
      {
        key: "sourceTask",
        label: t("reports.sourceTaskFieldLabel"),
        getComparableValue: (report) => report.evaluationName ?? "",
        renderCell: (report) =>
          report.evaluationName ? (
            <span>{report.evaluationName}</span>
          ) : (
            <span className="reports-cell-muted">—</span>
          ),
      },
      {
        key: "createdAt",
        label: t("reports.createdAtLabel"),
        trackDiff: false,
        getComparableValue: (report) => report.createdAt ?? "",
        renderCell: (report) => (
          <span className="report-compare-time">
            <Clock aria-hidden="true" size={13} />
            <span>{formatTimestamp(report.createdAt, i18n.language)}</span>
          </span>
        ),
      },
    ],
    [i18n.language, t],
  );

  return (
    <div className="reports-page">
      <div className="report-compare-header">
        <div className="report-detail-identity">
          <span className="report-detail-icon">
            <Columns3 aria-hidden="true" size={18} />
          </span>
          <div className="report-detail-titles">
            <h1 className="report-detail-title">{t("reports.compareTitle")}</h1>
            <p className="report-detail-sub">
              {t("reports.compareSubtitle", { count: columns.length })}
            </p>
          </div>
        </div>

        <div className="report-compare-controls">
          <div className="report-compare-add-select">
            <Select
              disabled={loading || !hasAvailableToAdd}
              id="report-compare-add-select"
              onChange={handleAddColumn}
              options={addReportOptions}
              value=""
            />
          </div>

          <Link className="reports-btn reports-btn-secondary" to="/reports">
            <ArrowLeft aria-hidden="true" size={14} />
            <span>{t("reports.backToList")}</span>
          </Link>
        </div>
      </div>

      {error && (
        <div className="reports-error" role="alert">
          <span>{error}</span>
          <button
            className="reports-btn reports-btn-secondary"
            onClick={() => void loadComparisonData()}
            type="button"
          >
            {t("reports.retry")}
          </button>
        </div>
      )}

      {!loading && missingIds.length > 0 && (
        <div className="reports-notice" role="status">
          <span>
            {t("reports.compareMissingNotice", {
              ids: missingIds.join(", "),
            })}
          </span>
          <button
            aria-label={t("reports.dismissNotice")}
            className="reports-icon-btn"
            onClick={() =>
              updateCompareIds(
                compareIds.filter((id) => !missingIds.includes(id)),
              )
            }
            type="button"
          >
            <X aria-hidden="true" size={14} />
          </button>
        </div>
      )}

      {loading && columns.length === 0 ? (
        <div className="reports-state">{t("reports.compareLoading")}</div>
      ) : columns.length === 0 ? (
        <div className="reports-empty">
          <Columns3 aria-hidden="true" size={20} />
          <span>{t("reports.compareEmpty")}</span>
          <Link className="reports-btn reports-btn-secondary" to="/reports">
            <ArrowLeft aria-hidden="true" size={14} />
            <span>{t("reports.backToList")}</span>
          </Link>
        </div>
      ) : (
        <div className="report-compare-table-wrap">
          <table className="report-compare-table">
            <thead>
              <tr>
                <th className="is-field">
                  {t("reports.compareAttributeHeader", {
                    count: columns.length,
                  })}
                </th>
                {columns.map((report, index) => (
                  <th className="is-report-col" key={report.id}>
                    <div className="report-compare-col-header">
                      <div className="report-compare-col-titles">
                        <Link
                          className="report-compare-col-name"
                          title={report.name}
                          to={`/reports/${report.id}`}
                        >
                          {report.name}
                        </Link>
                        <span className="report-compare-col-id">
                          {report.id}
                        </span>
                      </div>

                      <div className="report-compare-col-actions">
                        {columns.length > 1 && (
                          <>
                            <button
                              aria-label={t("reports.compareMoveLeft")}
                              className="reports-icon-btn"
                              disabled={index === 0 || !report.id}
                              onClick={() =>
                                report.id && handleMoveColumn(report.id, -1)
                              }
                              title={t("reports.compareMoveLeft")}
                              type="button"
                            >
                              <ChevronLeft aria-hidden="true" size={14} />
                            </button>
                            <button
                              aria-label={t("reports.compareMoveRight")}
                              className="reports-icon-btn"
                              disabled={
                                index === columns.length - 1 || !report.id
                              }
                              onClick={() =>
                                report.id && handleMoveColumn(report.id, 1)
                              }
                              title={t("reports.compareMoveRight")}
                              type="button"
                            >
                              <ChevronRight aria-hidden="true" size={14} />
                            </button>
                          </>
                        )}
                        <button
                          aria-label={t("reports.compareRemoveColumn", {
                            name: report.name ?? report.id ?? "",
                          })}
                          className="reports-icon-btn"
                          onClick={() =>
                            report.id && handleRemoveColumn(report.id)
                          }
                          title={t("reports.compareRemoveColumn", {
                            name: report.name ?? report.id ?? "",
                          })}
                          type="button"
                        >
                          <X aria-hidden="true" size={14} />
                        </button>
                      </div>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>

            <tbody>
              {attributeRows.map((row) => {
                const hasDiff =
                  row.trackDiff !== false &&
                  areRowValuesDifferent(
                    columns.map((report) => row.getComparableValue(report)),
                  );
                return (
                  <tr key={row.key}>
                    <td className="is-field">
                      <div className="report-compare-field-label">
                        <span>{row.label}</span>
                        {hasDiff && (
                          <span
                            aria-label={t("reports.compareRowDiffers")}
                            className="report-compare-diff-dot"
                            title={t("reports.compareRowDiffers")}
                          />
                        )}
                      </div>
                    </td>
                    {columns.map((report) => (
                      <td className="is-report-col" key={report.id}>
                        {row.renderCell(report)}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
