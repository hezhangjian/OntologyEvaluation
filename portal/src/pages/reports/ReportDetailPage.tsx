import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ApiError,
  deleteReport,
  getReport,
} from "@ontology-evaluation/api/client";
import type { Report } from "@ontology-evaluation/api/types";
import {
  ArrowLeft,
  Clock,
  Database,
  FileCheck,
  Server,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { usePageBreadcrumbs } from "@/components/app-header/BreadcrumbContext";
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

export function ReportDetailPage() {
  const { reportId = "" } = useParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const breadcrumbs = useMemo(
    () => [
      { label: t("nav.reports"), href: "/reports" },
      { label: report?.name || reportId },
    ],
    [report?.name, reportId, t],
  );
  usePageBreadcrumbs(breadcrumbs);

  const loadReport = useCallback(async () => {
    if (!reportId) return;
    setLoading(true);
    setError(null);
    setNotFound(false);
    try {
      const data = await getReport(reportId);
      setReport(data);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
        setReport(null);
      } else {
        setError(extractReportApiError(err, t("reports.detailLoadError")));
      }
    } finally {
      setLoading(false);
    }
  }, [reportId, t]);

  useEffect(() => {
    void loadReport();
  }, [loadReport]);

  const handleDelete = async () => {
    if (
      !report?.id ||
      !window.confirm(
        t("reports.deleteConfirm", { name: report.name ?? report.id }),
      )
    ) {
      return;
    }
    setError(null);
    try {
      await deleteReport(report.id);
      navigate("/reports");
    } catch (err) {
      setError(extractReportApiError(err, t("reports.deleteError")));
    }
  };

  if (loading && !report) {
    return (
      <div className="reports-page">
        <div className="reports-state">{t("reports.loading")}</div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="reports-page">
        <div className="reports-empty">
          <span>{t("reports.notFound")}</span>
          <Link className="reports-btn reports-btn-secondary" to="/reports">
            <ArrowLeft aria-hidden="true" size={14} />
            <span>{t("reports.backToList")}</span>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="reports-page">
      {error && (
        <div className="reports-error" role="alert">
          <span>{error}</span>
          <button
            className="reports-btn reports-btn-secondary"
            onClick={() => void loadReport()}
            type="button"
          >
            {t("reports.retry")}
          </button>
        </div>
      )}

      {report && (
        <>
          <div className="report-detail-header">
            <div className="report-detail-identity">
              <span className="report-detail-icon">
                <FileCheck aria-hidden="true" size={18} />
              </span>
              <div className="report-detail-titles">
                <h1 className="report-detail-title">{report.name}</h1>
                {report.evaluationName && (
                  <p className="report-detail-sub">
                    {t("reports.sourceTaskLabel", {
                      name: report.evaluationName,
                    })}
                  </p>
                )}
              </div>
            </div>

            <div className="report-detail-actions">
              <button
                aria-label={t("reports.deleteAction")}
                className="reports-icon-btn is-danger"
                onClick={() => void handleDelete()}
                title={t("reports.deleteAction")}
                type="button"
              >
                <Trash2 aria-hidden="true" size={15} />
              </button>
            </div>
          </div>

          <div className="report-meta-grid">
            <div className="report-meta-card">
              <span className="report-meta-label">
                {t("reports.platformLabel")}
              </span>
              <div className="report-meta-value">
                <Link className="report-meta-link" to="/platforms">
                  <Server aria-hidden="true" size={15} />
                  <span>{report.platformName}</span>
                </Link>
                {report.connectorId && (
                  <span className="reports-connector-tag">
                    {report.connectorId}
                  </span>
                )}
              </div>
            </div>

            <div className="report-meta-card">
              <span className="report-meta-label">
                {t("reports.datasetLabel")}
              </span>
              <div className="report-meta-value">
                <Link
                  className="report-meta-link"
                  to={`/datasets/${report.datasetId}`}
                >
                  <Database aria-hidden="true" size={15} />
                  <span>{report.datasetName}</span>
                </Link>
              </div>
            </div>

            <div className="report-meta-card">
              <span className="report-meta-label">
                {t("reports.createdAtLabel")}
              </span>
              <div className="report-meta-value">
                <Clock aria-hidden="true" color="var(--text-muted)" size={15} />
                <span>{formatTimestamp(report.createdAt, i18n.language)}</span>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
